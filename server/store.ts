// Campaign state on disk: campaigns/<id>/campaign.json is a built-in seed (in git, shipped), a custom seed
// sits in the same shape in a second folder (campaigns-custom/, never in git or the installer), and
// saves/<id>/state.json is the live game (not in git). Saves are atomic (temp file + rename) and a copy
// goes to history/ every few minutes.
import fs from 'node:fs';
import path from 'node:path';
import type { GameState } from '../shared/types.ts';
import { migrateSheet } from '../shared/classes/index.ts';
import { migrateHitDice } from '../shared/hitdice.ts';
import { ensureAmmo } from '../shared/gear.ts';
import { cleanTimeText, CLOCK_SIZES, isTimeOf, parseCalendar, TIME_DAY_MAX, type ClockSize } from '../shared/time.ts';
import { migrateFeeling } from './romance.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Seed folders in order: built-in first, then custom (a built-in id wins). */
export type Seeds = string | string[];

/** The folder of a campaign's seed: the first seed folder that has its campaign.json (else the first). */
export function campaignDir(id: string, seeds: Seeds = path.join(ROOT, 'campaigns')) {
  const dirs = typeof seeds === 'string' ? [seeds] : seeds;
  return dirs.map(d => path.join(d, id)).find(d => fs.existsSync(path.join(d, 'campaign.json'))) || path.join(dirs[0], id);
}

/** Sleeps without giving up the thread (a few ms between write retries, so flush() stays synchronous). */
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Writes a file atomically: a temp file next to it, then a rename over it. On Windows the rename can fail for a
 *  moment (EPERM / EBUSY / EACCES: antivirus or the indexer holding the file), so it is tried a few times. Throws
 *  when it still fails (the old file is left as it was). */
export function writeAtomic(file: string, text: string, tries = 5) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES'].includes(code || '')) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      pause(20 * i);
    }
  }
}

/** The game in saves/<id>/state.json, else the campaign's seed. A state.json that can't be read (a crash mid-write
 *  on an older version, a bad hand edit) is moved aside to state.json.broken-<time> and the newest good copy in
 *  history/ is used, said loudly in the log; with no good copy it throws (never a silent restart from the seed). */
export function load(id: string, savesDir = path.join(ROOT, 'saves'), seeds?: Seeds): GameState {
  const live = path.join(savesDir, id, 'state.json');
  if (!fs.existsSync(live)) return migrate(JSON.parse(fs.readFileSync(path.join(campaignDir(id, seeds), 'campaign.json'), 'utf8')));
  try {
    return migrate(readState(live));
  } catch (err) {
    const hist = path.join(savesDir, id, 'history');
    const copies = fs.existsSync(hist) ? fs.readdirSync(hist).filter(f => f.endsWith('.json')).sort().reverse() : [];
    for (const f of copies) {
      let s: GameState;
      try {
        s = migrate(readState(path.join(hist, f)));
      } catch {
        continue;
      }
      const aside = `${live}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      fs.renameSync(live, aside);
      console.error(`\n!!! [save] ${live} could not be read (${(err as Error).message}).\n!!! It was moved to ${aside}; loading the newest good copy instead: history/${f}\n`);
      return s;
    }
    throw new Error(`The save ${live} could not be read (${(err as Error).message}) and history/ has no good copy. Fix or remove the file to start.`);
  }
}

function readState(file: string): GameState {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!s || typeof s !== 'object' || !s.scenes || !s.characters) throw new Error('not a saved game');
  return s;
}

/** Brings an older state up to date: PCs get their class data (shared/classes migrateSheet); tokens left
 *  between squares (an older walk-into-range, WASD) go to the nearest square, which their box already
 *  covers, so it can't land in a wall. */
export function migrate(s: GameState): GameState {
  for (const c of Object.values(s.characters)) if (c.kind === 'pc') migrateSheet(c.sheet), migrateHitDice(c.sheet); // no hit dice count yet = all there
  // ammunition counts now (shared/gear.ts): a PC with a bow and no arrows gets a stack, once
  for (const c of Object.values(s.characters)) if (c.kind === 'pc' && !c.sheet.gearRules) (ensureAmmo(c.sheet), (c.sheet.gearRules = true));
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
  const clock = migrateClock(s.clock);
  if (clock) s.clock = clock;
  else delete s.clock;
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
  const cal = parseCalendar(o.cal).cal;
  if (cal) out.cal = cal;
  return Object.keys(out).length ? out : undefined;
}

/** The clock widget's spot (state.clock) from a save: fractions 0..1 and a known size, else unset (the default). */
function migrateClock(c: unknown): GameState['clock'] {
  if (!c || typeof c !== 'object') return undefined;
  const o = c as Record<string, unknown>, x = Number(o.x), y = Number(o.y);
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return undefined;
  return { x, y, size: (CLOCK_SIZES as readonly unknown[]).includes(o.size) ? (o.size as ClockSize) : 'm', ...(o.hidden === true ? { hidden: true } : {}) };
}

const HISTORY_MS = 5 * 60_000;
const HISTORY_KEEP = 50;

/** Saves the game a moment after the last change. A failed write (disk full, a file held on Windows) never throws
 *  out of a timer: it is logged, the state stays pending and is tried again after `retryMs`. `onWrite(ok)` hears
 *  each write of a pending state (the DM's "Saved" indicator). */
export function makeSaver(id: string, savesDir = path.join(ROOT, 'saves'), delayMs = 1000, retryMs = 2000, onWrite?: (ok: boolean) => void) {
  const dir = path.join(savesDir, id);
  const hist = path.join(dir, 'history');
  const file = path.join(dir, 'state.json');
  let timer: NodeJS.Timeout | null = null;
  let pending: GameState | null = null;
  let lastHistory = 0;
  let failures = 0;

  /** Writes the pending state now; false when that failed (it stays pending, a retry is scheduled). */
  function writeNow(): boolean {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return true;
    const state = pending;
    let text: string;
    try {
      text = JSON.stringify(state);
      fs.mkdirSync(hist, { recursive: true });
      writeAtomic(file, text);
    } catch (e) {
      failures++;
      console.error(`[save] could not write ${file} (failed ${failures}x, trying again in ${retryMs / 1000} s):`, e);
      timer = setTimeout(writeNow, retryMs);
      timer.unref?.();
      onWrite?.(false);
      return false;
    }
    if (pending === state) pending = null;
    onWrite?.(true);
    if (failures) console.error(`[save] ${file} written again after ${failures} failed tries`);
    failures = 0;
    if (Date.now() - lastHistory > HISTORY_MS) {
      try {
        fs.writeFileSync(path.join(hist, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), text);
        lastHistory = Date.now();
        const old = fs.readdirSync(hist).sort();
        for (const f of old.slice(0, Math.max(0, old.length - HISTORY_KEEP))) fs.rmSync(path.join(hist, f));
      } catch (e) {
        console.error('[save] could not write the history copy:', e); // the save itself is written
      }
    }
    return true;
  }

  return {
    /** Schedule a save of this state (the latest call wins). */
    save(state: GameState) {
      pending = state;
      timer ??= setTimeout(writeNow, delayMs);
    },
    /** Writes now; false when it failed (logged, kept, retried). */
    flush: writeNow,
    /** Something is waiting to be written (also after a failed write). */
    pending: () => !!pending,
  };
}
