// Spells of levels 4-6 (shared/spells/level4-6.ts): data, every one cast once, and the mechanics they added
// to server/rules/spells.ts (Phantasmal Killer's ticks, Harm, Heal, Death Ward, Otto's Dance, Eyebite).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { classSpells, SPELLS, spellDice } from '../shared/spells.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import { makeState } from './fixture.ts';
import { phbOf } from './spell-audit/books.ts';

const DM = { role: 'dm' } as const;
const HIGH = [...phbOf(4), ...phbOf(5), ...phbOf(6)]; // the PHB ones (Xanathar's / Tasha's: tests/spell-audit/xge-tce.test.ts)

/** Zib (a 17th-level caster with every slot) at 2,1, Wen at 1,1; kobolds with 40 HP. Dice from `q`. */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 17', level: 17, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 }, ...zib });
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const log = () => table.state.log.map(e => e.text).join('\n');
  return { table, q, place, ch, cast, log };
}

test('levels 4-6: every PHB spell is there with classes, texts in en and de, sane mechanics', () => {
  assert.equal(HIGH.length, 35 + 42 + 32);
  for (const k of HIGH) {
    const sp = SPELLS[k];
    assert.ok(sp.classes.length, `${k}: classes`);
    assert.ok(en[`sp.${k}`] && en[`sp.${k}.text`] && de[`sp.${k}`] && de[`sp.${k}.text`], `${k}: texts`);
    assert.equal(k, k.toLowerCase(), `${k}: key style`);
    if (sp.kind === 'area') assert.ok(sp.shape && sp.size && sp.origin, `${k}: area`);
    if (sp.dmg || sp.tick) assert.ok(sp.type || sp.kind === 'heal', `${k}: damage type`);
    for (const c of [...(sp.cond ? sp.cond.split(',') : []), ...(sp.cures || [])]) assert.ok(en[`cond.${c}`] && de[`cond.${c}`], `${k}: condition ${c}`);
    if (sp.time === 'action' || sp.time === 'bonus') assert.ok(sp.rounds >= 0);
  }
  // class lists: a few spot checks of the PHB lists
  assert.ok(classSpells('cleric', 6).includes('heal') && classSpells('cleric', 6).includes('harm') && !classSpells('cleric').includes('disintegrate'));
  assert.ok(classSpells('paladin').includes('banishing smite') && !classSpells('paladin').some(k => SPELLS[k].lvl === 6));
  assert.ok(classSpells('warlock').includes('eyebite') && classSpells('ranger').includes('swift quiver'));
  assert.ok(classSpells('wizard').includes("otiluke's resilient sphere") && classSpells('druid').includes('sunbeam'));
  assert.equal(spellDice(SPELLS.heal, 8, 17), '70+20'); // +10 per slot level above 6th
  assert.equal(spellDice(SPELLS.disintegrate, 7, 17), '13d6+40');
});

test('levels 4-6: every spell casts without crashing (refusals allowed, never an internal error)', () => {
  for (const k of HIGH) {
    const { place, cast, table } = setup({ spells: [k] });
    const kob = place(5, 1);
    place(5, 2);
    const sp = SPELLS[k];
    const ally = sp.kind === 'heal' || sp.kind === 'buff';
    const args = sp.kind === 'area' || sp.kind === 'move' ? { at: [5, 1], dir: 'right' } : { targets: [ally ? 'tw' : kob.token] };
    if (sp.kind === 'move') args.at = [2, 4];
    const r = cast(k, args);
    assert.doesNotMatch(String(r.error || ''), /Internal error/, `${k}: ${r.error}`);
    const refusalsOk = new Set(['raise dead', 'dominate beast']); // needs a dead creature; a beast
    if (!refusalsOk.has(k)) assert.equal(r.error, undefined, `${k}: ${r.error}`);
    // a repeatable spell repeats for its cost without a slot
    if (sp.again && sp.kind !== 'area') {
      const used = { ...table.state.characters.zib.resources };
      const again = cast(k, args);
      assert.equal(again.error, undefined, `${k} again: ${again.error}`);
      assert.deepEqual(table.state.characters.zib.resources, used, `${k} again: no slot`);
    }
  }
});

test('Phantasmal Killer: frightened on a failed save, 4d10 psychic each failed save at its turn end, ends on a success', () => {
  const { place, ch, cast, q, table, log } = setup({ spells: ['Phantasmal Killer'] });
  const k = place(5, 1);
  q.push(5, 15, 1); // initiative: Wen, Zib, the kobold
  table.act(DM, { type: 'startCombat' });
  q.push(2); // fails the WIS save
  cast('phantasmal killer', { targets: [k.token], slot: 5 });
  assert.ok(ch(k.char).conditions.includes('frightened'));
  assert.equal(ch(k.char).sheet.hp.cur, 40, 'no damage on the cast');
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // the kobold
  q.push(3, 2, 2, 2, 2, 2); // fails again: 5d10 (upcast to 5th) = 10
  table.act(DM, { type: 'nextTurn' });
  assert.equal(ch(k.char).sheet.hp.cur, 30);
  assert.match(log(), /Phantasmal Killer/);
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  q.push(19); // saves: the fear ends, no damage
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(k.char).conditions.includes('frightened'));
  assert.equal(ch(k.char).sheet.hp.cur, 30);
  assert.equal(ch('zib').effects?.length, 0);
});

