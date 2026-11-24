// "Change look…" (client/src/LookDialog.tsx) goes through setSheet: the DM changes anyone's sprite and portrait,
// a player only their own PC's; sprite ids are cleaned (file names or built looks), null clears them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

test('look: a player changes their own sprite and portrait, not others; the DM changes anyone', () => {
  const table = createTable(makeState());
  const sheet = (id: string) => table.state.characters[id].sheet; // the table swaps its state object per action
  const other = Object.keys(table.state.characters).find(k => k !== 'wen')!;
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: 'cleric' } }).errorKey, 'err.notAllowed', 'not claimed yet');
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.ok(table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: 'cleric', portrait: '/c/portraits/wen.png' } }).ok);
  assert.equal(sheet('wen').sprite, 'cleric');
  assert.equal(sheet('wen').portrait, '/c/portraits/wen.png');
  assert.ok(table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: 'look:race=human,outfit=robe,hair=bun,beard=none,skin=1,hairColor=2,eyes=0' } }).ok, 'a built look');
  assert.match(sheet('wen').sprite!, /^look:/);
  assert.ok(!table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: '../../etc/passwd' } }).ok, 'not a sprite id');
  assert.ok(table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: null, portrait: null } }).ok, 'cleared');
  assert.equal(sheet('wen').sprite, undefined);
  assert.equal(sheet('wen').portrait, undefined);
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { sprite: 'cleric', ac: 30 } }).errorKey, 'err.notAllowed', 'only look fields');
  assert.equal(table.act(P1, { type: 'setSheet', char: other, patch: { sprite: 'cleric' } }).errorKey, 'err.notAllowed', 'someone else');
  assert.ok(table.act(DM, { type: 'setSheet', char: other, patch: { sprite: 'wizard' } }).ok);
  assert.equal(sheet(other).sprite, 'wizard');
});
