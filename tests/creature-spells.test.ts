// Optional spellcasting for creatures (Sheet.spellcasting + spells/slots): casting through the PC spell engine,
// innate uses, long-rest recovery, the monster AI's spell choice, stat block import and the player view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, NpcTemplate } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { statsOf } from '../shared/spells.ts';
import { cleanTemplate, matchSpell, parseCreature } from '../shared/statblock.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;

/** A library caster "Cultist Mage" (INT 16, CR 3) built through cleanTemplate like the editor saves it. */
function mage(o: Record<string, unknown> = {}): NpcTemplate {
  const t = cleanTemplate({
    side: 'enemy', cr: '3',
    sheet: { ...sheet('Cultist Mage', { abilities: { str: 8, dex: 12, con: 12, int: 16, wis: 12, cha: 10 }, hp: { cur: 30, max: 30, temp: 0 } }), ...o },
  });
  assert.ok(typeof t !== 'string');
  return t;
}

function setup(tpl: NpcTemplate, mut?: (s: GameState) => void) {
  const s = makeState();
  s.library.mage = { ...tpl, id: 'mage' };
  mut?.(s);
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2) });
  const place = (id: string, x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: id, x, y }).data as { token: string; char: string };
  return { table, place, ch: (id: string) => table.state.characters[id] };
}

test('creature spellcasting: DC and attack from ability + CR proficiency unless set by hand; slots kept', () => {
  const t = mage({ spells: ['Fire Bolt', 'magic missile'], slots: [3, 0, 0, 0], spellcasting: { ability: 'int', dc: 99, atk: 99, level: 5, innate: [{ per: 1, spells: ['Misty Step', 'not a spell'] }] } });
  assert.deepEqual(t.sheet.spellcasting, { ability: 'int', dc: 13, atk: 5, level: 5, innate: [{ per: 1, spells: ['misty step'] }] }); // 8 + 2 + 3
  assert.deepEqual(t.sheet.slots, [3]);
  const fixed = mage({ spellcasting: { ability: 'cha', dc: 15, atk: 7, fixed: true } });
  assert.deepEqual(fixed.sheet.spellcasting, { ability: 'cha', dc: 15, atk: 7, fixed: true });
  const same = mage({ spellcasting: { ability: 'int', dc: 13, atk: 5, fixed: true } });
  assert.equal(same.sheet.spellcasting?.fixed, undefined); // matches the auto numbers: follows them again
  const st = statsOf({ id: 'x', kind: 'npc', side: 'enemy', sheet: t.sheet, conditions: [] });
  assert.deepEqual([st.spellDc, st.spellAtk, st.castLevel, st.castAb], [13, 5, 5, 'int']);
});

test('creature spellcasting: casts through the spell engine, spends slots, scales cantrips by caster level, long rest restores', () => {
  const { table, place, ch } = setup(mage({ spells: ['fire bolt', 'magic missile'], slots: [1], spellcasting: { ability: 'int', level: 5 } }));
  const m = place('mage', 6, 1);
  const bar = hotbarOf(table.state, m.char);
  assert.deepEqual(bar.slots, [{ level: 1, max: 1, left: 1 }]);
  assert.equal(bar.entries.find(e => e.id === 'spell:fire bolt')?.damage, '2d10 fire'); // caster level 5
  assert.equal(bar.entries.find(e => e.id === 'spell:fire bolt')?.hit, 5);
  const r = table.act(DM, { type: 'use', char: m.char, action: 'spell:magic missile', targets: ['tw'] });
  assert.ok(r.ok, String(r.error));
  assert.equal(ch(m.char).resources?.slot1, 1);
  assert.match(table.state.log.map(l => l.text).join('\n'), /Magic Missile/);
  assert.ok(hotbarOf(table.state, m.char).entries.find(e => e.id === 'spell:magic missile')?.disabled);
  assert.equal(table.act(DM, { type: 'use', char: m.char, action: 'spell:magic missile', targets: ['tw'] }).ok, false);
  table.act(DM, { type: 'rest', kind: 'long', chars: [m.char] });
  assert.equal(hotbarOf(table.state, m.char).entries.find(e => e.id === 'spell:magic missile')?.disabled, undefined);
});

test('creature spellcasting: innate spells need no slot, count their uses per day, at will is endless', () => {
  const { table, place, ch } = setup(mage({ spellcasting: { ability: 'cha', innate: [{ per: 0, spells: ['fire bolt'] }, { per: 1, spells: ['magic missile'] }] } }));
  const m = place('mage', 6, 1);
  const mm = () => hotbarOf(table.state, m.char).entries.find(e => e.id === 'spell:magic missile')!;
  assert.deepEqual([mm().innate, mm().slot, mm().uses], [true, 0, { left: 1, max: 1 }]);
  assert.ok(table.act(DM, { type: 'use', char: m.char, action: 'spell:magic missile', targets: ['tw'] }).ok);
  assert.equal(ch(m.char).resources?.['day:magic missile'], 1);
  assert.equal(ch(m.char).resources?.slot1, undefined);
  assert.match(mm().disabled || '', /None left/);
  for (let i = 0; i < 3; i++) assert.ok(table.act(DM, { type: 'use', char: m.char, action: 'spell:fire bolt', targets: ['tw'] }).ok); // at will
  table.act(DM, { type: 'rest', kind: 'long', chars: [m.char] });
  assert.deepEqual(mm().uses, { left: 1, max: 1 });
});

