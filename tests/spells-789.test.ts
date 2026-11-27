// Spells of levels 7-9 (shared/spells/level7-9.ts): data, every one cast once, 9th-level slots on the bar, and
// the mechanics they added (Power Word Stun / Kill's HP limit, Mass Heal's shared pool, Resurrection's full HP,
// Holy Aura, Foresight, Mind Blank).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable, turnChar } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { classSpells, SPELLS, spellDice, statsOf } from '../shared/spells.ts';
import { NOTE_SPELLS } from '../shared/spells/notes.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import { makeState } from './fixture.ts';
import { fight } from './classes/helper.ts';
import { phbOf } from './spell-audit/books.ts';

const DM = { role: 'dm' } as const;
const HIGH = [...phbOf(7), ...phbOf(8), ...phbOf(9)];

/** Zib (a 17th-level wizard, INT 16: DC 17, every slot) at 2,1, Wen at 1,1, on an 80x30 map; kobolds with
 *  200 HP. Dice from `q` (the middle of the die when empty). No fight running. */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 80, rows: 30 });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 17', level: 17, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 60, max: 60, temp: 0 }, ...zib });
  s.characters.wen.sheet.hp = { cur: 60, max: 60, temp: 0 };
  s.library.kob.sheet.hp = { cur: 200, max: 200, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const log = () => table.state.log.map(e => e.text).join('\n');
  return { table, q, place, ch, cast, log };
}

test('levels 7-9: every PHB spell is there with its level, classes, texts in en and de, sane mechanics', () => {
  assert.deepEqual([phbOf(7).length, phbOf(8).length, phbOf(9).length], [20, 18, 16]);
  const casters = new Set(['bard', 'cleric', 'druid', 'sorcerer', 'warlock', 'wizard']); // no paladin or ranger spells this high
  for (const k of HIGH) {
    const sp = SPELLS[k];
    assert.ok(sp.lvl >= 7 && sp.lvl <= 9, k);
    assert.ok(sp.classes.length && sp.classes.every(c => casters.has(c)), `${k}: classes ${sp.classes}`);
    assert.ok(en[`sp.${k}`] && en[`sp.${k}.text`] && de[`sp.${k}`] && de[`sp.${k}.text`], `${k}: texts`);
    if (sp.kind === 'area') assert.ok(sp.shape && sp.size && sp.origin, `${k}: area`);
    if (sp.dmg || sp.tick) assert.ok(sp.type || sp.kind === 'heal', `${k}: damage type`);
    for (const c of [...(sp.cond ? sp.cond.split(',') : []), ...(sp.cures || [])]) assert.ok(en[`cond.${c}`] && de[`cond.${c}`], `${k}: condition ${c}`);
    for (const p of sp.picks || []) assert.ok(en[`pick.${p}`] && de[`pick.${p}`], `${k}: pick ${p}`);
    // a narrated spell says so: the DM rules on it
    if (sp.kind === 'util' && sp.control !== 'summon') {
      assert.match(en[`sp.${k}.text`], /The DM rules on/, `${k}: en text`);
      assert.match(de[`sp.${k}.text`], /SL/, `${k}: de text`);
    }
  }
  for (const k of ['wish', 'project image', 'glibness', 'shapechange', 'symbol']) assert.ok(NOTE_SPELLS[k], `${k} asks a note`);
  assert.ok(classSpells('wizard').includes('wish') && classSpells('cleric').includes('mass heal') && classSpells('druid').includes('storm of vengeance'));
  assert.ok(classSpells('bard').includes('power word heal') && !classSpells('wizard').includes('power word heal'));
  assert.ok(!classSpells('cleric', 6).includes('mass heal'), 'capped by the highest slot level');
  assert.equal(spellDice(SPELLS.fireball, 9, 17), '14d6'); // an old spell upcast to 9th
  assert.equal(spellDice(SPELLS['delayed blast fireball'], 9, 17), '14d6');
});

test('levels 7-9: every spell casts without crashing (refusals allowed, never an internal error)', () => {
  for (const k of HIGH) {
    const { place, cast, table } = setup({ spells: [k] });
    const kob = place(5, 1);
    place(5, 2);
    const sp = SPELLS[k];
    const ally = sp.kind === 'heal' || sp.kind === 'buff';
    const args: Record<string, unknown> = sp.kind === 'area' || sp.kind === 'move' ? { at: [5, 1], dir: 'right' } : { targets: [ally ? 'tw' : kob.token] };
    const r = cast(k, args);
    assert.doesNotMatch(String(r.error || ''), /Internal error/, `${k}: ${r.error}`);
    const refusalsOk = new Set(['resurrection', 'true resurrection']); // need a dead creature
    if (!refusalsOk.has(k)) assert.equal(r.error, undefined, `${k}: ${r.error}`);
    if (sp.again && sp.kind !== 'area') {
      const used = { ...table.state.characters.zib.resources };
      const again = cast(k, args);
      assert.equal(again.error, undefined, `${k} again: ${again.error}`);
      assert.deepEqual(table.state.characters.zib.resources, used, `${k} again: no slot`);
    }
  }
});

