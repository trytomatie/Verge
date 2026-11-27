// Wizard, PHB levels 4-12: spellbook and slots up to 6th level, and the schools' features of levels 6 and 10
// (Projected Ward, Improved Abjuration, Benign Transposition, Focused Conjuration, Expert Divination, The Third
// Eye, Instinctive Charm, Split Enchantment, Potent Cantrip, Empowered Evocation, Malleable Illusions, Illusory
// Self, Undead Thralls, Inured to Undeath, Transmuter's Stone, Shapechanger), and 1 -> 12 through levelUp.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES, alwaysPrepared } from '../../shared/classes/index.ts';
import { bookSize, spellbookOf } from '../../shared/classes/wizard.ts';
import { featuresOf, hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, speedOf, statsOf } from '../../shared/spells.ts';
import type { Character, GameState } from '../../shared/types.ts';
import { darkvisionOf } from '../../shared/vision.ts';
import { createTable } from '../../server/table.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const W = CLASSES.wizard;
const entry = (t: { state: GameState }, id: string, char = 'hero') => hotbarOf(t.state, char).entries.find(e => e.id === id);
const logs = (t: { state: GameState }) => t.state.log.map(e => english(e.text));
const online = (s: GameState) => void (s.players.p1.online = true);
const fresh = (t: { act: (...a: never[]) => unknown }) => (t as ReturnType<typeof fight>['table']).act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });

test('wizard 4-12 data: two book spells a level of a level with slots, 6th-level slots at 11, every school gets 6 and 10', () => {
  const all = [...W.features, ...W.subclasses.flatMap(s => s.features)];
  for (const L of [4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const f = all.find(x => x.id === `spellbook-${L}`)!;
    assert.equal(f.level, L);
    assert.equal(f.choices!.count, 2);
    assert.equal(Math.max(...f.choices!.options.map(k => SPELLS[k].lvl)), Math.min(6, Math.ceil(L / 2)), `${L}`);
  }
  assert.equal(bookSize(12), 28);
  assert.ok(all.find(x => x.id === 'spellbook-11')!.choices!.options.includes('disintegrate'));
  assert.deepEqual(W.spellcasting!.cantrips(4), 4);
  assert.deepEqual(W.spellcasting!.cantrips(10), 5);
  for (const s of W.subclasses) {
    const lv = s.features.map(f => f.level);
    assert.ok(lv.includes(6) && lv.includes(10), s.id);
  }
  const ids = new Set(all.map(f => f.id));
  assert.equal(ids.size, all.length, 'ids unique');
  for (const f of all) for (const dict of [W.en, W.de]) assert.ok(dict[`hb.${f.id}`] && (f.id.startsWith('spellbook') || dict[`hb.${f.id}.text`]), f.id);
  // Undead Thralls / Shapechanger: their spell always prepared
  assert.deepEqual(alwaysPrepared({ classId: 'wizard', subclass: 'necromancy', level: 6 } as never), ['animate dead']);
  assert.deepEqual(alwaysPrepared({ classId: 'wizard', subclass: 'transmutation', level: 10 } as never), ['polymorph']);
});

test('wizard: levels 1 -> 12 through the levelUp action, for every school', () => {
  for (const s of W.subclasses) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('wizard') });
    assert.ok(r.ok, english(r.error || ''));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 12) {
      const lv = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, { subclass: s.id }) });
      assert.ok(lv.ok, `${s.id} -> ${c().sheet.level + 1}: ${lv.error && english(lv.error)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, s.id);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2, 1]);
    const sb = spellbookOf(sh);
    assert.ok(sb.cantrips.length >= 5, `${s.id} cantrips`); // 5 + a racial one (high elf)
    assert.equal(sb.book.length, 28, `${s.id} book`);
    assert.ok(sb.book.some(k => SPELLS[k].lvl === 6), `${s.id}: a 6th-level spell`);
    assert.equal(sb.maxLevel, 6);
    const feats = featuresOf(c()).map(f => f.id);
    for (const f of s.features.filter(f => !f.when && f.level <= 12)) assert.ok(feats.includes(f.id), `${s.id}: ${f.id}`);
    assert.ok(hotbarOf(table.state, id).entries.length > 0);
  }
});

test('Abjuration: Projected Ward takes an ally\'s damage (by itself, or asked online and given back)', () => {
  const f = fight('wizard', 6, { subclass: 'abjuration', spells: ['mage armor'] });
  assert.ok(f.use('spell:mage armor').ok); // the ward: 12 + 3 = 15 HP
  const zib = f.ch('zib'), hp = zib.sheet.hp.cur;
  f.q.push(19, 4); // the kobold stabs Zib for 6
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal(f.ch('zib').sheet.hp.cur, hp, 'the ward took it');
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 9, max: 15 });
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
  assert.ok(logs(f.table).some(x => /projects the Arcane Ward onto Zib: it takes 6/.test(x)));

  const g = fight('wizard', 6, { subclass: 'abjuration', spells: ['mage armor'], mut: online });
  g.use('spell:mage armor');
  const hp2 = g.ch('zib').sheet.hp.cur;
  g.q.push(19, 4);
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal(g.ch('zib').sheet.hp.cur, hp2 - 6);
  assert.equal(g.hero().ask?.feature, 'projected-ward');
  assert.ok(g.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.equal(g.ch('zib').sheet.hp.cur, hp2, 'given back');
  assert.deepEqual(entry(g.table, 'feat:arcane-ward')!.uses, { left: 9, max: 15 });
  assert.equal(g.table.state.combat!.economy.hero.reaction, false);
});

test('Abjuration: Improved Abjuration adds proficiency to the Dispel Magic check', () => {
  const f = fight('wizard', 10, { subclass: 'abjuration', spells: ['dispel magic'] });
  f.ch('zib').effects = [{ id: 'e1', spell: 'bless', slot: 5, left: 10, targets: [f.foe.char], conds: ['blessed'] }];
  f.ch(f.foe.char).conditions.push('blessed');
  f.events.length = 0;
  assert.ok(f.use('spell:dispel magic', [f.foe.token]).ok);
  const roll = f.events.find(e => e.type === 'roll' && /Dispel/.test((e as { label: string }).label)) as { expr: string } | undefined;
  assert.equal(roll?.expr, '1d20+3+4');
});

test('Conjuration: Benign Transposition teleports or swaps, comes back with a conjuration spell; Focused Conjuration', () => {
  const f = fight('wizard', 10, { subclass: 'conjuration', spells: ['fog cloud', 'grease'] });
  assert.match(f.use('feat:benign-transposition', [], { at: [9, 1] }).error!, /30/);
  assert.ok(f.use('feat:benign-transposition', [], { at: [4, 1] }).ok);
  const me = () => f.table.state.scenes.s1.tokens.th;
  assert.deepEqual([me().x, me().y], [4, 1]);
  assert.equal(entry(f.table, 'feat:benign-transposition')!.uses!.left, 0);
  // Grease (conjuration, 1st) brings it back; then swap with Zib
  fresh(f.table);
  assert.ok(f.use('spell:grease', [], { at: [8, 8] }).ok);
  assert.equal(entry(f.table, 'feat:benign-transposition')!.uses!.left, 1);
  fresh(f.table);
  assert.ok(f.use('feat:benign-transposition', [], { at: [1, 2] }).ok);
  assert.deepEqual([me().x, me().y], [1, 2]);
  assert.deepEqual([f.table.state.scenes.s1.tokens.tz.x, f.table.state.scenes.s1.tokens.tz.y], [4, 1]);
  fresh(f.table);
  assert.match(f.use('feat:benign-transposition', [], { at: [2, 1] }).error!, /None left|willing/);
  // Focused Conjuration: damage, no concentration save
  fresh(f.table);
  assert.ok(f.use('spell:fog cloud', [], { at: [6, 6] }).ok);
  assert.ok(f.hero().conditions.includes('concentrating'));
  f.events.length = 0;
  f.q.push(19, 4);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: [f.table.state.scenes.s1.tokens.th.id] });
  assert.ok(f.hero().conditions.includes('concentrating'), 'still concentrating');
  assert.ok(!f.events.some(e => e.type === 'roll' && /CON save/.test((e as { label: string }).label)));
  assert.ok(logs(f.table).some(x => /keeps concentrating on Fog Cloud/.test(x)));
});

test('Divination: Expert Divination gives back a lower slot; The Third Eye sees the invisible until a rest', () => {
  const f = fight('wizard', 10, { subclass: 'divination', noFight: true, spells: ['magic missile', 'see invisibility', 'detect magic', 'fire bolt'] });
  assert.ok(f.use('spell:magic missile', [f.foe.token]).ok);
  assert.equal(f.hero().resources?.slot1, 1);
  assert.ok(f.use('spell:see invisibility', [], { slot: 3 }).ok);
  // the 1st-level slot comes back: the highest spent slot lower than the spell's
  assert.ok(logs(f.table).some(x => /gets back a level 1 spell slot/.test(x)));
  assert.equal(f.hero().resources?.slot1, 0);
  assert.ok(f.use('spell:detect magic', [], { ritual: true }).ok);
  // The Third Eye
  assert.equal(entry(f.table, 'feat:third-eye')!.picks!.length, 4);
  assert.match(f.use('feat:third-eye', [], { item: 'x-ray' }).error!, /Pick one of/);
  assert.ok(f.use('feat:third-eye', [], { item: 'see-invisibility' }).ok);
  assert.equal(entry(f.table, 'feat:third-eye')!.uses!.left, 0);
  f.ch(f.foe.char).conditions.push('invisible');
  f.use('spell:fire bolt', [f.foe.token]);
  const bolt = logs(f.table).filter(x => /Fire Bolt ->/.test(x)).pop()!;
  assert.doesNotMatch(bolt, /hidden target/, 'the hidden target is cancelled');
  assert.match(bolt, /disadvantage: enemy next to you/); // the other reason stays
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(!f.hero().conditions.some(x => x.startsWith('third-eye')));
  assert.equal(entry(f.table, 'feat:third-eye')!.uses!.left, 1);
  // darkvision: a human wizard sees 60 ft in the dark
  const before = darkvisionOf(f.table.state, f.hero());
  assert.ok(f.use('feat:third-eye', [], { item: 'darkvision' }).ok);
  assert.equal(darkvisionOf(f.table.state, f.hero()), Math.max(60, before));
});

test('Enchantment: Instinctive Charm sends the kobold\'s hit at Zib; a success makes it immune; Split Enchantment', () => {
  const f = fight('wizard', 6, { subclass: 'enchantment' });
  const zib = f.ch('zib').sheet.hp.cur, me = f.hero().sheet.hp.cur;
  f.q.push(19, 4, 2, 19, 4); // the stab hits the wizard, WIS save 2 fails, the new stab hits Zib
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, me, 'the wizard is spared');
  assert.equal(f.ch('zib').sheet.hp.cur, zib - 6, 'Zib takes it');
  assert.ok(logs(f.table).some(x => /diverts the attack of Kobold/.test(x)));
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
  // next round: a success, then immune
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  f.q.push(19, 4, 20);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, me - 6);
  assert.ok(f.hero().resources?.[`charm:${f.foe.char}`]);

  // Split Enchantment: Hold Person on two creatures with a 2nd-level slot
  const g = fight('wizard', 10, { subclass: 'enchantment', spells: ['hold person'] });
  const k2 = g.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  g.q.push(1, 1);
  const r = g.use('spell:hold person', [g.foe.token, k2.token], { slot: 2 });
  assert.ok(r.ok, english(r.error || ''));
  assert.ok(g.ch(g.foe.char).conditions.includes('paralyzed') && g.ch(k2.char).conditions.includes('paralyzed'));
});

test('Evocation: Potent Cantrip (half on a save) and Empowered Evocation (+INT once)', () => {
  const f = fight('wizard', 10, { subclass: 'evocation', spells: ['poison spray', 'fire bolt', 'magic missile'] });
  const hp = () => f.ch(f.foe.char).sheet.hp.cur;
  f.q.push(6, 6, 20); // 2d12 = 12, the kobold saves
  f.use('spell:poison spray', [f.foe.token]);
  assert.equal(hp(), 30 - 6, 'half of 12 on a save');
  fresh(f.table);
  f.q.push(15, 5, 5); // Fire Bolt hits: 2d10 = 10 + INT 3
  f.use('spell:fire bolt', [f.foe.token]);
  assert.equal(hp(), 24 - 13);
  fresh(f.table);
  const before = hp();
  f.q.push(2); // Magic Missile, three darts of 1d4+1 = 3 each: no INT on top
  f.use('spell:magic missile', [f.foe.token]);
  assert.equal(hp(), before - 9);
});

test('Illusion: Illusory Self makes a hit miss once a short rest; asked online; Malleable Illusions is logged', () => {
  const f = fight('wizard', 10, { subclass: 'illusion' });
  const me = f.hero().sheet.hp.cur;
  f.q.push(19, 4);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, me);
  assert.ok(logs(f.table).some(x => /illusory double of Wizard/.test(x)));
  assert.equal(entry(f.table, 'feat:illusory-self')!.uses!.left, 0);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  f.q.push(19, 4);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, me - 6, 'used up');

  const g = fight('wizard', 10, { subclass: 'illusion', mut: online });
  const me2 = g.hero().sheet.hp.cur;
  g.q.push(19, 4);
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(g.hero().ask?.feature, 'illusory-self');
  assert.ok(g.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.equal(g.hero().sheet.hp.cur, me2);
  assert.ok(g.use('feat:malleable-illusions', [], { item: 'the wall becomes a door' }).ok);
  assert.ok(logs(g.table).some(x => /reshapes an illusion: the wall becomes a door/.test(x)));
});

test('Necromancy: Animate Dead always prepared with the thralls line; Inured to Undeath halves necrotic', () => {
  const f = fight('wizard', 10, { subclass: 'necromancy', noFight: true, mut: s => void (s.characters.zib.sheet.spells.push('chill touch')) });
  assert.ok(entry(f.table, 'spell:animate dead'));
  assert.ok(f.use('spell:animate dead', [f.foe.token]).ok);
  assert.ok(logs(f.table).some(x => /Undead Thralls: one more corpse rises; the undead get \+10 HP and \+4/.test(x)));
  const me = f.hero().sheet.hp.cur;
  f.q.push(19, 19, 8); // Zib's Chill Touch (disadvantage: the kobold is next to him): 8 necrotic -> 4
  f.table.act(DM, { type: 'use', char: 'zib', action: 'spell:chill touch', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, me - 4);
});

test('Transmutation: Transmuter\'s Stone for an ally out of a fight; Shapechanger into a beast and back', () => {
  const f = fight('wizard', 10, { subclass: 'transmutation', noFight: true, spells: ['fire bolt'], mut: s => void s.characters.zib.sheet.spells.push('poison spray') });
  const zib = () => f.ch('zib'), speed = speedOf(zib());
  assert.match(f.use('feat:transmuters-stone', ['tz'], { item: 'gold' }).error!, /Pick one of/);
  assert.ok(f.use('feat:transmuters-stone', ['tz'], { item: 'speed' }).ok);
  assert.equal(speedOf(zib()), speed + 10);
  assert.ok(f.use('feat:transmuters-stone', ['tz'], { item: 'fire' }).ok);
  assert.equal(speedOf(zib()), speed, 'the old stone stops working');
  // fire resistance: the hero's Fire Bolt on Zib (disadvantage: the kobold is next to the hero), 2d10 = 12 -> 6
  const hp = zib().sheet.hp.cur;
  f.q.push(19, 19, 6, 6);
  assert.ok(f.use('spell:fire bolt', ['tz']).ok);
  assert.equal(zib().sheet.hp.cur, hp - 6);
  // CON save proficiency for a holder without it (the wizard): +4 at level 10
  assert.ok(f.use('feat:transmuters-stone', [], { item: 'con' }).ok, 'on yourself');
  f.events.length = 0;
  f.table.act(DM, { type: 'use', char: 'zib', action: 'spell:poison spray', targets: ['th'] });
  const sv = f.events.find(e => e.type === 'roll' && /CON save/.test((e as { label: string }).label)) as { expr: string };
  assert.equal(sv.expr, '1d20+2+4');
  f.q.push(20, 1, 5);
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  assert.match(f.use('feat:transmuters-stone', [], { item: 'speed' }).error!, /Not during a fight/);
  // Shapechanger: a brown bear, back with End Shapechange
  const hpWiz = f.hero().sheet.hp.cur;
  assert.ok(f.use('feat:shapechanger', [], { item: 'brown-bear' }).ok);
  assert.equal(f.hero().form?.id, 'brown-bear');
  assert.equal(f.hero().sheet.hp.max, 34);
  assert.ok(entry(f.table, 'feat:end-shapechange'));
  assert.equal(entry(f.table, 'feat:shapechanger')!.uses!.left, 0);
  assert.ok(f.use('feat:end-shapechange').ok);
  assert.equal(f.hero().form, undefined);
  assert.equal(f.hero().sheet.hp.cur, hpWiz);
  assert.equal(entry(f.table, 'feat:end-shapechange'), undefined);
  assert.equal(entry(f.table, 'spell:polymorph')?.id, 'spell:polymorph', 'Polymorph always prepared');
});
