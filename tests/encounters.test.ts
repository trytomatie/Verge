// Prepared fights (server/encounters.ts): prepared and changed by the DM side; started by hand or by a trigger
// (a PC walking into an area, a door opening), each trigger only once; starting places the creatures, rolls
// initiative (or they join the fight going on), sets the tactics and narrates the opening line, all in one
// action, so one undo takes it all back (also when a player's move set it off).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const box = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => `${x + (i % w)},${y + Math.floor(i / w)}`);

/** Wen (p1's PC) at 1,1; "the cellar" = 6..9 x 4..7; "the stairs" = 5..6 x 0..1; a door in a wall at x = 4. */
function setup() {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = true;
  s.library.kob.cr = '1/4';
  s.scenes.s1.tokens.tz.x = 0;
  s.scenes.s1.tokens.tz.y = 7;
  const table = createTable(s, { rng: n => Math.ceil(n / 2) });
  table.act(DM, { type: 'area', name: 'the cellar', cells: box(6, 4, 4, 4) });
  table.act(DM, { type: 'area', name: 'the stairs', cells: box(5, 0, 2, 2) });
  table.act(DM, { type: 'walls', add: box(4, 0, 1, 8) });
  table.act(DM, { type: 'doors', add: ['4,3'] });
  const sc = () => table.state.scenes.s1;
  const npcs = () => Object.values(sc().tokens).filter(t => table.state.characters[t.charId!]?.kind === 'npc');
  return { table, sc, npcs };
}

test('encounters: checked when prepared, changed by id, removed; DM side only', () => {
  const { table, sc } = setup();
  assert.equal(table.act(P1, { type: 'encounterPrep', name: 'x', groups: [{ libraryId: 'kob', area: 'the cellar' }] }).errorKey, 'err.notAllowed');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: '', groups: [{ libraryId: 'kob', area: 'the cellar' }] }).errorKey, 'err.fight.name');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: 'x', groups: [] }).errorKey, 'err.fight.what');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: 'x', groups: [{ libraryId: 'orc', area: 'the cellar' }] }).errorKey, 'err.fight.noCreature');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: 'x', groups: [{ libraryId: 'kob' }] }).errorKey, 'err.fight.where');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: 'x', groups: [{ libraryId: 'kob', area: 'the attic' }] }).errorKey, 'err.area.none');
  assert.equal(table.act(DM, { type: 'encounterPrep', name: 'x', groups: [{ libraryId: 'kob', area: 'cellar' }], trigger: { door: 'd-none' } }).errorKey, 'err.fight.noDoor');
  const r = table.act(DM, { type: 'encounterPrep', name: 'Kobold nest', groups: [{ libraryId: 'kob', count: 3, area: 'cellar' }], trigger: { door: '4,3' }, tactics: 'swarm the weakest', narration: 'Eyes glint in the dark.' });
  assert.ok(r.ok);
  const id = (r.data as { id: string }).id;
  const e = () => sc().encounters![0];
  assert.deepEqual(e().groups, [{ libraryId: 'kob', count: 3, area: sc().areas![0].id }]);
  assert.deepEqual(e().trigger, { door: sc().doors![0].id }, 'a door by one of its cells');
  // a change keeps what it doesn't name
  assert.ok(table.act(DM, { type: 'encounterPrep', id, hidden: true, trigger: null }).ok);
  assert.equal(e().hidden, true);
  assert.equal(e().trigger, undefined);
  assert.equal(e().tactics, 'swarm the weakest');
  assert.equal(table.act(DM, { type: 'areaRemove', id: 'the cellar' }).errorKey, 'err.area.used', 'its area stays while it waits');
  assert.ok(table.act(DM, { type: 'encounterRemove', id }).ok);
  assert.equal(sc().encounters, undefined);
});

test('encounters: a start by hand places them in the area, rolls initiative, sets tactics, narrates; one undo takes it back', () => {
  const { table, sc, npcs } = setup();
  const r = table.act(DM, { type: 'encounterPrep', name: 'Kobold nest', groups: [{ libraryId: 'kob', count: 3, area: 'the cellar' }], tactics: 'swarm the weakest', narration: 'Eyes glint in the dark.' });
  const id = (r.data as { id: string }).id;
  const logN = table.state.logN;
  assert.ok(table.act(DM, { type: 'encounterStart', id }).ok);
  assert.equal(npcs().length, 3);
  const cellar = new Set(box(6, 4, 4, 4));
  for (const t of npcs()) assert.ok(cellar.has(`${t.x},${t.y}`), `${t.x},${t.y} is in the cellar`);
  assert.equal(new Set(npcs().map(t => `${t.x},${t.y}`)).size, 3, 'each on its own square');
  const cb = table.state.combat!;
  assert.ok(cb, 'the fight is on');
  assert.equal(cb.order.length, 5, 'two PCs and three kobolds');
  assert.equal(cb.tactics, 'swarm the weakest');
  assert.equal(table.state.narration?.text, 'Eyes glint in the dark.');
  assert.equal(sc().encounters![0].done, true);
  const lines = table.state.log.filter(e => e.n > logN);
  assert.ok(lines.some(e => e.key === 'log.fightStarts' && e.secret), 'a secret line for the DM');
  assert.ok(!viewFor(table.state, { role: 'player', id: 'p1' }).log.some(e => e.key === 'log.fightStarts'));
  assert.ok(table.act(DM, { type: 'undo' }).ok);
  assert.equal(npcs().length, 0);
  assert.equal(table.state.combat, null);
  assert.equal(sc().encounters![0].done, undefined);
});

