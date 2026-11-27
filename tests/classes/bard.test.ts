// Bard levels 1-3 (PHB): Bardic Inspiration, Jack of All Trades, Song of Rest, Expertise, spellcasting,
// College of Lore (Bonus Proficiencies, Cutting Words) and College of Valor (Bonus Proficiencies, Combat Inspiration).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspirationDie, songDie } from '../../shared/classes/bard.ts';
import { CLASSES, FEATURES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, fight } from './helper.ts';

type Roll = { type: 'roll'; who: string; label: string; expr: string };
const rolls = (events: { type: string }[], label: string) => (events.filter(e => e.type === 'roll') as Roll[]).filter(e => e.label.startsWith(label));
const club = (s: GameState) => (s.characters.zib.sheet.attacks = [{ name: 'Club', bonus: 2, damage: '1d4 bludgeoning' }]);
const noInit = (s: GameState) => (s.characters.hero.sheet.initBonus = 0);
/** Dim light: Hide works without cover (PHB: not while a foe sees you clearly). */
const dim = (s: GameState) => void (s.scenes.s1.light = 'dim');

test('bard: class data (dice by level, uses, choices, spellcasting from the class tables)', () => {
  const def = CLASSES.bard;
  assert.deepEqual([1, 4, 5, 10, 15].map(inspirationDie), [6, 6, 8, 10, 12]);
  assert.deepEqual([1, 2, 8, 9, 13, 17].map(songDie), [0, 6, 6, 8, 10, 12]);
  assert.deepEqual([def.spellcasting!.cantrips(1), def.spellcasting!.known!(1), def.spellcasting!.known!(3)], [2, 4, 6]);
  const { hero, table } = fight('bard', 3, { subclass: 'lore' });
  const st = statsOf(hero());
  assert.deepEqual([st.castAb, st.spellDc, st.spellAtk, st.slotsMax], ['cha', 13, 5, [4, 2]]);
  const bar = hotbarOf(table.state, 'hero').entries;
  const bi = bar.find(e => e.id === 'feat:bardic-inspiration')!;
  assert.deepEqual([bi.cost, bi.rangeFt, bi.uses], ['bonus', 60, { left: 3, max: 3 }]); // CHA 16: three uses
  const cw = bar.find(e => e.id === 'feat:cutting-words')!;
  assert.deepEqual([cw.cost, cw.rangeFt], ['reaction', 60]);
  for (const id of ['jack-of-all-trades', 'song-of-rest', 'expertise-bard', 'lore-proficiencies']) assert.ok(!bar.some(e => e.id === `feat:${id}`), id);
  const f = (id: string) => FEATURES.find(x => x.id === id)!;
  assert.deepEqual([f('expertise-bard').choices!.count, f('lore-proficiencies').choices!.count], [2, 3]);
  assert.deepEqual(def.subclasses.find(x => x.id === 'valor')!.profs, { armor: ['medium', 'shields'], weapons: ['martial'] });
  for (const x of FEATURES.filter(x => x.cls === 'bard')) {
    assert.ok(def.en[`hb.${x.id}`] && def.de[`hb.${x.id}`] && def.en[`hb.${x.id}.text`] && def.de[`hb.${x.id}.text`], x.id);
    assert.ok(x.text, x.id);
  }
});

test('bard: Bardic Inspiration goes to someone else, one die at a time, uses counted', () => {
  const { use, hero, ch, table } = fight('bard', 1);
  assert.equal(use('feat:bardic-inspiration', ['th']).errorKey, 'err.inspireSelf');
  assert.deepEqual(use('feat:bardic-inspiration', ['tz']).data, { inspired: 'Zib', die: 'd6' });
  assert.ok(ch('zib').conditions.includes('inspired'));
  assert.equal(ch('zib').resources?._inspire, 6);
  assert.equal(hero().resources?.['bardic-inspiration'], 1);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  assert.equal(use('feat:bardic-inspiration', ['tz']).errorKey, 'err.alreadyInspired');
});

