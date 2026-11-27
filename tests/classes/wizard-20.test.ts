// Wizard levels 13-20 (PHB): spellbook picks to 20 (7th-9th level spells), Spell Mastery (18), Signature Spells (20), the
// schools' 14th-level features, and a 1 -> 20 level-up per school. Also: a multiclassed wizard's book holds wizard spells only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import { damaged, roll } from '../../server/rules/classes/wizard.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { alwaysPrepared, CLASSES, FEATURES, setClasses } from '../../shared/classes/index.ts';
import { bookSize, portentDice, spellbookOf, wizard } from '../../shared/classes/wizard.ts';
import { featuresOf, hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, innateOf, statsOf } from '../../shared/spells.ts';
import type { Character, GameState } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, heroSheet } from './helper.ts';

const NEW = ['spell-mastery', 'signature-spells', 'spell-resistance', 'durable-summons', 'greater-portent', 'alter-memories', 'overchannel', 'illusory-reality', 'command-undead', 'master-transmuter'];
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 100, max: 100, temp: 0 });
const f = (id: string) => FEATURES.find(x => x.id === id)!;

test('wizard 13-20 data: book picks up to 20 with 7th-9th level spells, slots, feature levels and texts', () => {
  for (let L = 13; L <= 20; L++) {
    const b = f(`spellbook-${L}`);
    assert.equal(b.level, L);
    assert.ok(wizard.en[`hb.spellbook-${L}`] && wizard.de[`hb.spellbook-${L}`]);
    const top = Math.max(...b.choices!.options.map(k => SPELLS[k].lvl));
    const want = Math.max(...Object.keys(SPELLS).filter(k => SPELLS[k].classes.includes('wizard') && SPELLS[k].lvl <= Math.ceil(L / 2)).map(k => SPELLS[k].lvl));
    assert.equal(top, want, `spellbook-${L}`); // the highest level the spells data has, up to the slot level
  }
  assert.deepEqual(NEW.map(id => f(id).level), [18, 20, 14, 14, 14, 14, 14, 14, 14, 14]);
  for (const id of NEW) assert.ok(wizard.en[`hb.${id}`] && wizard.de[`hb.${id}`] && wizard.en[`hb.${id}.text`] && wizard.de[`hb.${id}.text`], id);
  const { hero } = fight('wizard', 17, { noFight: true });
  assert.deepEqual(statsOf(hero()).slotsMax, [4, 3, 3, 3, 2, 1, 1, 1, 1]);
  assert.equal(spellbookOf(hero().sheet).maxLevel, 9);
});

test('wizard 18: Spell Mastery picks a 1st- and a 2nd-level book spell from the bar; they are cast at will', () => {
  const spells = ['magic missile', 'shield', 'misty step', 'fireball'];
  const { use, hero } = fight('wizard', 18, { noFight: true, spells });
  assert.equal(use('feat:spell-mastery', [], { item: 'fireball' }).errorKey, 'err.wiz.pickBook');
  assert.equal(use('feat:spell-mastery', [], { item: 'burning hands' }).errorKey, 'err.wiz.pickBook'); // not in the book
  assert.ok(use('feat:spell-mastery', [], { item: 'shield' }).ok);
  assert.ok(use('feat:spell-mastery', [], { item: 'misty step' }).ok);
  assert.ok(use('feat:spell-mastery', [], { item: 'magic missile' }).ok); // replaces Shield (same level)
  assert.deepEqual(hero().sheet.choices?.['spell-mastery'], ['misty step', 'magic missile']);
  assert.equal(innateOf(hero().sheet, 'magic missile'), 0);
  assert.equal(innateOf(hero().sheet, 'misty step'), 0);
  assert.equal(innateOf(hero().sheet, 'shield'), undefined);
  hero().sheet.level = 17;
  assert.equal(innateOf(hero().sheet, 'magic missile'), undefined);
  // in a fight: no new picks; the mastered spell spends no slot
  const t = fight('wizard', 18, { spells, choices: { 'spell-mastery': ['magic missile'] }, mut: tough });
  assert.equal(t.use('feat:spell-mastery', [], { item: 'shield' }).errorKey, 'err.wiz.notInFight');
  assert.ok(t.use('spell:magic missile', [t.foe.token]).ok);
  assert.equal(t.hero().resources?.slot1 || 0, 0);
});