test('a 17th-level wizard has 9th-level slots and 9th-level spells on the bar', () => {
  const { table, use, foe, ch } = fight('wizard', 17, { spells: ['Meteor Swarm', 'Finger of Death', 'Fireball'] });
  assert.equal(statsOf(ch('hero')).slotsMax.length, 9);
  const hb = hotbarOf(table.state, 'hero');
  assert.deepEqual(hb.slots.map(s => s.level), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const ms = hb.entries.find(e => e.id === 'spell:meteor swarm');
  assert.ok(ms, 'meteor swarm on the bar');
  assert.equal(ms.slot, 9);
  assert.ok(hb.entries.find(e => e.id === 'spell:fireball')?.upcast?.includes(9), 'fireball can go up to 9th');
  const r = use('spell:finger of death', [foe.token]);
  assert.equal(r.error, undefined);
  assert.equal(ch('hero').resources?.slot7, 1);
});

test('Finger of Death: 7d8+30 necrotic, half on a CON save', () => {
  const { place, ch, cast, q } = setup({ spells: ['Finger of Death'] });
  const a = place(10, 1), b = place(10, 3);
  cast('finger of death', { targets: [a.token] }); // 7d8 (4 each) + 30 = 58, the save fails
  assert.equal(ch(a.char).sheet.hp.cur, 142);
  q.push(...Array(7).fill(4), 20); // 58, the save succeeds: 29
  cast('finger of death', { targets: [b.token] });
  assert.equal(ch(b.char).sheet.hp.cur, 171);
});

test('Meteor Swarm: 20d6 fire and 20d6 bludgeoning in a 40 ft sphere; the bludgeoning part is resisted apart', () => {
  const { place, ch, cast, table } = setup({ spells: ['Meteor Swarm'] });
  const a = place(20, 5), b = place(22, 7);
  table.state.characters[b.char].sheet.resist = ['fire'];
  cast('meteor swarm', { at: [20, 5] }); // 60 fire + 60 bludgeoning, both fail
  assert.equal(ch(a.char).sheet.hp.cur, 80);
  assert.equal(ch(b.char).sheet.hp.cur, 110, 'fire halved, bludgeoning not');
  assert.equal(ch('zib').sheet.hp.cur, 60, 'the caster far away is untouched');
});

test('Sunburst blinds on a failed CON save (a save at each turn end ends it); Fire Storm burns', () => {
  const { place, ch, cast, q } = setup({ spells: ['Sunburst', 'Fire Storm'] });
  const a = place(20, 5), b = place(21, 5);
  q.push(...Array(12).fill(1), 1, 20); // 12d6 = 12: A fails (12, blinded), B saves (6)
  cast('sunburst', { at: [20, 5] });
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur], [188, 194]);
  assert.ok(ch(a.char).conditions.includes('blinded') && !ch(b.char).conditions.includes('blinded'));
  const e = ch('zib').effects?.find(x => x.spell === 'sunburst');
  assert.equal(e?.save?.ab, 'con');
  cast('fire storm', { at: [20, 5] }); // 7d10 (5 each) = 35, both fail
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur], [153, 159]);
});

test('Mass Heal shares 700 HP out in the order picked; Power Word Heal restores everything and ends a stun', () => {
  const { ch, cast } = setup({ spells: ['Mass Heal', 'Power Word Heal'] }, s => {
    s.characters.wen.sheet.hp = { cur: 1, max: 300, temp: 0 };
    s.characters.zib.sheet.hp = { cur: 1, max: 600, temp: 0 };
    s.characters.wen.conditions.push('blinded');
  });
  cast('mass heal', { targets: ['tw', 'tz'] });
  assert.equal(ch('wen').sheet.hp.cur, 300);
  assert.equal(ch('zib').sheet.hp.cur, 402, 'the rest of the 700');
  assert.ok(!ch('wen').conditions.includes('blinded'));
  ch('wen').sheet.hp.cur = 5;
  ch('wen').conditions.push('stunned');
  ch('zib').resources = {}; // one 9th-level slot a day
  cast('power word heal', { targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 300);
  assert.ok(!ch('wen').conditions.includes('stunned'));
});

test('Power Word Stun: no save at 150 HP or fewer, a CON save at its turn end; more HP: unaffected', () => {
  const { place, ch, cast, table, q, log } = setup({ spells: ['Power Word Stun'] });
  const a = place(10, 1), b = place(10, 3);
  table.act(DM, { type: 'setHp', char: a.char, hp: 150 });
  cast('power word stun', { targets: [b.token] }); // 200 HP: nothing
  assert.ok(!ch(b.char).conditions.includes('stunned'));
  assert.match(log(), /no effect|unaffected/i);
  ch('zib').resources = {}; // one 8th-level slot a day
  cast('power word stun', { targets: [a.token] });
  assert.ok(ch(a.char).conditions.includes('stunned'));
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', a.token] });
  for (let i = 0; i < 3 && turnChar(table.state)?.id !== a.char; i++) table.act(DM, { type: 'nextTurn' });
  assert.equal(turnChar(table.state)?.id, a.char);
  assert.ok(ch(a.char).conditions.includes('stunned'), 'still stunned on its turn');
  q.length = 0;
  q.push(20); // A's turn ends: the CON save succeeds
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(a.char).conditions.includes('stunned'));
});