test('Harm leaves at least 1 HP; Disintegrate has no half damage on a save', () => {
  const { place, ch, cast, q } = setup({ spells: ['Harm', 'Disintegrate'] });
  const k = place(5, 1);
  q.push(...Array(14).fill(6), 1); // 14d6 = 84, the save fails
  cast('harm', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 1);
  const k2 = place(5, 3);
  q.push(...Array(13).fill(1), 20); // the 6th-level slot is gone: 13d6+40 = 53 at 7th, the save succeeds: nothing
  cast('disintegrate', { targets: [k2.token] });
  assert.equal(ch(k2.char).sheet.hp.cur, 40);
});

test('Heal: 70 HP (+10 a level above 6th) and ends blindness; Mass Cure Wounds heals up to six', () => {
  const { ch, cast, table } = setup({ spells: ['Heal', 'Mass Cure Wounds'] }, s => {
    s.characters.wen.sheet.hp = { cur: 1, max: 200, temp: 0 };
    s.characters.wen.conditions.push('blinded');
  });
  cast('heal', { targets: ['tw'], slot: 7 });
  assert.equal(ch('wen').sheet.hp.cur, 81);
  assert.ok(!ch('wen').conditions.includes('blinded'));
  table.act(DM, { type: 'setHp', char: 'zib', hp: 10 });
  cast('mass cure wounds', { targets: ['tw', 'tz'] }); // 3d8 (4 each by default) + INT 3 = 15
  assert.deepEqual([ch('wen').sheet.hp.cur, ch('zib').sheet.hp.cur], [96, 25]);
});

test('Death Ward: the first drop to 0 HP stops at 1 and the ward ends', () => {
  const { place, ch, cast, q, table, log } = setup({ cls: 'Cleric 17', spells: ['Death Ward'] }, s => {
    s.characters.wen.sheet.hp = { cur: 5, max: 20, temp: 0 };
  });
  const k = place(1, 2);
  cast('death ward', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('death ward'));
  q.push(15, 4); // the kobold hits for 1d4+2 = 6
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 1);
  assert.ok(!ch('wen').conditions.includes('death ward') && !ch('wen').conditions.includes('down'));
  assert.equal(ch('zib').effects?.length, 0);
  assert.match(log(), /stays at 1 HP: Death Ward ends/);
  q.push(15, 4); // the next drop is real
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 0);
});

test("Otto's Irresistible Dance: no first save; the dancer's action goes on a WIS save", () => {
  const { place, ch, cast, q, table } = setup({ spells: ["Otto's Irresistible Dance"] });
  const k = place(4, 1);
  q.push(5, 15, 1);
  table.act(DM, { type: 'startCombat' });
  cast("otto's irresistible dance", { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('dancing'));
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  q.push(20);
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' });
  assert.ok(!ch(k.char).conditions.includes('dancing'));
});

test('Eyebite: the repeat (an action, no slot) puts another creature to sleep, and both wake when it ends', () => {
  const { place, ch, cast, q, table } = setup({ spells: ['Eyebite', 'Greater Invisibility'] });
  const a = place(5, 1), b = place(5, 3);
  q.push(1);
  cast('eyebite', { targets: [a.token] });
  q.push(1);
  cast('eyebite', { targets: [b.token] });
  assert.equal(ch('zib').resources?.slot6, 1);
  assert.ok(ch(a.char).conditions.includes('asleep') && ch(b.char).conditions.includes('asleep'));
  cast('greater invisibility', { targets: ['tz'] }); // a new concentration spell ends Eyebite
  assert.ok(!ch(a.char).conditions.includes('asleep') && !ch(b.char).conditions.includes('asleep'));
});

test('area spells of levels 4-6: Cone of Cold halves on a save, Sunbeam blinds, Evard\'s Tentacles restrain', () => {
  const { place, ch, cast, q } = setup({ spells: ['Cone of Cold', 'Sunbeam', "Evard's Black Tentacles"] });
  const k = place(4, 1), k2 = place(5, 1);
  q.push(...Array(8).fill(4), 1, 20); // 8d8 = 32: K fails (32), K2 saves (16)
  cast('cone of cold', { dir: 'right' });
  assert.deepEqual([ch(k.char).sheet.hp.cur, ch(k2.char).sheet.hp.cur], [8, 24]);
  q.push(...Array(6).fill(1), 1, 1); // 6d8 = 6, both fail
  cast('sunbeam', { dir: 'right' });
  assert.ok(ch(k.char).conditions.includes('blinded') && ch(k2.char).conditions.includes('blinded'));
  const k3 = place(7, 5);
  q.push(1, 1, 1, 1);
  cast("evard's black tentacles", { at: [7, 5] });
  assert.ok(ch(k3.char).conditions.includes('restrained'));
});
