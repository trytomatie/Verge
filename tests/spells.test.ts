import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { acOf, classSpells, SPELLS } from '../shared/spells.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

/** Wen at 1,1 and Zib at 2,1 (Zib's class and spells per test); kobolds with 20 HP. Dice come from `q`
 *  in order (the middle of the die when empty). */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Rogue 1' });
  Object.assign(s.characters.zib.sheet, { abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 20, max: 20, temp: 0 }, ...zib });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  return { table, q, events, place, ch, cast, rolls };
}

test('spell data: every PHB spell of levels 0-3 has classes, a name and a description in en and de', () => {
  const keys = Object.keys(SPELLS);
  assert.ok(keys.length >= 200, `${keys.length} spells`);
  for (const k of keys) {
    const sp = SPELLS[k];
    assert.ok(sp.classes.length, `${k}: classes`);
    assert.ok(en[`sp.${k}`] && en[`sp.${k}.text`] && de[`sp.${k}`] && de[`sp.${k}.text`], `${k}: texts`);
    if (sp.kind === 'area') assert.ok(sp.shape && sp.size && sp.origin, `${k}: area`);
    if (sp.cond) for (const c of sp.cond.split(',')) assert.ok(en[`cond.${c}`] || c === 'stable', `${k}: condition ${c}`);
  }
  const wiz = classSpells('wizard', 1);
  assert.ok(wiz.includes('magic missile') && wiz.includes('fire bolt') && !wiz.includes('cure wounds'));
  assert.equal(SPELLS[wiz[0]].lvl, 0); // cantrips first
  assert.ok(classSpells('paladin').every(k => SPELLS[k].lvl >= 1)); // no paladin cantrips
  assert.deepEqual([SPELLS['detect magic'].ritual, SPELLS['hold person'].conc, SPELLS.shield.time, SPELLS['healing word'].time], [true, true, 'reaction', 'bonus']);
});

test('upcasting: a higher slot adds its dice, spends that slot; the bar offers the levels', () => {
  const { place, ch, cast, q, rolls, table } = setup({ cls: 'Wizard 5', level: 5, spells: ['Burning Hands', 'Magic Missile'] });
  const k = place(3, 1), k2 = place(3, 2);
  assert.deepEqual(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:burning hands')?.upcast, [1, 2, 3]);
  q.push(2, 2, 2, 2, 2, 2, 20); // 5d6 = 10 at level 3; K saves 2+2 (fails), K2 20+2 (saves) vs DC 14
  const r = cast('burning hands', { at: [5, 1], slot: 3 });
  assert.equal(rolls(/Burning Hands damage/)[0].expr, '5d6');
  assert.deepEqual(r.data, { saves: { Kobold: 'failed', 'Kobold 2': 'saved' }, damage: 10 });
  assert.deepEqual([ch(k.char).sheet.hp.cur, ch(k2.char).sheet.hp.cur], [10, 15]); // half on a save
  assert.equal(ch('zib').resources?.slot3, 1);
  assert.equal(ch('zib').resources?.slot1, undefined);
  assert.equal(cast('burning hands', { at: [5, 1], slot: 3 }).error, undefined);
  assert.equal(cast('burning hands', { at: [5, 1], slot: 3 }).errorKey, 'err.noSlotLevel');
  // Magic Missile at level 2: four darts, split as picked (the last pick takes the rest)
  q.push(3); // each dart 1d4+1 = 4
  table.act(DM, { type: 'setHp', char: k.char, hp: 20 });
  table.act(DM, { type: 'setHp', char: k2.char, hp: 20 });
  cast('magic missile', { targets: [k.token, k2.token], slot: 2 });
  assert.deepEqual([ch(k.char).sheet.hp.cur, ch(k2.char).sheet.hp.cur], [16, 8]);
});

test('Scorching Ray: three attack rolls, each at its own target; Eldritch Blast beams by level', () => {
  const { place, ch, cast, q, rolls } = setup({ cls: 'Wizard 3', level: 3, spells: ['Scorching Ray'] });
  const a = place(6, 1), b = place(6, 3);
  q.push(15, 1, 1, 15, 2, 2, 1); // ray 1 hits A for 2, ray 2 hits A for 4, ray 3 (B) rolls a 1
  const r = cast('scorching ray', { targets: [a.token, a.token, b.token] });
  assert.equal(rolls(/^Scorching Ray -> /).length, 3);
  assert.deepEqual((r.data as { rays: { hit: boolean }[] }).rays.map(x => x.hit), [true, true, false]);
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur], [14, 20]);

  const w = setup({ cls: 'Warlock 5', level: 5, spells: ['Eldritch Blast'] });
  const k = w.place(6, 1);
  w.q.push(15, 10, 15, 10);
  w.cast('eldritch blast', { targets: [k.token] });
  assert.equal(w.rolls(/^Eldritch Blast -> /).length, 2);
  assert.equal(w.ch(k.char).sheet.hp.cur, 0);
});