test('monster AI: heals a badly hurt ally before attacking', () => {
  const { table, place, ch } = setup(mage({ spells: ['cure wounds', 'fire bolt'], slots: [2] }));
  const m = place('mage', 6, 1), k = place('kob', 7, 1);
  ch(k.char).sheet.hp = { cur: 1, max: 20, temp: 0 };
  const r = table.act(DM, { type: 'monsterTurn', token: m.token }).data as { spell?: { name: string } };
  assert.equal(r.spell?.name, 'cure wounds');
  assert.ok(ch(k.char).sheet.hp.cur > 1);
  assert.equal(ch(m.char).resources?.slot1, 1);
});

test('monster AI: an area spell on a group beats a single-target cantrip, and leaves allies out', () => {
  const { table, place } = setup(mage({ spells: ['fire bolt', 'fireball'], slots: [4, 3, 2] }));
  const m = place('mage', 8, 1);
  const r = table.act(DM, { type: 'monsterTurn', token: m.token }).data as { spell?: { name: string } };
  assert.equal(r.spell?.name, 'fireball'); // Wen and Zib stand together
  assert.equal(table.state.characters[m.char].resources?.slot3, 1);
});

test('monster AI: out of slots it falls back to a cantrip', () => {
  const { table, place, ch } = setup(mage({ spells: ['fire bolt', 'magic missile'], slots: [1] }));
  const m = place('mage', 6, 1);
  ch(m.char).resources = { slot1: 1 };
  const r = table.act(DM, { type: 'monsterTurn', token: m.token }).data as { spell?: { name: string } };
  assert.equal(r.spell?.name, 'fire bolt');
});

test('monster AI: keeps a running concentration spell instead of swapping to one no stronger', () => {
  const { table, place, ch } = setup(mage({ spells: ['hold person', 'fire bolt'], slots: [3, 3], spellcasting: { ability: 'int', dc: 30, atk: 5, fixed: true } }));
  const m = place('mage', 6, 1);
  assert.ok(table.act(DM, { type: 'use', char: m.char, action: 'spell:hold person', targets: ['tw'] }).ok);
  assert.ok(ch('wen').conditions.includes('paralyzed'));
  const r = table.act(DM, { type: 'monsterTurn', token: m.token }).data as { spell?: { name: string } };
  assert.equal(r.spell?.name, 'fire bolt');
  assert.ok(ch('wen').conditions.includes('paralyzed'));
  assert.ok(ch(m.char).effects?.some(e => e.spell === 'hold person' && e.conc));
});

test('monster AI: "spells first" and "heal allies" are tactics keywords', async () => {
  const { parseTactics } = await import('../server/rules/monster.ts');
  const t = parseTactics('spells first, heal allies');
  assert.deepEqual([t.spells, t.support, t.casters], [true, true, false]);
  assert.equal(parseTactics('casters first').spells, false);
});

test('players never see a creature\'s spells, slots or spellcasting', () => {
  const { table, place } = setup(mage({ spells: ['fire bolt'], slots: [2], spellcasting: { ability: 'int', innate: [{ per: 1, spells: ['misty step'] }] } }));
  const m = place('mage', 6, 1);
  const seen = viewFor(table.state, { role: 'player', id: 'p1' }).characters[m.char].sheet;
  assert.deepEqual([seen.spells, seen.slots, seen.spellcasting], [[], undefined, undefined]);
});

/* ------------------------------------------------------------------ import */

const MAGE_2014 = `Hedge Sorcerer
Medium humanoid (any race), any alignment
Armor Class 12 (15 with mage armor)
Hit Points 40 (9d8)
Speed 30 ft.
STR DEX CON INT WIS CHA
9 (-1) 14 (+2) 11 (+0) 17 (+3) 12 (+1) 11 (+0)
Senses passive Perception 11
Languages any four languages
Challenge 6 (2,300 XP)
Spellcasting. The sorcerer is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The sorcerer has the following wizard spells prepared:
Cantrips (at will): fire bolt, light, mage hand, prestidigitation
1st level (4 slots): detect magic, mage armor, magic missile, shield
2nd level (3 slots): misty step, suggestion
3rd level (3 slots): counterspell, fireball, fly
4th level (3 slots): greater invisibility, ice storm
5th level (1 slot): cone of cold
7th level (1 slot): finger of death, crown of stars, power word pain
Actions
Dagger. Melee or Ranged Weapon Attack: +5 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 4 (1d4 + 2) piercing damage.`;

