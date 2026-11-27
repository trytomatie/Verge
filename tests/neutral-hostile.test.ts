// Neutral creatures in a fight: monsters only fight hostile creatures, so a fight against neutral ones had
// everybody "wait" (the Cradle table: Fallen Leaf Disciples left neutral by the AI DM).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

function setup() {
  const s = makeState();
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2) });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 1 }).data as { token: string; char: string };
  table.state.characters[k.char].side = 'neutral';
  return { table, k };
}

test('a fight of the party against only neutral creatures makes them hostile, so they act', () => {
  const { table, k } = setup();
  table.act(DM, { type: 'startCombat' });
  assert.equal(table.state.characters[k.char].side, 'enemy');
  assert.ok(table.state.log.some(e => e.text === 'Kobold turns hostile'));
});

test('a neutral creature stays neutral in a fight that has enemies, until the party attacks it', () => {
  const { table, k } = setup();
  const e = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 8, y: 1 }).data as { token: string; char: string };
  table.act(DM, { type: 'startCombat' });
  assert.equal(table.state.characters[k.char].side, 'neutral');
  assert.equal(table.state.characters[e.char].side, 'enemy');
  const wen = table.state.characters.wen;
  const weapon = table.state.characters.wen.sheet.attacks[0]?.name;
  assert.ok(weapon, 'fixture PC has a weapon');
  table.act(DM, { type: 'restoreEconomy', char: 'wen' });
  const turn = table.state.combat!;
  turn.turn = turn.order.findIndex(o => table.state.scenes.s1.tokens[o.tokenId]?.charId === wen.id);
  table.act(DM, { type: 'use', char: 'wen', action: "w:0", targets: [k.token] });
  assert.equal(table.state.characters[k.char].side, 'enemy');
});
