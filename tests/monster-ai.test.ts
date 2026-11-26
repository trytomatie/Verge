// Engine-played monster turns (server/rules/monster.ts, monster-spells.ts): casters walk into spell range and
// keep their distance, Multiattack, control spells on the dangerous foe, upcasting, tactics keywords, and stat
// block damage riders ("plus 3 (1d6) necrotic damage") from the import to the hit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { multiattackOf, parseTactics } from '../server/rules/monster.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { ridersOf } from '../shared/spells.ts';
import { TACTICS, attackOf, cleanTemplate, parseCreature } from '../shared/statblock.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;

const HERALD = `Herald of the Demon King
Medium undead, lawful evil
Armor Class 15 (chain mail)
Hit Points 52 (8d8 + 16)
Speed 30 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 14 (+2) 10 (+0) 12 (+1) 15 (+2)
Senses darkvision 60 ft., passive Perception 11
Languages Common
Challenge 3 (700 XP)
Innate Spellcasting. The herald's spellcasting ability is Charisma (spell save DC 12, +4 to hit with spell attacks). It can innately cast the following spells, requiring no material components:
At will: chill touch
2/day each: hold person, inflict wounds
Actions
Multiattack. The herald makes two longsword attacks.
Longsword. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage plus 3 (1d6) necrotic damage.`;

function tpl(o: Record<string, unknown>, name = 'Cultist Mage'): NpcTemplate {
  const t = cleanTemplate({ side: 'enemy', cr: '3', sheet: { ...sheet(name, { abilities: { str: 8, dex: 12, con: 12, int: 16, wis: 12, cha: 10 }, hp: { cur: 30, max: 30, temp: 0 } }), ...o } });
  assert.ok(typeof t !== 'string', String(t));
  return t;
}

/** A wide room (cols squares) with Wen (1,1) and Zib (2,1); every die rolls half its sides (d20 = 10). */
function setup(lib: Record<string, NpcTemplate>, cols = 10, mut?: (s: GameState) => void) {
  const s = makeState();
  s.scenes.s1.grid.cols = cols;
  for (const [id, t] of Object.entries(lib)) s.library[id] = { ...t, id };
  mut?.(s);
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2) });
  const place = (id: string, x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: id, x, y }).data as { token: string; char: string };
  const ch = (id: string): Character => table.state.characters[id];
  const turn = (token: string) => {
    const r = table.act(DM, { type: 'monsterTurn', token });
    assert.ok(r.ok, String(r.error));
    return r.data as Record<string, any>;
  };
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  return { table, place, ch, turn, tok };
}

const herald = () => {
  const t = parseCreature(HERALD);
  assert.ok(typeof t !== 'string', String(t));
  return t;
};
// Wen is the dangerous one (level 5, a greatsword); Zib is nearer the monsters but harmless
const dangerousWen = (s: GameState) => {
  Object.assign(s.characters.wen.sheet, { level: 5, attacks: [{ name: 'Greatsword', bonus: 7, damage: '2d6+4 slashing' }] });
  s.characters.zib.sheet.hp = { cur: 40, max: 40, temp: 0 };
};

/* ---------------------------------------------------------------- riders */