const DROW_2014 = `Tunnel Elf Scout
Medium humanoid (elf), neutral evil
Armor Class 15 (chain shirt)
Hit Points 13 (3d8)
Speed 30 ft.
STR DEX CON INT WIS CHA
10 (+0) 14 (+2) 10 (+0) 11 (+0) 11 (+0) 12 (+1)
Challenge 1/4 (50 XP)
Innate Spellcasting. The scout's spellcasting ability is Charisma (spell save DC 11). It can innately cast the following spells, requiring no material components:
At will: dancing lights
1/day each: darkness, faerie fire
Actions
Shortsword. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) piercing damage.`;

const PRIEST_2024 = `Ash Priest
Medium Humanoid, Neutral
AC 13 HP 38 (7d8 + 7) Initiative +1 (11)
Speed 30 ft.
Str 10 +0 +0 Dex 12 +1 +1 Con 12 +1 +1
Int 10 +0 +0 Wis 16 +3 +3 Cha 13 +1 +1
Senses Passive Perception 13
Languages Common
CR 2 (XP 450; PB +2)
Actions
Mace. Melee Attack Roll: +3, reach 5 ft. Hit: 4 (1d6 + 1) Bludgeoning damage.
Spellcasting. The priest casts one of the following spells, using Wisdom as the spellcasting ability (spell save DC 13, +5 to hit with spell attacks):
At Will: Light, Thaumaturgy, Sacred Flame
2/Day Each: Cure Wounds, Hold Person, Spirit Guardians
1/Day: Revivify`;

test('import: 2014 Spellcasting with slots; unknown spells stay as a note', () => {
  const t = parseCreature(MAGE_2014);
  assert.ok(typeof t !== 'string', String(t));
  const sh = t.sheet;
  assert.deepEqual(sh.spellcasting, { ability: 'int', dc: 14, atk: 6, level: 9 }); // CR 6: 8 + 3 + 3 = 14, follows the auto numbers
  assert.deepEqual(sh.slots, [4, 3, 3, 3, 1, 0, 1]);
  for (const k of ['fire bolt', 'light', 'magic missile', 'shield', 'misty step', 'suggestion', 'counterspell', 'fireball', 'fly', 'greater invisibility', 'ice storm', 'cone of cold', 'finger of death']) assert.ok(sh.spells.includes(k), k);
  const note = sh.features.find(f => f.startsWith('Spellcasting.'));
  assert.match(note || '', /crown of stars, power word pain/); // Xanathar's, not in the data
});

test('import: 2014 Innate Spellcasting into per-day groups; the DC follows the CR when it matches', () => {
  const t = parseCreature(DROW_2014);
  assert.ok(typeof t !== 'string', String(t));
  assert.deepEqual(t.sheet.spellcasting, { ability: 'cha', dc: 11, atk: 3, innate: [{ per: 0, spells: ['dancing lights'] }, { per: 1, spells: ['darkness', 'faerie fire'] }] });
  assert.equal(t.sheet.features.some(f => /spellcasting/i.test(f)), false);
});

test('import: 2024 Spellcasting action (At Will / N/Day Each)', () => {
  const t = parseCreature(PRIEST_2024);
  assert.ok(typeof t !== 'string', String(t));
  assert.deepEqual(t.sheet.spellcasting?.innate, [
    { per: 0, spells: ['light', 'thaumaturgy', 'sacred flame'] },
    { per: 2, spells: ['cure wounds', 'hold person', 'spirit guardians'] },
    { per: 1, spells: ['revivify'] },
  ]);
  assert.equal(t.sheet.spellcasting?.ability, 'wis');
  assert.equal(t.sheet.attacks[0]?.name, 'Mace');
});

test('import: an Innate trait before a Spellcasting trait: both read, the slot caster\'s numbers win', () => {
  const block = MAGE_2014.replace('Spellcasting. The sorcerer is', 'Innate Spellcasting. The sorcerer\'s spellcasting ability is Charisma (spell save DC 11). It can innately cast:\n1/day each: misty step, hold person\nSpellcasting. The sorcerer is');
  const t = parseCreature(block);
  assert.ok(typeof t !== 'string', String(t));
  assert.deepEqual(t.sheet.spellcasting, { ability: 'int', dc: 14, atk: 6, level: 9, innate: [{ per: 1, spells: ['misty step', 'hold person'] }] });
  assert.ok(t.sheet.spells.includes('fireball'));
});

test('import: spell names match loosely', () => {
  assert.equal(matchSpell('Acid Arrow'), "melf's acid arrow");
  assert.equal(matchSpell('Hideous Laughter*'), "tasha's hideous laughter");
  assert.equal(matchSpell('blindness/deafness'), 'blindness/deafness');
  assert.equal(matchSpell('Detect Evil and Good'), 'detect evil and good');
  assert.equal(matchSpell('mage armor (self only)'), 'mage armor');
  assert.equal(matchSpell('Black Tentacles'), "evard's black tentacles");
  assert.equal(matchSpell('Finger of Death'), 'finger of death');
  assert.equal(matchSpell('crown of stars'), undefined);
});
