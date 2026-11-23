// Undo and redo (server/table.ts): redo brings back what undo took back, a new change clears it, only the DM may.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const notes = (t: ReturnType<typeof createTable>) => t.state.notes || '';

test('redo brings back undone steps in order; a new change clears them', () => {
  const t = createTable(makeState());
  assert.equal(t.act(DM, { type: 'redo' }).ok, false); // nothing undone yet
  t.act(DM, { type: 'notes', text: 'one' });
  t.act(DM, { type: 'notes', text: 'two' });
  t.act(DM, { type: 'undo' });
  t.act(DM, { type: 'undo' });
  assert.equal(notes(t), '');
  assert.ok(t.act(DM, { type: 'redo' }).ok);
  assert.equal(notes(t), 'one');
  assert.ok(t.act(DM, { type: 'redo' }).ok);
  assert.equal(notes(t), 'two');
  assert.equal(t.act(DM, { type: 'redo' }).ok, false);
  t.act(DM, { type: 'undo' }); // back to 'one', 'two' waits for redo
  assert.equal(t.act(P1, { type: 'redo' }).ok, false); // players can't
  t.act(DM, { type: 'notes', text: 'three' }); // a new change
  assert.equal(t.act(DM, { type: 'redo' }).ok, false);
  assert.equal(notes(t), 'three');
  t.act(DM, { type: 'undo' });
  assert.equal(notes(t), 'one'); // undo still walks back after a redo
});