test('stat block riders: "plus 3 (1d6) necrotic damage" is kept, shown on the bar and rolled on a hit with its own type', () => {
  assert.equal(attackOf('Longsword', 'Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage plus 3 (1d6) necrotic damage.')?.damage, '1d8+3 slashing plus 1d6 necrotic');
  assert.equal(attackOf('Bite', 'Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 9 (1d10 + 4) piercing damage plus 7 (2d6) poison damage, and the target must save.')?.damage, '1d10+4 piercing plus 2d6 poison');
  assert.deepEqual(ridersOf('1d8+3 slashing plus 1d6 necrotic plus 2 fire'), [{ expr: '1d6', type: 'necrotic' }, { expr: '2', type: 'fire' }]);
  assert.deepEqual(ridersOf('1d6+2 piercing'), []);

  const { place, ch, turn, table } = setup({ herald: herald() }, 10, s => {
    s.characters.zib.sheet.hp = { cur: 40, max: 40, temp: 0 };
    s.characters.zib.sheet.immune = ['necrotic'];
    s.characters.wen.sheet.hp = { cur: 40, max: 40, temp: 0 };
  });
  const h = place('herald', 3, 1); // next to Zib only
  assert.equal(hotbarOf(table.state, h.char).entries.find(e => e.name === 'Longsword')?.damage, '1d8+3 slashing + 1d6 necrotic');
  const r = turn(h.token);
  assert.equal(r.attack.target, 'Zib');
  assert.equal(ch('zib').sheet.hp.cur, 40 - 7 - 7); // 1d8+3 = 7 twice; the necrotic rider (3) does nothing to an immune target
  table.act(DM, { type: 'move', token: h.token, x: 0, y: 2 }); // next to Wen only
  turn(h.token);
  assert.equal(ch('wen').sheet.hp.cur, 40 - 10 - 10); // 7 slashing + 3 necrotic, twice
});

/* ------------------------------------------------------------ multiattack */

test('multiattack: the count and the named attacks from 2014, 2024 and editor wording', () => {
  const atk = (name: string) => ({ name, bonus: 4, damage: '1d6+2 slashing' });
  const c = (text: string, names: string[]): Character => ({ id: 'x', kind: 'npc', side: 'enemy', conditions: [], sheet: sheet('X', { features: [`Multiattack. ${text}`], attacks: names.map(atk) }) });
  const read = (text: string, names: string[]) => {
    const ch = c(text, names), m = multiattackOf(ch, ch.sheet.attacks);
    return m && { n: m.n, named: m.named.map(a => a.name) };
  };
  assert.deepEqual(read('The lurker makes two attacks: one with its bite and one with its tail.', ['Bite', 'Tail Lash']), { n: 2, named: ['Bite', 'Tail Lash'] });
  assert.deepEqual(read('The bear makes three attacks: one with its bite and two with its claws.', ['Bite', 'Claws']), { n: 3, named: ['Bite', 'Claws', 'Claws'] });
  assert.deepEqual(read('The warden makes two Slam attacks.', ['Slam', 'Cinder Javelin']), { n: 2, named: ['Slam', 'Slam'] });
  assert.deepEqual(read('The herald makes two longsword attacks.', ['Longsword']), { n: 2, named: ['Longsword', 'Longsword'] });
  assert.deepEqual(read('Makes two attacks: one bite, one claw.', ['Bite', 'Claw']), { n: 2, named: ['Bite', 'Claw'] });
  assert.deepEqual(read('The knight makes two melee attacks.', ['Greatsword']), { n: 2, named: [] });
  assert.deepEqual(read('Greift zweimal an.', ['Biss']), { n: 2, named: [] }); // unreadable: two
  assert.deepEqual(read('The scout makes two attacks with its shortsword or two with its longbow.', ['Shortsword', 'Longbow']), { n: 2, named: ['Shortsword', 'Shortsword'] });
  const none: Character = { id: 'y', kind: 'npc', side: 'enemy', conditions: [], sheet: sheet('Y') };
  assert.equal(multiattackOf(none, []), undefined);
});

test('multiattack: a creature with Multiattack makes all its attacks, the next foe in reach when the first falls', () => {
  const ogre = tpl({ attacks: [{ name: 'Claw', bonus: 6, damage: '1d6+4 slashing' }], features: ['Multiattack. The brute makes three attacks with its claws.'] }, 'Brute');
  const { place, ch, turn } = setup({ ogre }, 10, s => {
    s.characters.wen.sheet.hp = { cur: 7, max: 7, temp: 0 };
    s.characters.zib.sheet.hp = { cur: 20, max: 20, temp: 0 };
  });
  const o = place('ogre', 2, 2); // next to Wen (1,1) and Zib (2,1)
  const r = turn(o.token);
  assert.equal(r.attacks.length, 3);
  assert.deepEqual(r.attacks.map((x: any) => x.target), ['Wen', 'Zib', 'Zib']); // 7 damage drops Wen, then Zib
  assert.equal(ch('zib').sheet.hp.cur, 20 - 7 - 7);
});

