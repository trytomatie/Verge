// Shift to run: a move with run: true tells every client to play the run animation (walk_* when the sheet
// has no run_*). Out of a fight the client also draws it twice as fast; the rules are the same either way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameEvent } from '../shared/protocol.ts';
import { createTable } from '../server/table.ts';
import { cellFor, type Anims } from '../client/src/map/anim.ts';
import { makeState } from './fixture.ts';

const P1 = { role: 'player', id: 'p1' } as const;

test('run: the walk event carries run only when the move asked for it', () => {
  const events: GameEvent[] = [];
  const table = createTable(makeState(), { onEvent: e => events.push(e) });
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 4, y: 1, run: true }).ok);
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 4, y: 3 }).ok);
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 5.5, y: 3.25, free: true, run: true }).ok); // WASD
  const walks = events.filter((e): e is Extract<GameEvent, { type: 'walk' }> => e.type === 'walk');
  assert.deepEqual(walks.map(w => w.run), [true, undefined, true]);
});

test('run: run_* at fps.run when the sheet has it, else walk_*', () => {
  const strip = (row: number, n: number) => Array.from({ length: n }, (_, i) => [i * 10, row] as [number, number]);
  const both: Anims = { idle_down: [[0, 0]], walk_down: strip(20, 8), run_down: strip(40, 8) };
  assert.deepEqual(cellFor(both, true, 'down', 250, null, 125, { walk: 10, run: 12 }, true), [30, 40]); // 3 frames in at 12 fps
  assert.deepEqual(cellFor(both, true, 'down', 250, null, 125, { walk: 10, run: 12 }, false), [20, 20]);
  const walkOnly: Anims = { idle_down: [[0, 0]], walk_down: strip(20, 8) };
  assert.deepEqual(cellFor(walkOnly, true, 'down', 250, null, 125, { walk: 10 }, true), [20, 20]);
  assert.deepEqual(cellFor(both, false, 'down', 0, null, 125, { walk: 10 }, true), [0, 0]); // standing: idle
});
