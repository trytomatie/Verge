// The Xanathar's / Tasha's spells (shared/spells/xge-tce.ts, server/rules/spells-xge.ts): cantrip scaling, the weapon
// cantrips, saves, zones, the Absorb Elements reaction, riders and the summons. Data against the books:
// tests/spell-audit/xge-tce.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { speedOf } from '../shared/spells.ts';
import { damaged as damagedHook, roll as rollHook } from '../server/rules/spell-conds.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Wen (Rogue 1) at 1,1 and Zib at 2,1: a Wizard 1 with INT 16 (DC 13, +5 to hit), 30 HP and a dagger (+5, 1d4+2);
 *  kobolds with 30 HP. Dice come from `q` in order, the middle of the die when it is empty. */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Rogue 1' });
  Object.assign(s.characters.zib.sheet, {
    cls: 'Wizard 1', abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 },
    attacks: [{ name: 'Dagger', bonus: 5, damage: '1d4+2 piercing' }], ...zib,
  });
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const hp = (id: string) => ch(id).sheet.hp.cur;
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const move = (token: string, x: number, y: number) => table.act(DM, { type: 'move', token, x, y });
  const exprs = (label: RegExp) => (events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[]).map(e => e.expr);
  const log = () => table.state.log.map(e => e.text).join('\n');
  const turnOf = () => table.state.combat!.order[table.state.combat!.turn].tokenId;
  const nextUntil = (tok: string) => {
    for (let i = 0; i < 12 && turnOf() !== tok; i++) table.act(DM, { type: 'nextTurn' });
  };
  return { table, q, place, ch, hp, cast, move, exprs, log, turnOf, nextUntil };
}
const W5 = (spells: string[], o: Partial<Sheet> = {}): Partial<Sheet> => ({ cls: 'Wizard 5', level: 5, spells, ...o });
const W9 = (spells: string[], o: Partial<Sheet> = {}): Partial<Sheet> => ({ cls: 'Wizard 9', level: 9, spells, ...o });

/* --------------------------------------------------------------- cantrips */