test('multiattack: an engine-played creature with class levels makes its Extra Attack (the class `attacks` hook)', () => {
  const raider = tpl({ attacks: [{ name: 'Greataxe', bonus: 5, damage: '1d12+3 slashing' }] }, 'Raider');
  const tough = (s: GameState) => void (s.characters.zib.sheet.hp = { cur: 60, max: 60, temp: 0 });
  // an NPC given barbarian levels on its sheet (templates carry no class), next to Zib (2,1)
  const raid = (level: number) => {
    const t = setup({ raider }, 10, tough);
    const p = t.place('raider', 3, 1);
    Object.assign(t.ch(p.char).sheet, { classId: 'barbarian', level });
    return { ...t, r: t.turn(p.token) };
  };
  const a = raid(5);
  assert.equal(a.r.attacks?.length, 2);
  assert.equal(a.ch('zib').sheet.hp.cur, 60 - 9 - 9);
  // an AI-played PC (no player) too: Wen as a level 5 paladin
  const wen = a.ch('wen');
  Object.assign(wen.sheet, { classId: 'paladin', level: 5 });
  assert.equal(multiattackOf(wen, wen.sheet.attacks)?.n, 2);
  // level 4: one attack
  const b = raid(4);
  assert.equal(b.r.attacks, undefined);
  assert.ok(b.r.attack);
});

/* ---------------------------------------------------------------- casters */

