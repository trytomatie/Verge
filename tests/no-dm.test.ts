// With clearly no DM at the table (no DM page connected, the AI DM away: server/app.ts dmAway), players can't
// attack or cast; everything else (walking, Dash, talking) still works, and the DM side is never blocked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { hostileEntry } from '../server/rules/combat.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup(away: { v: boolean }) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2), dmAway: () => away.v });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string };
  return { table, kob };
}

test('no DM: a player can neither attack nor cast; Dash still works; with a DM back it all works', () => {
  const away = { v: true };
  const { table, kob } = setup(away);
  const hit = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] });
  assert.equal(hit.ok, false);
  assert.equal(hit.errorKey, 'err.noDm');
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' }).ok, true, 'Dash hurts nobody');
  away.v = false;
  assert.notEqual(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] }).errorKey, 'err.noDm');
});

test('no DM: the DM side (and the AI) is never blocked', () => {
  const { table, kob } = setup({ v: true });
  assert.notEqual(table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] }).errorKey, 'err.noDm');
});

test('hostileEntry: weapons, spells, throws, shoves and damaging powers count; healing and self actions do not', () => {
  const e = (x: object) => ({ id: 'x', name: 'x', kind: 'action', cost: 'action', target: 'self', ...x }) as Parameters<typeof hostileEntry>[0];
  assert.ok(hostileEntry(e({ kind: 'weapon', target: 'token' })));
  assert.ok(hostileEntry(e({ kind: 'spell' })));
  assert.ok(hostileEntry(e({ id: 'act:throw', target: 'token' })));
  assert.ok(hostileEntry(e({ id: 'act:shove', target: 'token' })));
  assert.ok(hostileEntry(e({ kind: 'feature', target: 'area', damage: '2d6 fire' })));
  assert.ok(!hostileEntry(e({ kind: 'action', target: 'self', damage: '2d4+2 healing' })));
  assert.ok(!hostileEntry(e({ id: 'act:dash' })));
  assert.ok(!hostileEntry(e({ id: 'act:help', target: 'token' })));
});