test('Power Word Kill: a creature (a PC too) at 100 HP or fewer dies; above that nothing happens; Death Ward holds', () => {
  const { place, ch, cast, table } = setup({ spells: ['Power Word Kill', 'Death Ward'] });
  const a = place(10, 1), b = place(10, 3);
  table.act(DM, { type: 'setHp', char: a.char, hp: 100 });
  table.act(DM, { type: 'setHp', char: b.char, hp: 101 });
  cast('power word kill', { targets: [a.token] });
  assert.ok(ch(a.char).conditions.includes('dead'));
  ch('zib').resources = {}; // one 9th-level slot a day
  cast('power word kill', { targets: [b.token] });
  assert.ok(!ch(b.char).conditions.includes('dead'));
  assert.equal(ch(b.char).sheet.hp.cur, 101);
  ch('zib').resources = {};
  cast('power word kill', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('dead'), 'a PC dies too, no death saves');
  cast('death ward', { targets: ['tz'] });
  ch('zib').sheet.hp.cur = 50;
  ch('zib').resources = {}; // fresh slots
  cast('power word kill', { targets: ['tz'] });
  assert.ok(!ch('zib').conditions.includes('dead'));
  assert.equal(ch('zib').sheet.hp.cur, 1);
});

test('Resurrection: all hit points and -4; True Resurrection works on dust', () => {
  const { ch, cast } = setup({ spells: ['Resurrection', 'True Resurrection'] }, s => {
    s.characters.wen.sheet.hp = { cur: 0, max: 60, temp: 0 };
    s.characters.wen.conditions.push('dead');
  });
  cast('resurrection', { targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 60);
  assert.ok(ch('wen').conditions.includes('raised') && !ch('wen').conditions.includes('dead'));
  Object.assign(ch('wen'), { conditions: ['dead'], resources: { dust: 1 } });
  ch('wen').sheet.hp.cur = 0;
  assert.match(String(cast('resurrection', { targets: ['tw'] }).error), /dust/);
  const r = cast('true resurrection', { targets: ['tw'] });
  assert.equal(r.error, undefined);
  assert.equal(ch('wen').sheet.hp.cur, 60);
  assert.ok(!ch('wen').conditions.includes('raised'));
});

test('Foresight: attacks against the creature have disadvantage; Holy Aura covers allies; Mind Blank stops charm', () => {
  const { place, ch, cast, q, table } = setup({ spells: ['Foresight', 'Holy Aura', 'Mind Blank', 'Dominate Monster'] });
  const k = place(1, 2);
  cast('foresight', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('foresight'));
  q.push(20, 1, 4); // with disadvantage the 1 counts: a miss
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 60);
  cast('holy aura');
  assert.ok(ch('wen').conditions.includes('holy aura') && ch('zib').conditions.includes('holy aura'));
  assert.ok(!ch(k.char).conditions.includes('holy aura'), 'not the foe');
  q.push(20, 1, 4);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 60);
  cast('mind blank', { targets: ['tw'] });
  table.act(DM, { type: 'setSide', char: 'wen', side: 'enemy' });
  q.push(1);
  cast('dominate monster', { targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('charmed'));
});

test('Wish: logged with its description and the note goes to the DM queue', () => {
  const { table, use, ch } = fight('wizard', 17, { spells: ['Wish'] });
  assert.equal(use('spell:wish').errorKey, 'err.castNote');
  const r = use('spell:wish', [], { note: 'The bridge is whole again' });
  assert.equal(r.error, undefined);
  assert.equal(ch('hero').resources?.slot9, 1);
  const q = table.state.queue.find(x => x.kind === 'cast');
  assert.ok(q && /Wish: The bridge is whole again/.test(q.text));
  assert.ok(table.state.log.some(e => e.key === 'log.spNarrate' || e.key === 'log.castNote'));
});

test('Fireball from a 9th-level slot: 14d6', () => {
  const { place, ch, cast } = setup({ spells: ['Fireball'] });
  const a = place(20, 5);
  cast('fireball', { at: [20, 5], slot: 9 }); // 14 x 3 = 42, the save fails
  assert.equal(ch(a.char).sheet.hp.cur, 158);
  assert.equal(ch('zib').resources?.slot9, 1);
});