test('caster AI: next to an enemy it steps away and casts instead of stabbing', () => {
  const mage = tpl({ spells: ['fire bolt'], attacks: [{ name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] });
  const { place, turn, tok } = setup({ mage });
  const m = place('mage', 3, 1); // next to Zib
  const r = turn(m.token);
  assert.equal(r.spell?.name, 'fire bolt');
  assert.equal(r.attack, undefined);
  const t = tok(m.token);
  assert.ok(Math.max(Math.abs(t.x - 2), Math.abs(t.y - 1)) > 1, `still next to Zib at ${t.x},${t.y}`);
});

test('caster AI: out of range it dashes only until its spell reaches, never into melee', () => {
  const mage = tpl({ spells: ['fire bolt'] });
  const { place, turn, tok } = setup({ mage }, 40);
  const m = place('mage', 35, 1); // 165 ft from Zib; Fire Bolt reaches 120 ft
  const r = turn(m.token);
  assert.equal(r.dashed, true);
  assert.equal(tok(m.token).x, 26); // 24 squares = 120 ft from Zib, not a step further
});

test('caster AI: walks into range and casts in the same turn', () => {
  const mage = tpl({ spells: ['fire bolt'] });
  const { place, turn, tok } = setup({ mage }, 40);
  const m = place('mage', 30, 1); // 140 ft: 30 ft of walking brings Zib into range
  const r = turn(m.token);
  assert.equal(r.spell?.name, 'fire bolt');
  const x = tok(m.token).x;
  assert.ok(x <= 26 && x >= 24, `cast from ${x}`); // in range, and no closer than needed
});

/* ------------------------------------------------------------------- boss */

test('boss AI (the Herald): closes in and holds the dangerous PC, then uses Multiattack with its riders', () => {
  const { place, ch, turn, tok } = setup({ herald: herald() }, 30, dangerousWen);
  const h = place('herald', 15, 1); // 65 ft from Zib: out of Hold Person's 60 ft
  const r1 = turn(h.token);
  assert.equal(r1.spell?.name, 'hold person');
  assert.ok(ch('wen').conditions.includes('paralyzed'), 'Wen (dangerous) is held, not Zib (nearer)');
  assert.ok(!ch('zib').conditions.includes('paralyzed'));
  assert.equal(tok(h.token).x, 9); // walked its full 30 ft toward them while casting
  assert.equal(ch(h.char).resources?.['day:hold person'], 1);
  const r2 = turn(h.token);
  assert.equal(r2.spell, undefined); // keeps concentrating on Hold Person
  assert.equal(r2.attacks?.length, 2);
  assert.equal(ch('zib').sheet.hp.cur, 40 - 2 * (7 + 3)); // two longsword hits, each 7 slashing + 3 necrotic
});

test('control AI: never holds a foe that is already held or out of the fight; holds the next one', () => {
  const { place, ch, turn } = setup({ herald: herald() }, 30, s => {
    dangerousWen(s);
    s.characters.wen.conditions.push('paralyzed');
  });
  const h = place('herald', 10, 1);
  const r = turn(h.token);
  assert.equal(r.spell?.name, 'hold person');
  assert.ok(ch('zib').conditions.includes('paralyzed'));
});

/* -------------------------------------------------------------- upcasting */

test('slots: a lowest-level Magic Missile finishes a weak foe (no upcast); Hold Person upcasts for a second target', () => {
  const a = setup({ mage: tpl({ spells: ['magic missile'], slots: [2, 2] }) });
  const m = a.place('mage', 6, 1);
  const r = a.turn(m.token);
  assert.equal(r.spell?.name, 'magic missile');
  assert.equal(r.spell?.slot, 1);
  assert.deepEqual([a.ch(m.char).resources?.slot1, a.ch(m.char).resources?.slot2], [1, undefined]);

  const b = setup({ mage: tpl({ spells: ['hold person'], slots: [0, 1, 1], spellcasting: { ability: 'int', dc: 30, atk: 5, fixed: true } }) });
  const n = b.place('mage', 6, 1);
  const r2 = b.turn(n.token);
  assert.equal(r2.spell?.name, 'hold person');
  assert.equal(r2.spell?.slot, 3);
  assert.ok(b.ch('wen').conditions.includes('paralyzed') && b.ch('zib').conditions.includes('paralyzed'));
});

/* --------------------------------------------------------------- tactics */

test('tactics keywords: aggressive, caster, skirmisher, boss (and chips for the creature editor)', () => {
  const t = parseTactics('aggressive, boss');
  assert.deepEqual([t.aggressive, t.boss, t.spells, t.distance], [true, true, false, false]);
  const sk = parseTactics('skirmisher');
  assert.deepEqual([sk.distance, sk.weakest, sk.aggressive], [true, true, false]);
  assert.equal(parseTactics('caster').spells, true);
  assert.equal(parseTactics('casters first').spells, false);
  for (const k of ['aggressive', 'caster', 'skirmisher', 'boss']) assert.ok(TACTICS.some(([id]) => id === k), k);
});

test('tactics: an archer shoots from where it stands; "aggressive" makes it close in and stab', () => {
  const archer = (tactics?: string) => ({ ...tpl({ attacks: [{ name: 'Shortbow', bonus: 4, damage: '1d6+2 piercing', range: '80/320 ft' }, { name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] }, 'Archer'), ...(tactics ? { tactics } : {}) });
  const a = setup({ archer: archer() });
  const r = a.turn(a.place('archer', 8, 1).token);
  assert.deepEqual([r.at, r.attack.name], [undefined, 'Shortbow']);
  const b = setup({ archer: archer('aggressive') });
  const r2 = b.turn(b.place('archer', 8, 1).token);
  assert.deepEqual([r2.at, r2.attack.name], [[3, 1], 'Dagger']);
});

test('tactics: "guard" someone is not "hold" (a whole fight once stood still: "can\'t reach anyone"); hold the line still holds', () => {
  assert.equal(parseTactics('boss: Zoran presses the nearest; veterans guard Zoran, aggressive').hold, false);
  assert.equal(parseTactics('the shaman casts hold person first').hold, false);
  assert.equal(parseTactics('hold the line').hold, true);
  assert.equal(parseTactics('stay put').hold, true);
  const b = setup({ thug: tpl({ attacks: [{ name: 'Club', bonus: 4, damage: '1d4+2 bludgeoning' }] }, 'Thug') });
  const t = b.place('thug', 5, 1).token;
  b.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', t] });
  b.table.act(DM, { type: 'tactics', text: 'thugs guard the boss' });
  const cb = b.table.state.combat!;
  cb.turn = cb.order.findIndex(o => o.tokenId === t);
  const r = b.turn(t);
  assert.equal(r.attack?.name, 'Club');
});
