// Campaign state on disk: campaigns/<id>/campaign.json is a built-in seed (in git, shipped), a custom seed
// sits in the same shape in a second folder (campaigns-custom/, never in git or the installer), and
// saves/<id>/state.json is the live game (not in git). Saves are atomic (temp file + rename) and a copy
// goes to history/ every few minutes.
import fs from 'node:fs';
import path from 'node:path';
import type { GameState } from '../shared/types.ts';
import { migrateSheet } from '../shared/classes/index.ts';
import { migrateHitDice } from '../shared/hitdice.ts';
import { cleanTimeText, isTimeOf, TIME_DAY_MAX } from '../shared/time.ts';
import { migrateFeeling } from './romance.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Seed folders in order: built-in first, then custom (a built-in id wins). */
export type Seeds = string | string[];

/** The folder of a campaign's seed: the first seed folder that has its campaign.json (else the first). */
export function campaignDir(id: string, seeds: Seeds = path.join(ROOT, 'campaigns')) {
  const dirs = typeof seeds === 'string' ? [seeds] : seeds;
  return dirs.map(d => path.join(d, id)).find(d => fs.existsSync(path.join(d, 'campaign.json'))) || path.join(dirs[0], id);
}

export function load(id: string, savesDir = path.join(ROOT, 'saves'), seeds?: Seeds): GameState {
  const live = path.join(savesDir, id, 'state.json');
  const file = fs.existsSync(live) ? live : path.join(campaignDir(id, seeds), 'campaign.json');
  return migrate(JSON.parse(fs.readFileSync(file, 'utf8')));
}

/** Brings an older state up to date: PCs get their class data (shared/classes migrateSheet); tokens left
 *  between squares (an older walk-into-range, WASD) go to the nearest square, which their box already
 *  covers, so it can't land in a wall. */
export function migrate(s: GameState): GameState {
  for (const c of Object.values(s.characters)) if (c.kind === 'pc') migrateSheet(c.sheet), migrateHitDice(c.sheet); // no hit dice count yet = all there
  for (const sc of Object.values(s.scenes || {})) {
    for (const t of Object.values(sc.tokens || {})) Object.assign(t, { x: Math.round(t.x), y: Math.round(t.y) });
    // doors (shared/doors.ts): older saves have none; drop broken ones from a hand-edited save
    if (sc.doors !== undefined) {
      sc.doors = (Array.isArray(sc.doors) ? sc.doors : []).filter(d => d && typeof d.id === 'string' && Array.isArray(d.cells) && d.cells.length);
      if (!sc.doors.length) delete sc.doors;
    }
  }
  // memories (server/memory.ts) edited by hand or from an import: the fields the code relies on
  for (const [k, m] of Object.entries(s.memory || {})) {
    if (!m || typeof m !== 'object') delete s.memory![k];
    else {
      const facts = Array.isArray(m.facts) ? m.facts : [];
      const n = Math.max(m.n || 0, ...facts.map(f => Number(String(f.id).slice(1)) || 0)); // no new fact reuses an id
      Object.assign(m, { facts, feelings: m.feelings && typeof m.feelings === 'object' ? m.feelings : {}, n, changed: m.changed || 0, name: m.name || k });
    }
  }
  const time = migrateTime(s.time);
  if (time) s.time = time;
  else delete s.time;
  for (const m of Object.values(s.memory || {})) for (const f of Object.values(m.feelings)) migrateFeeling(f, s.time?.day); // relationships (server/romance.ts)
  return s;
}

/** The time of day (shared/time.ts) from an older or hand-edited save: unset stays unset, broken fields go. */
function migrateTime(tm: unknown): GameState['time'] {
  if (!tm || typeof tm !== 'object') return undefined;
  const o = tm as Record<string, unknown>, text = typeof o.text === 'string' ? cleanTimeText(o.text) : '', day = Number(o.day), n = Number(o.n);
  const out: NonNullable<GameState['time']> = {};
  if (isTimeOf(o.of)) out.of = o.of;
  if (text) out.text = text;
  if (Number.isInteger(day) && day >= 1 && day <= TIME_DAY_MAX) out.day = day;
  if (Number.isInteger(n) && n > 0) out.n = n;
  return Object.keys(out).length ? out : undefined;
}

const HISTORY_MS = 5 * 60_000;
const HISTORY_KEEP = 50;

export function makeSaver(id: string, savesDir = path.join(ROOT, 'saves'), delayMs = 1000) {
  const dir = path.join(savesDir, id);
  const hist = path.join(dir, 'history');
  let timer: NodeJS.Timeout | null = null;
  let pending: GameState | null = null;
  let lastHistory = 0;

  function writeNow() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const text = JSON.stringify(pending);
    pending = null;
    fs.mkdirSync(hist, { recursive: true });
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file + '.tmp', text);
    fs.renameSync(file + '.tmp', file);
    if (Date.now() - lastHistory > HISTORY_MS) {
      lastHistory = Date.now();
      fs.writeFileSync(path.join(hist, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), text);
      const old = fs.readdirSync(hist).sort();
      for (const f of old.slice(0, Math.max(0, old.length - HISTORY_KEEP))) fs.rmSync(path.join(hist, f));
    }
  }

  return {
    /** Schedule a save of this state (the latest call wins). */
    save(state: GameState) {
      pending = state;
      timer ??= setTimeout(writeNow, delayMs);
    },
    flush: writeNow,
  };
}