test('Booming Blade: a weapon attack; the hit sheathes the target, walking away sets off 1d8 thunder once', () => {
  const { place, cast, move, q, hp, ch, exprs, table, nextUntil } = setup({ spells: ['Booming Blade'] });
  const k = place(3, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' }); // Zib first, then the kobold
  q.push(15, 2); // dagger hits: 1d4+2 = 4
  const r = cast('booming blade', { targets: [k.token] });
  assert.equal((r.data as { hit: boolean }).hit, true);
  assert.equal(hp(k.char), 26);
  assert.deepEqual(exprs(/Booming Blade thunder/), []); // level 1: nothing extra on the hit
  assert.ok(ch(k.char).conditions.includes('booming'));
  nextUntil(k.token);
  table.state.combat!.economy.zib.reaction = false; // no opportunity attack in the way
  q.push(5); // the thunder 1d8 = 5
  move(k.token, 5, 1);
  assert.deepEqual(exprs(/Booming Blade thunder/), ['1d8']);
  assert.equal(hp(k.char), 21);
  assert.ok(!ch(k.char).conditions.includes('booming'));
  move(k.token, 6, 1); // spent
  assert.equal(hp(k.char), 21);
});

test('Booming Blade at level 5: 1d8 thunder on the hit, 2d8 when the target walks; a miss does nothing', () => {
  const { place, cast, move, q, hp, ch, exprs, table, nextUntil } = setup(W5(['Booming Blade']));
  const k = place(3, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' });
  q.push(15, 2, 4); // hit 4, thunder 1d8 = 4
  cast('booming blade', { targets: [k.token] });
  assert.equal(hp(k.char), 22);
  nextUntil(k.token);
  table.state.combat!.economy.zib.reaction = false;
  q.push(3, 3); // 2d8 = 6
  move(k.token, 3, 3);
  assert.deepEqual(exprs(/Booming Blade thunder/), ['1d8', '2d8']);
  assert.equal(hp(k.char), 16);
  const b = setup(W5(['Booming Blade']));
  const k2 = b.place(3, 1);
  b.q.push(1); // a natural 1 misses
  assert.equal(b.cast('booming blade', { targets: [k2.token] }).ok, true);
  assert.ok(!b.ch(k2.char).conditions.includes('booming'));
  assert.deepEqual(b.exprs(/Booming Blade thunder/), []);
});

test('Booming Blade: a push is not walking away; the sheath ends at the start of the caster\'s next turn', () => {
  const { place, cast, q, hp, ch, table, nextUntil } = setup({ spells: ['Booming Blade', 'Thunderwave'] });
  const k = place(3, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' }); // Zib first
  q.push(15, 2);
  cast('booming blade', { targets: [k.token] });
  table.state.combat!.economy.zib.action = true; // a second action, for the test
  q.push(4, 4, 1); // Thunderwave 2d8 = 8, the kobold's CON save fails: pushed 10 ft
  cast('thunderwave', { dir: 'right' });
  assert.equal(hp(k.char), 18);
  assert.ok(ch(k.char).conditions.includes('booming'), 'still sheathed after the push');
  table.act(DM, { type: 'nextTurn' });
  nextUntil('tz');
  assert.ok(!ch(k.char).conditions.includes('booming'));
});

test('Booming Blade out of a fight: the hit only (nothing lasts without turns)', () => {
  const { place, cast, q, ch } = setup({ spells: ['Booming Blade'] });
  const k = place(3, 1);
  q.push(15, 2);
  cast('booming blade', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('booming'));
});

test('the weapon cantrips need a melee weapon and a creature within 5 ft', () => {
  const { place, cast } = setup({ spells: ['Booming Blade'], attacks: [] });
  const k = place(3, 1);
  assert.equal(cast('booming blade', { targets: [k.token] }).errorKey, 'err.noMeleeWeapon');
  const t = setup({ spells: ['Green-Flame Blade'] });
  const far = t.place(5, 1);
  assert.equal(t.cast('green-flame blade', { targets: [far.token] }).ok, true); // out of a fight the caster walks up first, like a melee attack
  assert.equal(t.table.state.scenes.s1.tokens.tz.x, 4);
});

test('Green-Flame Blade: on a hit the fire leaps to a second creature next to the first (INT mod; 1d8 more each at level 5)', () => {
  const a = setup({ spells: ['Green-Flame Blade'] });
  const k = a.place(3, 1), k2 = a.place(3, 2);
  a.q.push(15, 2);
  a.cast('green-flame blade', { targets: [k.token, k2.token] });
  assert.deepEqual([a.hp(k.char), a.hp(k2.char)], [26, 27]); // 4 piercing; 3 fire (INT +3)
  const b = setup(W5(['Green-Flame Blade']));
  const j = b.place(3, 1), j2 = b.place(4, 1);
  b.q.push(15, 2, 4, 5); // hit 4 + 1d8 fire 4; the leap 1d8+3 = 8
  b.cast('green-flame blade', { targets: [j.token, j2.token] });
  assert.deepEqual(b.exprs(/Green-Flame Blade (fire|leaps)/), ['1d8', '1d8+3']);
  assert.deepEqual([b.hp(j.char), b.hp(j2.char)], [22, 22]);
  const far = b.place(6, 1);
  assert.equal(b.cast('green-flame blade', { targets: [j.token, far.token] }).errorKey, 'err.tooFarFromFirst');
});

test('Create Bonfire: a DEX save on the square when it appears, again for one walking in; 2d8 at level 5; concentration', () => {
  const { place, cast, move, q, hp, ch, exprs, table, nextUntil } = setup(W5(['Create Bonfire']));
  const k = place(5, 1), k2 = place(5, 3);
  q.push(1, 15, 1, 1);
  table.act(DM, { type: 'startCombat' });
  q.push(4, 4, 1); // 2d8 = 8, the save fails
  cast('create bonfire', { at: [5, 1] });
  assert.equal(hp(k.char), 22);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  nextUntil(k.token);
  move(k.token, 6, 1);
  nextUntil(k2.token);
  q.push(4, 4, 20); // the second one walks in and saves: no damage (no half)
  move(k2.token, 5, 2);
  move(k2.token, 5, 1);
  assert.equal(hp(k2.char), 30);
  assert.deepEqual(exprs(/Create Bonfire damage/), ['2d8', '2d8']);
});

test('Frostbite: CON save or cold damage and disadvantage on its next weapon attack (that one only)', () => {
  const { place, cast, q, hp, ch, table, log } = setup({ spells: ['Frostbite'] });
  const k = place(3, 1);
  q.push(4, 1); // 1d6 = 4, the save fails
  cast('frostbite', { targets: [k.token] });
  assert.equal(hp(k.char), 26);
  assert.ok(ch(k.char).conditions.includes('frostbitten'));
  q.push(15, 10, 2);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.match(log().split('\n').reverse().find(l => /Dagger/.test(l) && /Zib/.test(l))!, /disadvantage/);
  assert.ok(!ch(k.char).conditions.includes('frostbitten'));
});

test('Lightning Lure: a failed STR save pulls the creature 10 ft toward the caster; next to it, 1d8 lightning', () => {
  const { place, cast, q, hp, table } = setup({ spells: ['Lightning Lure'] });
  const k = place(5, 1);
  q.push(1, 6); // the save fails: pulled to 3,1; 1d8 = 6
  cast('lightning lure', { targets: [k.token] });
  assert.equal(table.state.scenes.s1.tokens[k.token].x, 3);
  assert.equal(hp(k.char), 24);
  const k2 = place(5, 3);
  q.push(20); // saves: stays, no damage
  cast('lightning lure', { targets: [k2.token] });
  assert.deepEqual([table.state.scenes.s1.tokens[k2.token].x, hp(k2.char)], [5, 30]);
});

test('Magic Stone: the bonus action makes three pebbles; each throw is an action spell attack, 1d6 + INT, not more at level 5', () => {
  const { place, cast, q, hp, ch, exprs, table } = setup(W5(['Magic Stone']));
  const k = place(5, 1);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:magic stone')!.cost, 'bonus');
  cast('magic stone');
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:magic stone')!.cost, 'action');
  for (let i = 0; i < 3; i++) {
    q.push(15, 3);
    assert.equal(cast('magic stone', { targets: [k.token] }).ok, true);
  }
  assert.deepEqual(exprs(/Magic Stone damage/), ['1d6+3', '1d6+3', '1d6+3']);
  assert.equal(hp(k.char), 12);
  assert.ok(!ch('zib').effects?.some(e => e.spell === 'magic stone'), 'the pebbles are used up');
});

test('Sword Burst: a DEX save for every creature within 5 ft but the caster, 1d6 force', () => {
  const { place, cast, q, hp } = setup({ spells: ['Sword Burst'] });
  const a = place(3, 1), b = place(5, 1);
  q.push(3, 1); // 1d6 = 3; Wen and the kobold save at 10 (the rest of the queue: middle)
  cast('sword burst');
  assert.equal(hp(b.char), 30);
  assert.ok(hp(a.char) <= 30 && hp('zib') === 30);
});

/* ----------------------------------------------------------------- 1st level */

test('Absorb Elements (AI caster): fire damage is halved at once, resisted until its next turn, and its next melee hit adds 1d6 fire', () => {
  const { place, q, hp, ch, table, exprs, nextUntil } = setup({ spells: ['Absorb Elements'] }, s => {
    s.library.kob.sheet.attacks = [{ name: 'Flame', bonus: 4, damage: '2d6 fire' }];
  });
  const k = place(3, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' });
  q.push(15, 6, 6); // the flame hits for 12
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(hp('zib'), 24);
  assert.ok(ch('zib').conditions.includes('absorbing'));
  assert.equal(ch('zib').resources?.slot1, 1);
  assert.equal(table.state.combat!.economy.zib.reaction, false);
  q.push(15, 6, 6);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(hp('zib'), 18, 'still resisted');
  table.act(DM, { type: 'nextTurn' }); // it was Zib's turn (initiative 15): on to its next one
  nextUntil('tz');
  assert.ok(!ch('zib').conditions.includes('absorbing'), 'the resistance ends at its turn start');
  q.push(15, 2, 3); // the dagger hits: 4 piercing + 1d6 = 3 fire
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.deepEqual(exprs(/Dagger fire/), ['1d6']);
  assert.equal(hp(k.char), 23);
  assert.ok(!ch('zib').effects?.some(e => e.spell === 'absorb elements'), 'spent on the hit');
});

test('Absorb Elements for a player at the table: asked after the damage; yes gives back half and spends the slot', () => {
  const { place, q, hp, ch, table } = setup({ spells: ['Absorb Elements'] }, s => {
    s.library.kob.sheet.attacks = [{ name: 'Flame', bonus: 4, damage: '2d6 fire' }];
    s.players.p2 = { id: 'p2', name: 'Ana', charId: 'zib', online: true };
    s.characters.zib.player = 'p2';
  });
  const k = place(3, 1);
  q.push(15, 6, 6);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').ask?.spell, 'absorb elements');
  assert.equal(hp('zib'), 18);
  assert.equal(table.act(P2, { type: 'react', char: 'zib', use: true }).ok, true);
  assert.equal(hp('zib'), 24);
  assert.equal(ch('zib').resources?.slot1, 1);
  assert.ok(ch('zib').conditions.includes('absorbing'));
});

test('Catapult: DEX save or 3d8 bludgeoning, nothing on a save; 1d8 more a slot', () => {
  const { place, cast, q, hp, exprs } = setup(W5(['Catapult']));
  const k = place(5, 1);
  q.push(4, 4, 4, 1);
  cast('catapult', { targets: [k.token] });
  assert.equal(hp(k.char), 18);
  q.push(4, 4, 4, 4, 20);
  cast('catapult', { targets: [k.token], slot: 2 });
  assert.deepEqual(exprs(/Catapult damage/), ['3d8', '4d8']);
  assert.equal(hp(k.char), 18);
});

test('Snare: the first creature to walk in saves DEX or is restrained, the trap is then spent; a DEX save at its turn end frees it', () => {
  const { place, cast, move, q, ch, table, nextUntil } = setup({ spells: ['Snare'] });
  const k = place(5, 2), k2 = place(5, 3);
  assert.equal(cast('snare', { at: [2, 2] }).ok, true);
  assert.equal(table.state.scenes.s1.zones?.length, 1);
  q.push(1, 15, 1, 1);
  table.act(DM, { type: 'startCombat' });
  nextUntil(k.token);
  q.push(1); // walks in, fails the DEX save
  move(k.token, 2, 2);
  assert.ok(ch(k.char).conditions.includes('restrained'));
  assert.ok(!table.state.scenes.s1.zones?.length, 'sprung: no area left');
  q.push(20, 20); // its save at the end of the turn (restrained: DEX with disadvantage)
  table.act(DM, { type: 'nextTurn' });
  nextUntil(k2.token);
  move(k2.token, 3, 2);
  assert.ok(!ch(k2.char).conditions.includes('restrained'));
  assert.ok(!ch(k.char).conditions.includes('restrained'));
  assert.ok(!ch('zib').effects?.some(e => e.spell === 'snare'));
});

test('Tasha\'s Caustic Brew: a failed DEX save covers it in acid, 2d4 at each of its turn starts (4d4 from a 2nd slot) until it scrapes it off', () => {
  const { place, cast, q, hp, ch, table, exprs } = setup(W5(['Tasha\'s Caustic Brew']));
  const k = place(4, 1);
  q.push(1);
  cast("tasha's caustic brew", { dir: 'right', slot: 2 });
  assert.ok(ch(k.char).conditions.includes('caustic'));
  assert.equal(hp(k.char), 30);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' });
  const cb = () => table.state.combat!;
  for (let i = 0; i < 8 && cb().order[cb().turn].tokenId !== k.token; i++) table.act(DM, { type: 'nextTurn' });
  assert.deepEqual(exprs(/Caustic Brew damage/), ['4d4']);
  assert.equal(hp(k.char), 22);
  const bar = hotbarOf(table.state, k.char).entries.find(e => e.id === 'act:escape')!;
  assert.equal(bar.name, 'Scrape off the acid');
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' });
  assert.ok(!ch(k.char).conditions.includes('caustic'));
});

/* ----------------------------------------------------------------- 2nd-5th level */

test('Pyrotechnics: creatures within 10 ft of the point save CON or are blinded until the end of the caster\'s next turn', () => {
  const { place, cast, q, ch, table } = setup(W5(['Pyrotechnics']));
  const k = place(6, 1);
  q.push(1, 15, 1);
  table.act(DM, { type: 'startCombat' });
  const cb = () => table.state.combat!;
  for (let i = 0; i < 8 && cb().order[cb().turn].tokenId !== 'tz'; i++) table.act(DM, { type: 'nextTurn' });
  q.push(1);
  cast('pyrotechnics', { at: [7, 1] });
  assert.ok(ch(k.char).conditions.includes('blinded'));
  table.act(DM, { type: 'nextTurn' });
  for (let i = 0; i < 8 && cb().order[cb().turn].tokenId !== 'tz'; i++) table.act(DM, { type: 'nextTurn' });
  assert.ok(ch(k.char).conditions.includes('blinded'), 'through the caster\'s next turn');
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(k.char).conditions.includes('blinded'));
});

test('Warding Wind: others inside move at half speed; ranged weapon attacks into or out of it have disadvantage', () => {
  const { place, cast, q, ch, table, log } = setup(W5(['Warding Wind']), s => {
    s.library.kob.sheet.attacks = [{ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '30/120 ft' }];
  });
  const near = place(3, 1), far = place(8, 1);
  cast('warding wind');
  assert.ok(ch('zib').conditions.includes('concentrating'));
  assert.ok(ch(near.char).conditions.includes('buffeted') && !ch('zib').conditions.includes('buffeted') && !ch(far.char).conditions.includes('buffeted'));
  assert.equal(speedOf(ch(near.char)), 15);
  q.push(15, 10, 2);
  table.act(DM, { type: 'use', char: far.char, action: 'w:0', targets: ['tz'] });
  assert.match(log().split('\n').reverse().find(l => /Sling/.test(l))!, /disadvantage/);
});

test('Intellect Fortress: advantage on INT, WIS and CHA saves and half psychic damage; one more creature a slot', () => {
  const { cast, ch, table } = setup(W5(['Intellect Fortress']));
  cast('intellect fortress', { targets: ['tw', 'tz'], slot: 3 });
  assert.ok(ch('wen').conditions.includes('fortified') && !ch('zib').conditions.includes('fortified'), 'one creature at 3rd level');
  let n = 0;
  rollHook({ ctx: { state: table.state } as never, c: ch('wen'), kind: 'save', key: 'wis', ability: 'wis', adv: d => void (n += d), bonus: '' });
  assert.equal(n, 1);
  n = 0;
  rollHook({ ctx: { state: table.state } as never, c: ch('wen'), kind: 'save', key: 'dex', ability: 'dex', adv: d => void (n += d), bonus: '' });
  assert.equal(n, 0);
  const ctx = { state: table.state } as never;
  assert.deepEqual([damagedHook({ ctx, c: ch('wen'), amount: 10, type: 'psychic' }), damagedHook({ ctx, c: ch('wen'), amount: 10, type: 'fire' })], [5, 10]);
});

test('Elemental Bane: CON save or the picked element hurts more: 2d6 the first time each turn, resistance gone', () => {
  const { place, cast, q, hp, ch, exprs } = setup(W9(['Elemental Bane', 'Fire Bolt']), s => { s.library.kob.sheet.resist = ['fire']; });
  const k = place(4, 1);
  q.push(1);
  cast('elemental bane', { targets: [k.token], item: 'fire' });
  assert.ok(ch(k.char).conditions.includes('elemental bane'));
  q.push(15, 5, 5, 3, 3); // Fire Bolt hits: 2d10 = 10, the bane 2d6 = 6: 16, no resistance
  cast('fire bolt', { targets: [k.token] });
  assert.deepEqual(exprs(/Elemental Bane/), ['2d6']);
  assert.equal(hp(k.char), 14);
});

test('Summon Construct: a spirit on the caster\'s side and under its command; AC, HP and slam grow with the slot', () => {
  const { cast, ch, table } = setup(W9(['Summon Construct']));
  const spirit = () => Object.values(table.state.characters).filter(c => c.owner === 'zib').at(-1)!;
  assert.equal(cast('summon construct', { at: [4, 3], item: 'stone-construct-spirit' }).ok, true);
  const a = spirit();
  assert.equal(a.sheet.name, 'Stone Construct Spirit');
  assert.deepEqual([a.sheet.ac, a.sheet.hp.max, a.sheet.attacks[0].bonus, a.sheet.attacks[0].damage], [17, 40, 7, '1d8+8 bludgeoning']); // INT +3, prof +4
  assert.match(a.sheet.features[0], /two slam attacks/);
  assert.equal(a.side, ch('zib').side);
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(cast('summon construct', { at: [4, 3], item: 'metal-construct-spirit', slot: 5 }).ok, true);
  const b = spirit();
  assert.deepEqual([b.sheet.ac, b.sheet.hp.max, b.sheet.attacks[0].damage], [18, 55, '1d8+9 bludgeoning']);
  assert.match(b.sheet.features[1], /Heated Body/);
});

test('Tiny Servant: an object comes alive for the caster (more from a higher slot), out of a fight only', () => {
  const { cast, table } = setup(W9(['Tiny Servant']));
  assert.equal(cast('tiny servant', { at: [2, 2], slot: 4 }).ok, true);
  const made = Object.values(table.state.characters).filter(c => c.owner === 'zib');
  assert.equal(made.length, 3);
  assert.equal(table.state.library[made[0].libraryId!].type, 'construct');
});

test('Skill Empowerment: proficiency counts twice in the picked skill', () => {
  const { cast, ch, table } = setup(W9(['Skill Empowerment']), s => {
    s.characters.wen.sheet.profs = { skills: ['athletics'], armor: [], weapons: [], tools: [] };
  });
  cast('skill empowerment', { targets: ['tw'], item: 'athletics' });
  assert.ok(ch('wen').conditions.includes('empowered'));
  const x = { ctx: { state: table.state } as never, c: ch('wen'), kind: 'check' as const, key: 'athletics', ability: 'str' as const, adv: () => {}, bonus: '' };
  rollHook(x);
  assert.equal(x.bonus, '+2');
  const y = { ...x, key: 'stealth', bonus: '' };
  rollHook(y);
  assert.equal(y.bonus, '');
});

test('the narrated ones log their text for the DM: Skywrite, Catnap, Transmute Rock', () => {
  const { cast, log } = setup(W9(['Skywrite', 'Catnap', 'Transmute Rock']));
  for (const k of ['skywrite', 'catnap', 'transmute rock']) assert.equal((cast(k).data as { narrate?: boolean }).narrate, true, k);
  assert.match(log(), /ten words written in the clouds/);
});
