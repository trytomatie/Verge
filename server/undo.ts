// Undo and redo keep the side channels: an undo takes back the DM's last step (a whole-state snapshot), but the
// actions that make no undo step of their own (table.ts NO_UNDO: the DM <-> AI chat, the AI's questions, jobs,
// memory, topic notes, rulings, chat lines and rolls in the log) must not be wiped along with it.
//
// How: a step's undo entry keeps the state before it (`snap`) and these parts of the state right after it
// (`after`). Undoing restores `snap`, then for each part below does a three-way merge: what the step itself
// changed (snap -> after) goes back, what happened since (after -> now) stays. Redo is the same merge with the
// undo as the step. Lists merge item by item (by `id`, or `n` for chat and log lines), records key by key.
import type { GameState } from '../shared/types.ts';

/** The parts of the state the NO_UNDO actions write. Undoable actions write some of them too (an AI request makes
 *  a job, a gambit adds a ruling, topicRemove): the merge takes back only what the undone step changed. */
export const CARRY = ['chat', 'asks', 'jobs', 'memory', 'topics', 'rulings', 'requests', 'log', 'clock'] as const;

/** These parts of the state, as JSON (kept next to each undo snapshot). */
export const carryOf = (s: GameState): string => JSON.stringify(Object.fromEntries(CARRY.map(k => [k, s[k]])));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = (x: unknown) => (isObj(x) ? (typeof x.id === 'string' ? `i${x.id}` : typeof x.n === 'number' ? `n${x.n}` : undefined) : undefined);

/** base = before the step, after = right after it, cur = now. */
function merge(base: unknown, after: unknown, cur: unknown): unknown {
  if (same(base, after)) return cur; // the step didn't touch it
  if (same(after, cur)) return base; // nothing touched it since
  const lists = [base, after, cur].every(v => v === undefined || Array.isArray(v));
  if (lists) {
    const b = (base || []) as unknown[], a = (after || []) as unknown[], c = (cur || []) as unknown[];
    if ([...b, ...a, ...c].every(x => keyOf(x) !== undefined)) {
      const bm = new Map(b.map(x => [keyOf(x), x])), am = new Map(a.map(x => [keyOf(x), x])), cm = new Map(c.map(x => [keyOf(x), x]));
      const out: unknown[] = [];
      for (const x of c) {
        const k = keyOf(x);
        if (!bm.has(k) && am.has(k)) continue; // the step added it: gone again
        const v = bm.has(k) && am.has(k) ? merge(bm.get(k), am.get(k), x) : x; // (added since: stays)
        if (v !== undefined) out.push(v);
      }
      // what the step removed comes back at its old place
      b.forEach((x, i) => {
        const k = keyOf(x);
        if (!am.has(k) && !cm.has(k)) out.splice(Math.min(i, out.length), 0, x);
      });
      if (out.every(x => typeof (x as { n?: unknown }).n === 'number' && (x as { id?: unknown }).id === undefined)) out.sort((x, y) => (x as { n: number }).n - (y as { n: number }).n); // chat and log stay in order
      return out.length || cur !== undefined ? out : undefined;
    }
  } else if ([base, after, cur].every(v => v === undefined || isObj(v))) {
    const b = (base || {}) as Record<string, unknown>, a = (after || {}) as Record<string, unknown>, c = (cur || {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(c), ...Object.keys(b), ...Object.keys(a)])) {
      const v = merge(b[k], a[k], c[k]);
      if (v !== undefined) out[k] = v;
    }
    return Object.keys(out).length || cur !== undefined ? out : undefined;
  }
  return base; // both changed a plain value: the undo wins
}

/** `restored` (a parsed undo snapshot) gets what happened since the step: `after` = carryOf right after the step,
 *  `cur` = the state now. `drop`: log lines (by n) to leave out even if they came later (a move's opportunity
 *  attack: its damage is taken back with the step, so its log line must go too). Changes `restored`. */
export function carryOver(restored: GameState, after: string, cur: GameState, drop: Set<number>, logKeep: number) {
  const a = JSON.parse(after) as Record<string, unknown>;
  const r = restored as unknown as Record<string, unknown>;
  for (const k of CARRY) {
    const v = merge(r[k], a[k], cur[k]);
    if (v === undefined) delete r[k];
    else r[k] = v;
  }
  const since = restored.logN;
  restored.log = (restored.log || []).filter(e => !(e.n > since && drop.has(e.n)));
  if (restored.log.length > logKeep) restored.log.splice(0, restored.log.length - logKeep);
  restored.logN = Math.max(restored.logN || 0, cur.logN || 0); // log numbers never repeat (clients key lines by n)
}