test('bard: an inspired attack that misses gets the die when it can turn into a hit', () => {
  const { use, q, ch, foe, table } = fight('bard', 1, { mut: club });
  use('feat:bardic-inspiration', ['tz']);
  q.push(3); // 3 + 2 = 5: even a 6 can't reach AC 12, the die stays
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [foe.token] });
  assert.equal(ch('zib').resources?._inspire, 6);
  table.act(DM, { type: 'restoreEconomy', char: 'zib', what: 'all' });
  q.push(8, 4, 2); // 8 + 2 = 10, +4 inspiration = 14 hits; 2 on the club
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [foe.token] });
  assert.deepEqual(r.data, { target: 'Kobold', hit: true, crit: false, damage: 2 });
  assert.ok(!ch('zib').conditions.includes('inspired'));
  assert.ok(table.state.log.some(e => /Bardic Inspiration: \+4/.test(e.text)));
});

test('bard: inspiration goes onto the next check or save', () => {
  const { use, events, ch, table } = fight('bard', 1, { mut: dim });
  use('feat:bardic-inspiration', ['tz']);
  table.act(DM, { type: 'use', char: 'zib', action: 'act:hide' });
  assert.match(rolls(events, 'Stealth').at(-1)!.expr, /1d6/);
  assert.ok(!ch('zib').conditions.includes('inspired'));
});

test('bard: Jack of All Trades adds half proficiency to unproficient checks and initiative (level 2)', () => {
  const one = fight('bard', 1, { mut: noInit });
  assert.equal(rolls(one.events, 'Initiative')[0].expr, '1d20+0');
  const { use, events } = fight('bard', 2, { mut: s => (noInit(s), dim(s)) });
  assert.equal(rolls(events, 'Initiative')[0].expr, '1d20+0+1');
  use('act:hide');
  assert.equal(rolls(events, 'Stealth').at(-1)!.expr, '1d20+0+1');
  // a skill already on the sheet with proficiency gets nothing more; a total that already has JoAT neither
  const p = fight('bard', 2, { mut: s => ((s.characters.hero.sheet.skills.stealth = 2), (s.characters.hero.sheet.initBonus = 1), dim(s)) });
  assert.equal(rolls(p.events, 'Initiative')[0].expr, '1d20+1');
  p.use('act:hide');
  assert.equal(rolls(p.events, 'Stealth').at(-1)!.expr, '1d20+2');
});

test('bard: Expertise doubles proficiency on the picked proficient skills (level 3)', () => {
  const profs = (s: GameState) => {
    s.characters.hero.sheet.skills.stealth = 2;
    s.characters.hero.sheet.profs = { skills: ['stealth'], armor: [], weapons: [], tools: [] };
    dim(s);
  };
  const { use, events } = fight('bard', 3, { subclass: 'valor', choices: { 'expertise-bard': ['stealth', 'perception'] }, mut: profs });
  use('act:hide');
  assert.equal(rolls(events, 'Stealth').at(-1)!.expr, '1d20+2+2');
  // the sheet total already has it: not twice
  const done = fight('bard', 3, { subclass: 'valor', choices: { 'expertise-bard': ['stealth'] }, mut: s => (profs(s), (s.characters.hero.sheet.skills.stealth = 4)) });
  done.use('act:hide');
  assert.equal(rolls(done.events, 'Stealth').at(-1)!.expr, '1d20+4');
});

test('bard: College of Lore Bonus Proficiencies count as proficient skills', () => {
  const { use, events } = fight('bard', 3, { subclass: 'lore', choices: { 'lore-proficiencies': ['stealth', 'arcana', 'history'] }, mut: dim });
  use('act:hide');
  assert.equal(rolls(events, 'Stealth').at(-1)!.expr, '1d20+0+2');
});