test('wizard 20: Signature Spells are always prepared and cast once each without a slot, back after a short rest', () => {
  const spells = ['fireball', 'lightning bolt', 'counterspell'];
  const p = fight('wizard', 20, { noFight: true, spells });
  assert.ok(p.use('feat:signature-spells', [], { item: 'fireball' }).ok);
  assert.ok(p.use('feat:signature-spells', [], { item: 'lightning bolt' }).ok);
  assert.ok(p.use('feat:signature-spells', [], { item: 'counterspell' }).ok); // a third replaces the older one
  assert.deepEqual(p.hero().sheet.choices?.['signature-spells'], ['lightning bolt', 'counterspell']);
  const { use, hero, table, foe } = fight('wizard', 20, { subclass: 'evocation', spells, choices: { 'signature-spells': ['fireball', 'lightning bolt'] }, mut: tough });
  hero().sheet.prepared = ['Counterspell'];
  assert.ok(alwaysPrepared(hero().sheet).includes('fireball'));
  assert.equal(innateOf(hero().sheet, 'fireball'), 1);
  assert.ok(hotbarOf(table.state, 'hero').entries.some(e => e.id === 'spell:fireball' && !e.disabled));
  table.state.scenes.s1.tokens.th.x = 6;
  assert.ok(use('spell:fireball', [], { at: [2, 1] }).ok);
  assert.equal(hero().resources?.slot3 || 0, 0);
  assert.equal(innateOf(hero().sheet, 'fireball'), undefined); // now with a slot
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(use('spell:fireball', [], { at: [2, 1] }).ok);
  assert.equal(hero().resources?.slot3, 1);
  assert.ok(table.state.characters[foe.char]);
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(innateOf(hero().sheet, 'fireball'), 1);
});

test('wizard 14 (Abjuration): Spell Resistance gives advantage on saves against spells and halves spell damage', () => {
  const { hero } = fight('wizard', 14, { subclass: 'abjuration', noFight: true });
  const advs: number[] = [];
  const x = { ctx: { log() {}, rng: () => 10, state: { characters: {} } } as never, c: hero(), kind: 'save' as const, key: 'dex', ability: 'dex' as const, adv: (d: number) => void advs.push(d), bonus: '', spell: 'fireball' };
  roll(x);
  assert.deepEqual(advs, [1]);
  roll({ ...x, spell: 'item:wand-of-fireballs' });
  roll({ ...x, spell: undefined });
  assert.deepEqual(advs, [1]);
  const ctx = { state: makeState(), log() {} } as never;
  assert.equal(damaged({ ctx, c: hero(), amount: 20, type: 'fire', spell: true }), 10);
  assert.equal(damaged({ ctx, c: hero(), amount: 20, type: 'fire' }), 20);
});

test('wizard 14 (Conjuration): Durable Summons gives the summoned creatures 30 temporary hit points', () => {
  const { use, table } = fight('wizard', 14, { subclass: 'conjuration', noFight: true, spells: ['conjure elemental'] });
  assert.ok(use('spell:conjure elemental', [], { item: 'fire elemental', at: [5, 5] }).ok);
  const mine = Object.values(table.state.characters).filter(c => c.sheet.name === 'Fire Elemental');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].sheet.hp.temp, 30);
});

test('wizard 14 (Divination): Greater Portent rolls three dice after a long rest', () => {
  const { hero, table } = fight('wizard', 14, { subclass: 'divination', noFight: true });
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(portentDice(hero()).length, 3);
  const low = fight('wizard', 13, { subclass: 'divination', noFight: true });
  low.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(portentDice(low.hero()).length, 2);
});

test('wizard 14 (Evocation): Overchannel maximises a spell; the second use costs 2d12 necrotic per spell level', () => {
  const { use, hero, ch, foe, table } = fight('wizard', 14, { subclass: 'evocation', spells: ['magic missile', 'fire bolt'], mut: tough });
  table.state.scenes.s1.tokens.th.x = 5;
  const hp = hero().sheet.hp.cur;
  assert.ok(use('feat:overchannel').ok);
  assert.ok(use('spell:magic missile', [foe.token]).ok);
  assert.equal(ch(foe.char).sheet.hp.cur, 100 - 15); // 3 darts of 1d4+1 at their maximum
  assert.equal(hero().sheet.hp.cur, hp);
  assert.ok(!hero().conditions.includes('overchannel'));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(use('feat:overchannel').ok);
  assert.ok(use('spell:magic missile', [foe.token]).ok);
  assert.equal(ch(foe.char).sheet.hp.cur, 70);
  assert.equal(hero().sheet.hp.cur, hp - 12); // 2d12, 6 each
  // a cantrip doesn't use it up
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  use('feat:overchannel');
  use('spell:fire bolt', [foe.token]);
  assert.ok(hero().conditions.includes('overchannel'));
});