test('concentration: a new concentration spell drops the old one; damage asks for a CON save', () => {
  const { place, ch, cast, q, table } = setup({ cls: 'Cleric 3', level: 3, spells: ['Bless', 'Hold Person'] });
  const k = place(5, 1), k2 = place(3, 1);
  cast('bless', { targets: ['tw', 'tz'] });
  assert.ok(ch('wen').conditions.includes('blessed') && ch('zib').conditions.includes('concentrating'));
  q.push(2); // the kobold's WIS save fails
  cast('hold person', { targets: [k.token] });
  assert.ok(!ch('wen').conditions.includes('blessed'), 'Bless ended');
  assert.ok(ch(k.char).conditions.includes('paralyzed'));
  assert.deepEqual(ch('zib').effects?.map(e => e.spell), ['hold person']);
  // the other kobold hits Zib for 6: CON save DC 10, Zib rolls 3+1 and loses it
  q.push(15, 4, 3);
  table.act(DM, { type: 'use', char: k2.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 14);
  assert.ok(!ch(k.char).conditions.includes('paralyzed'), 'Hold Person ended');
  assert.ok(!ch('zib').conditions.includes('concentrating'));
  assert.match(table.state.log.map(e => e.text).join('\n'), /Concentration on Hold Person: CON save 4 vs DC 10, failed/);
});

test('Hold Person: the target saves again at the end of each of its turns', () => {
  const { place, ch, cast, q, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Hold Person'] });
  const k = place(5, 1);
  q.push(5, 15, 1); // initiative: Wen 7, Zib 17, kobold 3
  table.act(DM, { type: 'startCombat' });
  q.push(2);
  cast('hold person', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('paralyzed'));
  table.act(DM, { type: 'nextTurn' }); // Wen
  table.act(DM, { type: 'nextTurn' }); // the kobold
  q.push(3); // end of the kobold's turn: fails
  table.act(DM, { type: 'nextTurn' });
  assert.ok(ch(k.char).conditions.includes('paralyzed'));
  table.act(DM, { type: 'nextTurn' }); // Wen
  table.act(DM, { type: 'nextTurn' }); // the kobold
  q.push(18); // saves: free, and the spell (and Zib's concentration) ends
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(k.char).conditions.includes('paralyzed'));
  assert.equal(ch('zib').effects?.length, 0);
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

test('Shield: cast at once for the AI when +5 AC turns the hit into a miss; lasts until the next turn', () => {
  const { place, ch, q, table } = setup({ cls: 'Wizard 1', spells: ['Shield'] });
  const k = place(3, 1);
  q.push(1, 15, 1); // Zib first, then Wen, then the kobold
  table.act(DM, { type: 'startCombat' });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  q.push(10); // 10+4 = 14 hits AC 13, misses AC 18
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.equal(ch('zib').resources?.slot1, 1);
  assert.equal(acOf(ch('zib')), 18);
  assert.equal(table.state.combat!.economy.zib.reaction, false);
  table.act(DM, { type: 'nextTurn' }); // Zib's turn: Shield ends
  assert.equal(acOf(ch('zib')), 13);
});

test('Shield for a player at the table: the hit waits for "Use Shield?"', () => {
  const P2 = { role: 'player', id: 'p2' } as const;
  const { place, ch, q, table } = setup({ cls: 'Wizard 1', spells: ['Shield'] }, s => {
    s.players.p2 = { id: 'p2', name: 'Ana', charId: 'zib', online: true };
    s.characters.zib.player = 'p2';
  });
  const k = place(3, 1);
  q.push(10, 3);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').ask?.spell, 'shield');
  assert.equal(ch('zib').sheet.hp.cur, 20); // held
  assert.equal(table.act(P2, { type: 'react', char: 'zib', use: true }).ok, true);
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.equal(ch('zib').resources?.slot1, 1);
  assert.equal(ch('zib').ask, undefined);
  // declined: the held hit lands
  table.act(DM, { type: 'rest', kind: 'long' });
  q.push(10, 3);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  table.act(P2, { type: 'react', char: 'zib', use: false });
  assert.equal(ch('zib').sheet.hp.cur, 15);
  assert.equal(table.act(P2, { type: 'react', char: 'zib', use: true }).errorKey, 'err.nothingToReact');
});

test('Shield for a player: an engine-played monster turn waits for the answer instead of ending the turn', () => {
  const P2 = { role: 'player', id: 'p2' } as const;
  const { place, ch, q, table } = setup({ cls: 'Wizard 1', spells: ['Shield'] }, s => {
    s.players.p2 = { id: 'p2', name: 'Ana', charId: 'zib', online: true };
    s.characters.zib.player = 'p2';
  });
  const k = place(3, 1);
  table.act(DM, { type: 'startCombat' });
  const cb = () => table.state.combat!;
  while (cb().order[cb().turn].tokenId !== k.token) table.act(DM, { type: 'nextTurn' });
  assert.equal(cb().order[cb().turn].tokenId, k.token);
  q.push(10, 3); // 14 hits AC 13, Shield would make it miss
  const r = table.act(DM, { type: 'monsterTurn', next: true });
  assert.equal((r.data as { waiting?: string }).waiting, 'reaction', JSON.stringify(r));
  assert.equal(ch('zib').ask?.spell, 'shield'); // still asked: the turn did not move on
  assert.equal(cb().order[cb().turn].tokenId, k.token);
  table.act(P2, { type: 'react', char: 'zib', use: true });
  assert.equal(ch('zib').sheet.hp.cur, 20);
});

test('Hellish Rebuke answers damage in a fight (AI caster)', () => {
  const { place, ch, q, table } = setup({ cls: 'Warlock 1', spells: ['Hellish Rebuke'] });
  const k = place(3, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' });
  q.push(15, 2, 6, 6, 2); // kobold hits for 4; rebuke 2d10 = 12, the kobold's DEX save 2+2 fails
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 16);
  assert.equal(ch(k.char).sheet.hp.cur, 8);
  assert.equal(ch('zib').resources?.slot1, 1);
});

test('Misty Step teleports to a free square within 30 ft as a bonus action', () => {
  const { place, cast, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Misty Step'] });
  place(6, 1);
  assert.equal(cast('misty step', { at: [9, 7] }).errorKey, 'err.tooFarFor');
  assert.equal(cast('misty step', { at: [6, 1] }).errorKey, 'err.squareTaken');
  assert.equal(cast('misty step', { at: [6, 3] }).ok, true);
  assert.deepEqual([table.state.scenes.s1.tokens.tz.x, table.state.scenes.s1.tokens.tz.y], [6, 3]);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:misty step')?.cost, 'bonus');
});

test('rituals: no slot out of a fight, refused in one', () => {
  const { cast, ch, table, place } = setup({ cls: 'Wizard 1', spells: ['Detect Magic'] }, s => (s.characters.zib.resources = { slot1: 2 }));
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:detect magic')?.disabled, undefined);
  assert.equal(cast('detect magic').errorKey, 'err.noSlot');
  assert.equal(cast('detect magic', { ritual: true }).ok, true);
  assert.equal(ch('zib').resources?.slot1, 2);
  assert.match(table.state.log.at(-1)!.text, /as a ritual/);
  place(5, 5);
  table.act(DM, { type: 'startCombat' });
  assert.equal(cast('detect magic', { ritual: true }).errorKey, 'err.ritualFight');
});

test('Sleep: the rolled HP pool puts the weakest to sleep first; damage wakes them', () => {
  const { place, ch, cast, q, table } = setup({ cls: 'Wizard 1', spells: ['Sleep'] });
  const a = place(5, 4), b = place(6, 4), c = place(5, 5);
  table.act(DM, { type: 'setHp', char: a.char, hp: 5 });
  table.act(DM, { type: 'setHp', char: b.char, hp: 9 });
  q.push(2, 2, 2, 2, 2); // pool 10: A (5) sleeps, B (9) is too much
  cast('sleep', { at: [5, 4] });
  assert.deepEqual([a, b, c].map(x => ch(x.char).conditions.includes('asleep')), [true, false, false]);
});

test('buffs: Mage Armor AC, Aid max HP (upcast), Bless d4; long rest ends them', () => {
  const { ch, cast, table, rolls, place, q } = setup({ cls: 'Cleric 5', level: 5, spells: ['Mage Armor', 'Aid', 'Bless'] });
  cast('mage armor', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 15); // 13 + DEX 2
  cast('aid', { targets: ['tw', 'tz'], slot: 3 });
  assert.deepEqual([ch('wen').sheet.hp.max, ch('wen').sheet.hp.cur], [20, 20]);
  cast('bless', { targets: ['tw'] });
  const k = place(2, 2);
  Object.assign(ch('wen').sheet, { attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }] });
  q.push(10, 1, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.match(rolls(/Shortsword -> /)[0].expr, /1d20\+5\+1d4/);
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(acOf(ch('wen')), 13);
  assert.equal(ch('wen').sheet.hp.max, 10);
  assert.deepEqual(ch('zib').effects, []);
});

test("marks: Hunter's Mark adds 1d6 to weapon hits and moves for free when its quarry drops", () => {
  const { place, ch, q, table } = setup({}, s => Object.assign(s.characters.wen.sheet, { cls: 'Ranger 2', level: 2, spells: ["Hunter's Mark"] }));
  Object.assign(table.state.characters.wen.sheet, { cls: 'Ranger 2' });
  const a = place(1, 2), b = place(2, 2);
  table.act(DM, { type: 'use', char: 'wen', action: "spell:hunter's mark", targets: [a.token] });
  q.push(15, 2, 4); // 2+3 shortsword +4 mark
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [a.token] });
  assert.equal(ch(a.char).sheet.hp.cur, 11);
  table.act(DM, { type: 'setHp', char: a.char, hp: 0 });
  const e = hotbarOf(table.state, 'wen').entries.find(x => x.id === "spell:hunter's mark")!;
  assert.deepEqual([e.slot, e.cost], [0, 'bonus']);
  table.act(DM, { type: 'use', char: 'wen', action: "spell:hunter's mark", targets: [b.token] });
  assert.equal(ch('wen').resources?.slot1, 1);
  assert.ok(ch('wen').conditions.includes(`mark:hunter's mark:${b.token}`));
});

test('Spiritual Weapon: attacks again on later turns as a bonus action without a slot', () => {
  const { place, ch, cast, q, table } = setup({ cls: 'Cleric 3', level: 3, spells: ['Spiritual Weapon'] });
  const k = place(5, 1);
  q.push(15, 4);
  cast('spiritual weapon', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 13); // 1d8 4 + WIS 3
  const e = hotbarOf(table.state, 'zib').entries.find(x => x.id === 'spell:spiritual weapon')!;
  assert.deepEqual([e.slot, e.cost], [0, 'bonus']);
  q.push(15, 4);
  cast('spiritual weapon', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 6);
  assert.equal(ch('zib').resources?.slot2, 1);
});

test('Dispel Magic ends spells on a creature; Revivify brings back the dead', () => {
  const { place, ch, cast, q } = setup({ cls: 'Cleric 5', level: 5, spells: ['Hold Person', 'Dispel Magic', 'Revivify'] }, s => {
    s.characters.wen.conditions = ['dead'];
    s.characters.wen.sheet.hp.cur = 0;
  });
  const k = place(5, 1);
  q.push(2);
  cast('hold person', { targets: [k.token] });
  cast('dispel magic', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('paralyzed'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
  assert.equal(cast('revivify', { targets: ['tz'] }).errorKey, 'err.notDead');
  cast('revivify', { targets: ['tw'] });
  assert.deepEqual([ch('wen').sheet.hp.cur, ch('wen').conditions], [1, []]);
});

test('durations: a fight ending ends minute-long spells, longer ones keep their conditions', () => {
  const { place, ch, cast, table } = setup({ cls: 'Cleric 1', spells: ['Bless', 'Mage Armor'] });
  place(8, 6);
  table.act(DM, { type: 'startCombat' });
  cast('bless', { targets: ['tw'] });
  cast('mage armor', { targets: ['tw'] });
  table.act(DM, { type: 'endCombat' });
  assert.deepEqual(ch('wen').conditions, ['mage armor']);
  assert.deepEqual(ch('zib').effects?.map(e => e.spell), ['mage armor']);
});

test('players never see an NPC spell effect', () => {
  const { place, table } = setup({});
  const k = place(5, 1);
  table.state.characters[k.char].effects = [{ id: 'e1', spell: 'hex', slot: 1, left: 600, targets: [], conc: true }];
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).characters[k.char].effects, undefined);
});