test('encounters: a PC walking into the area sets it off once; one undo takes back the move and the fight', () => {
  const { table, sc, npcs } = setup();
  table.act(DM, { type: 'door', door: sc().doors![0].id }); // open
  table.act(DM, { type: 'encounterPrep', name: 'Lookouts', groups: [{ libraryId: 'kob', count: 2, area: 'the cellar' }], trigger: { area: 'the stairs' } });
  // Zib (an NPC ally would not count either) walks around; Wen walks next to the stairs: nothing yet
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 1 }).ok);
  assert.equal(npcs().length, 0);
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 3 }).ok);
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 1 }).ok, 'through the door, onto the stairs');
  assert.equal(npcs().length, 2);
  assert.ok(table.state.combat);
  assert.ok(table.state.log.some(e => e.key === 'log.fightStarts' && /Wen entered the stairs/.test(e.text)));
  assert.ok(table.act(DM, { type: 'undo' }).ok, 'the move had no undo step of its own; this one takes both back');
  assert.deepEqual([sc().tokens.tw.x, sc().tokens.tw.y], [3, 3]);
  assert.equal(npcs().length, 0);
  assert.equal(table.state.combat, null);
  // again: it fires; then out and in once more: it does not fire a second time
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 1 }).ok);
  assert.equal(npcs().length, 2);
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'move', token: 'tw', x: 3, y: 3 });
  table.act(DM, { type: 'move', token: 'tw', x: 5, y: 1 });
  assert.equal(npcs().length, 2, 'a trigger fires once');
});

test('encounters: a door opening sets it off; hidden ones stay out of the players\' view and order', () => {
  const { table, sc, npcs } = setup();
  table.act(DM, { type: 'encounterPrep', name: 'Behind the door', groups: [{ libraryId: 'kob', count: 1, cells: ['5,3'] }, { libraryId: 'kob', count: 1, area: 'the cellar' }], trigger: { door: sc().doors![0].id }, hidden: true });
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 3 }).ok);
  assert.equal(npcs().length, 0, 'standing next to the door does nothing');
  assert.ok(table.act(P1, { type: 'door', door: sc().doors![0].id }).ok);
  assert.equal(npcs().length, 2);
  assert.ok(npcs().some(t => t.x === 5 && t.y === 3), 'the group with cells stands on them');
  assert.ok(npcs().every(t => t.hidden));
  assert.equal(table.state.combat!.order.length, 4, 'the hidden ones are in the fight');
  const pv = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.equal(pv.combat!.order.length, 2, 'players see only the PCs in the order');
  assert.equal(Object.keys(pv.scenes.s1.tokens).length, 2);
});

test('encounters: started during a fight, they join it and the tactics add up; not from another scene', () => {
  const { table, npcs } = setup();
  table.act(DM, { type: 'startCombat' });
  table.act(DM, { type: 'tactics', text: 'hold the line' });
  const r = table.act(DM, { type: 'encounterPrep', name: 'Reinforcements', groups: [{ libraryId: 'kob', count: 2, area: 'the cellar' }], tactics: 'flank' });
  const id = (r.data as { id: string }).id;
  assert.ok(table.act(DM, { type: 'encounterStart', id }).ok);
  assert.equal(npcs().length, 2);
  assert.equal(table.state.combat!.order.length, 4);
  assert.equal(table.state.combat!.tactics, 'hold the line; flank');
  table.act(DM, { type: 'endCombat' });
  const r2 = table.act(DM, { type: 'encounterPrep', scene: 's2', name: 'Bakery thugs', groups: [{ libraryId: 'kob', cells: ['1,1'] }] });
  assert.equal(table.act(DM, { type: 'encounterStart', scene: 's2', id: (r2.data as { id: string }).id }).errorKey, 'err.fight.otherScene');
});

test('encounters: no trigger fires while the DM prepares behind the curtain', () => {
  const { table, npcs } = setup();
  table.act(DM, { type: 'encounterPrep', name: 'Lookouts', groups: [{ libraryId: 'kob', area: 'the cellar' }], trigger: { area: 'the stairs' } });
  table.act(DM, { type: 'settings', patch: { prep: true } });
  table.act(DM, { type: 'move', token: 'tw', x: 5, y: 1 });
  assert.equal(npcs().length, 0);
});