test('wizard 14 (Necromancy): Command Undead turns a failed undead to your side; a saved one can\'t be commanded again', () => {
  const kob = fight('wizard', 14, { subclass: 'necromancy' });
  assert.equal(kob.use('feat:command-undead', [kob.foe.token]).errorKey, 'err.wiz.notUndead');
  const { use, q, ch, foe, hero } = fight('wizard', 14, { subclass: 'necromancy', mut: s => void (s.library.kob.type = 'undead') });
  q.push(2, 3); // INT 10: advantage, both low
  assert.ok(use('feat:command-undead', [foe.token]).ok);
  assert.equal(ch(foe.char).side, hero().side);
  const t = fight('wizard', 14, { subclass: 'necromancy', mut: s => void (s.library.kob.type = 'undead') });
  t.q.push(20, 20);
  assert.ok(t.use('feat:command-undead', [t.foe.token]).ok);
  assert.equal(t.ch(t.foe.char).side, 'enemy');
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(t.use('feat:command-undead', [t.foe.token]).errorKey, 'err.wiz.commandAgain');
});

test('wizard 14 (Transmutation): Master Transmuter spends the stone; Panacea heals in full and ends poison', () => {
  const { use, hero } = fight('wizard', 14, { subclass: 'transmutation', noFight: true });
  assert.equal(use('feat:master-transmuter', ['th'], { item: 'panacea' }).errorKey, 'err.wiz.noStone');
  assert.ok(use('feat:transmuters-stone', [], { item: 'con' }).ok);
  hero().sheet.hp.cur = 3;
  hero().conditions.push('poisoned');
  assert.ok(use('feat:master-transmuter', ['th'], { item: 'panacea' }).ok);
  assert.equal(hero().sheet.hp.cur, hero().sheet.hp.max);
  assert.ok(!hero().conditions.includes('poisoned'));
  assert.ok(!hero().conditions.some(x => x.startsWith('stone:')));
  assert.equal(use('feat:transmuters-stone', [], { item: 'con' }).errorKey, 'err.wiz.stoneGone');
});

test('wizard multiclassed: the spellbook holds the wizard spells only (a cleric/wizard\'s cleric spells are not in it)', () => {
  const sh = heroSheet('wizard', 5, { spells: ['Cure Wounds', 'Magic Missile', 'Bless', 'Shield'] });
  setClasses(sh, [{ id: 'cleric', level: 3, subclass: 'life' }, { id: 'wizard', level: 2, subclass: 'evocation' }]);
  assert.deepEqual(spellbookOf(sh).book.sort(), ['magic missile', 'shield']);
  const single = heroSheet('wizard', 5, { spells: ['Cure Wounds', 'Magic Missile'] });
  assert.equal(spellbookOf(single).book.length, 2); // single-class: every leveled spell on the sheet, as before
});

test('wizard: levels 1 -> 20 through the levelUp action, for every school', () => {
  for (const s of CLASSES.wizard.subclasses) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('wizard', { subclass: s.id }) });
    assert.ok(r.ok, english(r.error || ''));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 20) {
      const lv = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, { subclass: s.id }) });
      assert.ok(lv.ok, `${s.id} -> ${c().sheet.level + 1}: ${lv.error && english(lv.error)}`);
    }
    assert.equal(c().sheet.subclass, s.id);
    const sb = spellbookOf(c().sheet);
    assert.equal(sb.book.length, bookSize(20), `${s.id} book`);
    assert.equal(sb.maxLevel, 9);
    const nine = Object.keys(SPELLS).some(k => SPELLS[k].lvl === 9 && SPELLS[k].classes.includes('wizard'));
    if (nine) assert.ok(sb.book.some(k => SPELLS[k].lvl === 9), `${s.id}: a 9th-level spell`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const have = featuresOf(c()).map(x => x.id);
    for (const x of s.features.filter(x => !x.when)) assert.ok(have.includes(x.id), `${s.id}: ${x.id}`);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes('feat:spell-mastery') && bar.includes('feat:signature-spells'), bar.join(' '));
  }
});
