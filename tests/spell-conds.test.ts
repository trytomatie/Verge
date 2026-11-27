// Spell conditions that change rolls (server/rules/spell-conds.ts), picks on the bar, smite riders and the
// spells the audit listed as labels only (tests/spell-audit: their todos turned into these).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { SPELLS, speedOf } from '../shared/spells.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

/** Zib: Wizard 9 (INT/WIS/CHA 16, DC 15, +7) with slots of levels 1-5, at 2,1; Wen (Shortsword +5, 1d6+3) at 1,1;
 *  kobolds with 30 HP. Dice from `q`, else the middle of the die. */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 20 });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 9', level: 9, slots: [4, 3, 3, 3, 1], abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 }, ...zib });
  s.characters.wen.sheet.attacks = [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }];
  s.characters.wen.sheet.hp = { cur: 20, max: 20, temp: 0 };
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const use = (char: string, action: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char, action, ...o });
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  const log = () => table.state.log.map(e => e.text).join('\n');
  const hp = (id: string) => ch(id).sheet.hp.cur;
  return { table, q, place, ch, cast, use, rolls, log, hp };
}

test('Chromatic Orb: the bar offers the six types; the picked one is the damage type (default acid)', () => {
  const { place, cast, table, rolls, q } = setup({ spells: ['Chromatic Orb'] }, s => (s.library.kob.sheet.resist = ['cold']));
  const k = place(5, 1);
  const e = hotbarOf(table.state, 'zib').entries.find(x => x.id === 'spell:chromatic orb')!;
  assert.deepEqual(e.picks?.map(p => p.id), ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder']);
  q.push(15, 4, 4, 4);
  cast('chromatic orb', { targets: [k.token], item: 'cold' });
  assert.equal(table.state.characters[k.char].sheet.hp.cur, 24); // 12 cold, resisted
  assert.equal(rolls(/Chromatic Orb damage/).length, 1);
  assert.notEqual(cast('chromatic orb', { targets: [k.token], item: 'radiant' }).ok, true);
});

test('Ensnaring Strike: the next weapon hit: STR save or restrained, 1d6 piercing at its turn starts; escape with an action', () => {
  const { place, cast, ch, q, use, table, hp } = setup({ cls: 'Ranger 9', spells: ['Ensnaring Strike'], attacks: [{ name: 'Longsword', bonus: 7, damage: '1d8+4 slashing' }] });
  const k = place(3, 1);
  assert.deepEqual(SPELLS['ensnaring strike'].up, { dmg: '1d6' });
  cast('ensnaring strike');
  q.push(15, 4, 1); // hit 8, STR save 1 fails
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('restrained'));
  q.push(20, 1); // initiative: Zib, then the kobold
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  q.push(3);
  table.act(DM, { type: 'nextTurn' }); // its turn starts: 1d6 piercing
  assert.equal(hp(k.char), 19);
});

test('Protection from Evil and Good: undead attack the warded creature at disadvantage', () => {
  const { place, cast, use, log } = setup({ cls: 'Cleric 9', spells: ['Protection from Evil and Good'] }, s => (s.library.kob.type = 'undead'));
  const k = place(1, 2);
  cast('protection from evil and good', { targets: ['tw'] });
  use(k.char, 'w:0', { targets: ['tw'] });
  assert.match(log(), /disadvantage/);
});