test('bard: Cutting Words readied from the bar comes off the next attack roll', () => {
  const online = (s: GameState) => (s.players.p1.online = true);
  const { use, q, hero, ch, foe, table } = fight('bard', 3, { subclass: 'lore', mut: online });
  table.act(DM, { type: 'nextTurn' });
  assert.deepEqual(use('feat:cutting-words', [foe.token]).data, { cut: 'Kobold', die: 'd6' });
  assert.equal(hero().resources?.['bardic-inspiration'], 1);
  assert.equal(table.state.combat!.economy.hero.reaction, false);
  q.push(10, 3); // 10 + 4 = 14 hits AC 13, -3 = 11 misses
  const r = table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['th'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(ch(foe.char).resources?._cut, undefined);
  // with no inspiration left it's refused
  hero().resources!['bardic-inspiration'] = 3;
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'reaction' });
  assert.equal(use('feat:cutting-words', [foe.token]).errorKey, 'err.noInspiration');
});

test('bard: an AI-played Lore bard uses Cutting Words by itself when it turns a hit on an ally into a miss', () => {
  const { q, hero, foe, table } = fight('bard', 3, { subclass: 'lore' });
  q.push(19); // 19 + 4 = 23: a d6 can't save Zib, nothing spent
  table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal(hero().resources?.['bardic-inspiration'], undefined);
  table.act(DM, { type: 'restoreEconomy', char: foe.char, what: 'all' });
  q.push(10, 4); // 14 hits AC 13; Cutting Words 4 -> 10 misses
  const r = table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(hero().resources?.['bardic-inspiration'], 1);
  assert.equal(table.state.combat!.economy.hero.reaction, false);
  assert.ok(table.state.log.some(e => /Cutting Words on Kobold: -4/.test(e.text)));
});

test('bard: Combat Inspiration (Valor) adds the die to weapon damage or, as a reaction, to AC', () => {
  const { use, q, ch, foe, table } = fight('bard', 3, { subclass: 'valor', mut: club });
  use('feat:bardic-inspiration', ['tz']);
  assert.equal(ch('zib').resources?._inspireValor, 1);
  q.push(15, 2, 3); // hits; club 2 + Combat Inspiration 3
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [foe.token] });
  assert.equal((r.data as { damage: number }).damage, 5);
  assert.ok(!ch('zib').conditions.includes('inspired'));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  use('feat:bardic-inspiration', ['tz']);
  q.push(10, 3); // kobold 14 vs AC 13: Zib's die 3 makes it AC 16, a miss
  const a = table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal((a.data as { hit: boolean }).hit, false);
  assert.equal(table.state.combat!.economy.zib.reaction, false);
  assert.ok(!ch('zib').conditions.includes('inspired'));
  // a Lore bard's die doesn't do that
  const l = fight('bard', 3, { subclass: 'lore', mut: club });
  l.use('feat:bardic-inspiration', ['tz']);
  l.q.push(15, 2);
  assert.equal((l.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [l.foe.token] }).data as { damage: number }).damage, 2);
});

test('bard: Song of Rest adds its die to hit dice spent on a short rest (level 2), Font of Inspiration needs level 5', () => {
  // Zib: an unplayed level 1 fighter (d10, CON +1) at 3/30: spends hit dice by himself
  const hurt = (s: GameState) => Object.assign(s.characters.zib.sheet, { classId: 'fighter', level: 1, hp: { cur: 3, max: 30, temp: 0 } });
  const { q, ch, hero, table } = fight('bard', 2, { noFight: true, mut: hurt });
  hero().resources = { 'bardic-inspiration': 2 };
  q.push(4, 4); // hit die 4 (+1 CON), song d6 4
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(ch('zib').sheet.hp.cur, 3 + 5 + 4);
  assert.ok(table.state.log.some(e => e.key === 'log.hd.song'));
  assert.equal(hero().resources?.['bardic-inspiration'], 2); // long rest only before level 5
  const one = fight('bard', 1, { noFight: true, mut: hurt });
  one.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(one.ch('zib').sheet.hp.cur, 3 + 5 + 1, 'no song at level 1: only the hit die (the middle, 5)');
  const five = fight('bard', 5, { noFight: true });
  five.hero().resources = { 'bardic-inspiration': 2 };
  five.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(five.hero().resources?.['bardic-inspiration'], undefined);
});
