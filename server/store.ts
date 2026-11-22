// Campaign state on disk: campaigns/<id>/campaign.json is the seed (in git), saves/<id>/state.json the
// live game (not in git). Saves are atomic (temp file + rename) and a copy goes to history/ every few minutes.
import fs from 'node:fs';
import path from 'node:path';
import type { GameState } from '../shared/types.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');

export function campaignDir(id: string) {
  return path.join(ROOT, 'campaigns', id);
}

export function load(id: string, savesDir = path.join(ROOT, 'saves')): GameState {
  const live = path.join(savesDir, id, 'state.json');
  const file = fs.existsSync(live) ? live : path.join(campaignDir(id), 'campaign.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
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