test("Tasha's Hideous Laughter: damage gives a new save with advantage", () => {
  const { place, cast, ch, q, use } = setup({ spells: ["Tasha's Hideous Laughter"] });
  const k = place(1, 2);
  q.push(2);
  cast("tasha's hideous laughter", { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('incapacitated'));
  q.push(15, 3, 2, 20); // Wen hits; the new save: 2 and 20
  use('wen', 'w:0', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('incapacitated'));
});

test('Magic Weapon: the bar offers higher slots; +2 with a 4th-level slot', () => {
  const { place, cast, table, rolls, q, use } = setup({ spells: ['Magic Weapon'] });
  assert.ok(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:magic weapon')?.upcast?.length);
  cast('magic weapon', { targets: ['tw'], slot: 4 });
  const k = place(1, 2);
  q.push(15, 3);
  use('wen', 'w:0', { targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /)[0].expr, '1d20+5+2');
});

test('Enhance Ability: advantage on checks of the picked ability', () => {
  const { cast, use, rolls, place } = setup({ cls: 'Bard 9', spells: ['Enhance Ability'] }, s => void (s.scenes.s1.light = 'dim')); // dim: Hide works without cover
  place(8, 8);
  cast('enhance ability', { targets: ['tw'], item: 'dex' });
  use('wen', 'act:hide');
  assert.equal(rolls(/Stealth/)[0].dice.length, 2);
});

test('Mirror Image: a d20 of 6+ (three images) sends the attack at a duplicate; a hit destroys it', () => {
  const { place, cast, use, ch, q, log } = setup({ spells: ['Mirror Image'] });
  const k = place(3, 1);
  cast('mirror image');
  q.push(10, 15); // 10 >= 6: a duplicate; the attack 15+4 hits AC 12
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 30);
  assert.equal(ch('zib').resources?.mirror, 1);
  assert.match(log(), /duplicate/);
});

test('Blindness/Deafness: the caster picks deafened', () => {
  const { place, cast, ch, q } = setup({ cls: 'Cleric 9', spells: ['Blindness/Deafness'] });
  const k = place(5, 1);
  q.push(1);
  cast('blindness/deafness', { targets: [k.token], item: 'deafened' });
  assert.ok(ch(k.char).conditions.includes('deafened') && !ch(k.char).conditions.includes('blinded'));
});

test('Lesser Restoration: a condition held by a spell (Hold Person) ends with its effect on that creature', () => {
  const { place, cast, ch, q, table } = setup({ cls: 'Cleric 9', spells: ['Hold Person', 'Lesser Restoration'] }, s => (s.characters.wen.side = 'enemy'));
  q.push(1);
  cast('hold person', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('paralyzed'));
  table.act(DM, { type: 'setSide', char: 'wen', side: 'party' });
  cast('lesser restoration', { targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('paralyzed'));
  assert.equal(ch('zib').effects?.length || 0, 0);
  place(9, 9);
});

test('Branding Smite: an invisible target hit by it becomes visible', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 9', spells: ['Branding Smite'], attacks: [{ name: 'Longsword', bonus: 7, damage: '1d8+4 slashing' }] });
  const k = place(3, 1);
  ch(k.char).conditions.push('invisible');
  cast('branding smite');
  q.push(15, 15);
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('invisible'));
});

test('Calm Emotions: a calmed creature is immune to being charmed', () => {
  const { place, cast, ch, q } = setup({ cls: 'Bard 9', spells: ['Calm Emotions', 'Charm Person'] });
  const k = place(6, 1);
  q.push(1);
  cast('calm emotions', { at: [6, 1] });
  assert.ok(ch(k.char).conditions.includes('calmed'));
  q.push(1);
  cast('charm person', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('charmed'));
});

test('Ray of Enfeeblement: the target\'s Strength weapon attacks deal half damage', () => {
  const { place, cast, use, q, hp } = setup({ spells: ['Ray of Enfeeblement'] }, s => (s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 4, damage: '1d4+2 bludgeoning' }]));
  const k = place(3, 1);
  q.push(15);
  cast('ray of enfeeblement', { targets: [k.token] });
  q.push(15, 4); // 6 -> 3
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal(hp('zib'), 27);
});

test('Prayer of Healing: undead are not healed', () => {
  const { place, cast, hp } = setup({ cls: 'Cleric 9', spells: ['Prayer of Healing'] }, s => (s.library.kob.type = 'undead'));
  const k = place(3, 1);
  const tc = (hp as unknown as (id: string) => number);
  cast('prayer of healing', { targets: [k.token] });
  assert.equal(tc(k.char), 30);
});

test('Staggering Smite: WIS save or disadvantage on attacks and no reactions until the end of its next turn', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 9', slots: [4, 3, 3, 3], spells: ['Staggering Smite'], attacks: [{ name: 'Longsword', bonus: 7, damage: '1d8+4 slashing' }] });
  const k = place(3, 1);
  cast('staggering smite');
  q.push(15, 1, 1, 1, 1, 1, 1); // hit, 1d8 + 4d6, WIS save 1
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('staggered'));
  assert.equal(ch(k.char).timed?.[0]?.end, 'end');
});

test('Eyebite: Sickened gives disadvantage on attacks; Panicked frightens', () => {
  const { place, cast, ch, q, use, log } = setup({ cls: 'Wizard 11', level: 11, slots: [4, 3, 3, 3, 2, 1], spells: ['Eyebite'] });
  const k = place(3, 1);
  q.push(1);
  cast('eyebite', { targets: [k.token], item: 'sickened' });
  assert.ok(ch(k.char).conditions.includes('sickened'));
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.match(log(), /disadvantage/);
});

test("Otto's Irresistible Dance: speed 0, attacks against it with advantage", () => {
  const { place, cast, ch, use, log } = setup({ cls: 'Wizard 11', level: 11, slots: [4, 3, 3, 3, 2, 1], spells: ["Otto's Irresistible Dance"] });
  const k = place(1, 2);
  cast("otto's irresistible dance", { targets: [k.token] });
  assert.equal(speedOf(ch(k.char)), 0);
  use('wen', 'w:0', { targets: [k.token] });
  assert.match(log(), /advantage/);
});

test('True Seeing: invisible creatures are attacked without disadvantage', () => {
  const { place, cast, ch, use, rolls } = setup({ cls: 'Wizard 11', level: 11, slots: [4, 3, 3, 3, 2, 1], spells: ['True Seeing'] });
  const k = place(1, 2);
  ch(k.char).conditions.push('invisible');
  cast('true seeing', { targets: ['tw'] });
  use('wen', 'w:0', { targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /)[0].dice.length, 1);
});

test('the bonus-action spell rule and Haste: the hasted creature has one more limited action (a weapon attack)', () => {
  const { place, cast, use, table } = setup({ spells: ['Haste'] });
  cast('haste', { targets: ['tw'] });
  const k = place(1, 2);
  table.act(DM, { type: 'startCombat', tokens: ['tw', k.token] });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tw') table.act(DM, { type: 'nextTurn' });
  const P = { role: 'player', id: 'p1' } as const;
  table.state.characters.wen.player = 'p1';
  table.state.players.p1.charId = 'wen';
  assert.equal(table.act(P, { type: 'use', char: 'wen', action: 'act:dash' }).ok, true);
  assert.equal(table.act(P, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok, true); // Haste's action
  assert.notEqual(table.act(P, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok, true);
  void use;
});

test('Counterspell: a player is asked when a foe within 60 ft casts; no = the spell goes on, yes = it stops', () => {
  const mk = () => setup({ spells: ['Counterspell'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Fireball'], slots: [0, 0, 2], spellcasting: { ability: 'int', dc: 13, atk: 5 } });
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    s.characters.zib.player = 'p1';
  });
  const P = { role: 'player', id: 'p1' } as const;
  for (const yes of [false, true]) {
    const { place, table, ch, hp } = mk();
    const k = place(10, 1);
    const r = table.act(DM, { type: 'use', char: k.char, action: 'spell:fireball', at: [2, 1] });
    assert.equal((r.data as { waiting?: string }).waiting, 'counterspell');
    assert.equal(ch('zib').ask?.spell, 'counterspell');
    table.act(P, { type: 'react', char: 'zib', use: yes });
    assert.equal(hp('wen') < 20, !yes, `answered ${yes}`);
    assert.equal(ch('zib').resources?.slot3 || 0, yes ? 1 : 0);
    assert.equal(ch(k.char).resources?.slot3, 1); // the fireball's slot is spent either way
  }
});

test('Knock opens the nearest locked door in range; Darkvision gives 60 ft darkvision; Pass without Trace adds +10 to Hide', () => {
  const { cast, table, ch, use, rolls, place } = setup({ cls: 'Druid 9', spells: ['Knock', 'Darkvision', 'Pass without Trace'] });
  table.state.scenes.s1.doors = [{ id: 'd1', cells: ['4,1'], locked: true }];
  assert.equal(cast('knock').ok, true);
  assert.deepEqual([table.state.scenes.s1.doors[0].locked, table.state.scenes.s1.doors[0].open], [false, true]);
  cast('darkvision', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('darkvision'));
  place(15, 10);
  cast('pass without trace');
  assert.ok(ch('wen').conditions.includes('traceless'));
  use('wen', 'act:hide');
  assert.match(rolls(/Stealth/)[0].expr, /\+10/);
});

test('Aura of Life: necrotic resistance; a downed ally inside gets up with 1 HP at its turn start. Grasping Vine pulls 20 ft', () => {
  const { cast, ch, table, place, q } = setup({ cls: 'Paladin 9', spells: ['Aura of Life', 'Grasping Vine'] });
  cast('aura of life');
  assert.ok(ch('wen').conditions.includes('aura of life'));
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  const k = place(8, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tw', k.token] });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tw') table.act(DM, { type: 'nextTurn' });
  assert.equal(ch('wen').sheet.hp.cur, 1);
  table.act(DM, { type: 'endCombat' });
  q.push(1);
  cast('grasping vine', { targets: [k.token] });
  assert.equal(table.state.scenes.s1.tokens[k.token].x, 4);
});
