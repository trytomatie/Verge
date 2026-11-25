// Wizard, PHB levels 1-3: spellbook and preparing, ritual casting, Arcane Recovery, and the eight schools
// (Savant + Arcane Ward, Minor Conjuration, Portent, Hypnotic Gaze, Sculpt Spells, Improved Minor Illusion,
// Grim Harvest, Minor Alchemy).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLASSES } from '../../shared/classes/index.ts';
import { bookSize, spellbookOf } from '../../shared/classes/wizard.ts';
import { featuresOf, hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { migrate } from '../../server/store.ts';
import { createTable } from '../../server/table.ts';
import { DM, P1, fight, heroSheet } from './helper.ts';

const W = CLASSES.wizard;
const entry = (t: { state: GameState }, id: string, char = 'hero') => hotbarOf(t.state, char).entries.find(e => e.id === id);
const logs = (t: { state: GameState }) => t.state.log.map(e => e.text);
const d20s = (events: { type: string; label?: string; dice?: number[] }[], label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label || '')).map(e => e.dice);

test('wizard data: every feature named and described in both languages, costs, uses and level-up choices', () => {
  const all = [...W.features, ...W.subclasses.flatMap(s => s.features)];
  for (const f of all) {
    for (const dict of [W.en, W.de]) {
      assert.ok(dict[`hb.${f.id}`], `name of ${f.id}`);
      assert.ok(f.text && dict[f.text(1).slice(1).split('\u0001')[0]], `text of ${f.id}`); // msg(): MARK key [MARK params]
    }
  }
  assert.equal(W.subclasses.length, 8);
  for (const s of W.subclasses) {
    assert.deepEqual(s.features.map(f => f.level).slice(0, 4), [2, 2, 6, 10], s.id); // Savant, the level-2 feature, 6, 10
    assert.ok(s.features[0].id.endsWith('-savant') && !s.features[0].cost, `${s.id}: Savant is sheet only`);
  }
  const by = (id: string) => all.find(f => f.id === id)!;
  assert.deepEqual([by('arcane-recovery').cost, by('arcane-recovery').rest], ['free', 'long']);
  assert.deepEqual([by('portent').cost, by('portent').target], ['free', 'token']);
  assert.deepEqual([by('hypnotic-gaze').cost, by('hypnotic-gaze').target], ['action', 'token']);
  assert.equal(by('minor-conjuration').cost, 'action');
  assert.equal(by('sculpt-spells').cost, undefined);
  assert.equal(by('grim-harvest').cost, undefined);
  // level-up picks: 3 cantrips and 6 spells at 1, 2 spells each level after (of a level with slots)
  assert.deepEqual([by('wizard-cantrips').choices!.count, by('spellbook').choices!.count, by('spellbook-2').choices!.count, by('spellbook-3').choices!.count], [3, 6, 2, 2]);
  assert.ok(by('wizard-cantrips').choices!.options.every(k => SPELLS[k].lvl === 0 && SPELLS[k].classes.includes('wizard')));
  assert.ok(by('spellbook').choices!.options.every(k => SPELLS[k].lvl === 1));
  assert.ok(by('spellbook-3').choices!.options.some(k => SPELLS[k].lvl === 2));
  assert.ok(by('spellbook-2').choices!.options.every(k => SPELLS[k].lvl === 1));
  assert.equal(by('spellbook').choices!.key, 'sp'); // labels are the spell names (sp.<key>)
  assert.deepEqual([1, 2, 3].map(bookSize), [6, 8, 10]);
});

test('wizard: spellbook data for the UI, prepared spells on the bar, rituals from the book unprepared', () => {
  const book = ['fire bolt', 'mage hand', 'light', 'magic missile', 'shield', 'detect magic', 'burning hands', 'find familiar', 'sleep'];
  const sb = spellbookOf({ ...heroSheet('wizard', 1, { spells: book }), prepared: ['magic missile', 'shield'] });
  assert.deepEqual(sb.cantrips, ['fire bolt', 'mage hand', 'light']);
  assert.equal(sb.book.length, 6);
  assert.deepEqual([sb.cantripsMax, sb.bookMax, sb.preparedMax, sb.maxLevel], [3, 6, 4, 1]); // INT 16: 3 + level 1
  assert.deepEqual(sb.prepared, ['magic missile', 'shield']);
  assert.deepEqual(sb.rituals.sort(), ['detect magic', 'find familiar']);
  assert.equal(spellbookOf(heroSheet('wizard', 3, { spells: book })).prepared.length, 6, 'unset = the whole book');

  const f = fight('wizard', 1, { noFight: true, spells: book, mut: s => void (s.characters.hero.sheet.prepared = ['magic missile', 'shield']) });
  assert.ok(entry(f.table, 'spell:magic missile') && !entry(f.table, 'spell:magic missile')!.disabled);
  assert.ok(entry(f.table, 'spell:fire bolt'), 'cantrips need no preparing');
  assert.equal(entry(f.table, 'spell:burning hands'), undefined, 'not prepared: off the bar');
  const dm = entry(f.table, 'spell:detect magic')!;
  assert.equal(dm.disabled, 'Not prepared');
  assert.equal(f.use('spell:detect magic').ok, false);
  assert.ok(f.use('spell:detect magic', [], { ritual: true }).ok, 'a ritual from the book, unprepared');
  assert.equal(f.hero().resources?.slot1 || 0, 0, 'rituals take no slot');
  assert.ok(f.use('spell:magic missile', [f.foe.token]).ok);
});

test('wizard: Zib (the ported rock gnome) keeps his bar, spells and Arcane Recovery', () => {
  const root = join(import.meta.dirname, '..', '..');
  const s = migrate(JSON.parse(readFileSync(join(root, 'campaigns/guild-of-last-resort/campaign.json'), 'utf8')) as GameState);
  const zib = s.characters.zib;
  assert.equal(zib.sheet.classId, 'wizard');
  assert.deepEqual(statsOf(zib).slotsMax, [2]);
  assert.equal(statsOf(zib).spellDc, 13);
  const ids = featuresOf(zib).map(f => f.id);
  assert.ok(ids.includes('arcane-recovery') && ids.includes('spellbook') && !ids.includes('spellbook-2'));
  const bar = hotbarOf(s, 'zib').entries;
  for (const id of ['spell:fire bolt', 'spell:magic missile', 'spell:burning hands', 'spell:shield', 'feat:arcane-recovery']) assert.ok(bar.some(e => e.id === id), id);
  assert.deepEqual(bar.find(e => e.id === 'feat:arcane-recovery')!.uses, { left: 1, max: 1 });
  assert.deepEqual(spellbookOf(zib.sheet).book, ['magic missile', 'burning hands', 'shield']);
  // and he still casts (Magic Missile at a kobold in the cellar)
  const t = createTable(s, { rng: n => Math.ceil(n / 2) });
  const kob = Object.values(t.state.characters).find(c => c.side === 'enemy' && Object.values(t.state.scenes[t.state.activeScene]?.tokens || {}).some(x => x.charId === c.id));
  const tok = Object.values(t.state.scenes[t.state.activeScene].tokens).find(x => x.charId === kob?.id)!;
  assert.ok(t.act(DM, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [tok.id] }).ok);
  assert.equal(t.state.characters.zib.resources?.slot1, 1);
});

test('wizard: Arcane Recovery once a day right after a short rest, slots worth up to half the level', () => {
  const f = fight('wizard', 3, { noFight: true, spells: ['magic missile'] });
  assert.ok(f.use('spell:magic missile', [f.foe.token], { slot: 2 }).ok);
  assert.ok(f.use('spell:magic missile', [f.foe.token]).ok);
  assert.ok(f.use('spell:magic missile', [f.foe.token]).ok);
  assert.deepEqual([f.hero().resources?.slot1, f.hero().resources?.slot2], [2, 1]);
  assert.match(f.use('feat:arcane-recovery').error!, /short rest/);
  assert.ok(f.table.act(DM, { type: 'rest', kind: 'short' }).ok);
  assert.ok(logs(f.table).some(x => /Wizard can use Arcane Recovery/.test(x)), 'a player is told');
  assert.match(f.use('feat:arcane-recovery', [], { item: '1,2' }).error!, /up to 2 levels/);
  assert.match(f.use('feat:arcane-recovery', [], { item: '3' }).error!, /5th level or lower/);
  assert.ok(f.use('feat:arcane-recovery', [], { item: '1,1' }).ok);
  assert.deepEqual([f.hero().resources?.slot1, f.hero().resources?.slot2], [0, 1]);
  assert.equal(entry(f.table, 'feat:arcane-recovery')!.disabled, 'None left (rest to get it back)');
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(f.use('feat:arcane-recovery').ok, false, 'once a day');
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(entry(f.table, 'feat:arcane-recovery')!.uses, { left: 1, max: 1 });

  // a wizard the AI plays (no player) recovers the best slots by itself
  const g = fight('wizard', 3, { noFight: true, spells: ['magic missile'], mut: s => void delete s.characters.hero.player });
  g.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [g.foe.token], slot: 2 });
  g.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [g.foe.token] });
  g.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual([g.hero().resources?.slot1, g.hero().resources?.slot2, g.hero().resources?.['arcane-recovery']], [1, 0, 1]);
});

test('Abjuration: Arcane Ward from the first abjuration spell absorbs damage, later ones recharge it', () => {
  const f = fight('wizard', 2, { subclass: 'abjuration', spells: ['magic missile', 'mage armor', 'shield'] });
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 0, max: 0 });
  assert.ok(f.use('spell:magic missile', [f.foe.token]).ok);
  assert.equal(f.hero().resources?._ward, undefined, 'evocation raises no ward');
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(f.use('spell:mage armor').ok);
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 7, max: 7 }, '2 x level + INT');
  // the kobold stabs: 15 hits, d4 = 4 -> 6 damage, all on the ward
  f.q.push(15, 4);
  assert.ok(f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] }).ok);
  assert.equal(f.hero().sheet.hp.cur, f.hero().sheet.hp.max);
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 1, max: 7 });
  f.q.push(15, 4); // 6 more: 1 on the ward, 5 on the wizard
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, f.hero().sheet.hp.max - 5);
  // Shield (abjuration, 1st level) brings back 2 x 1
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(f.use('spell:shield').ok);
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 2, max: 7 });
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(entry(f.table, 'feat:arcane-ward')!.uses, { left: 0, max: 0 }, 'gone after a long rest');
});

test('Conjuration: Minor Conjuration puts a glowing object in the inventory; it vanishes on a new one or a rest', () => {
  const f = fight('wizard', 2, { subclass: 'conjuration', noFight: true });
  assert.ok(f.use('feat:minor-conjuration', [], { item: 'a coil of rope' }).ok);
  assert.ok(f.hero().sheet.inventory.includes('a coil of rope (conjured)'));
  assert.ok(f.use('feat:minor-conjuration', [], { item: 'a lantern' }).ok);
  assert.deepEqual(f.hero().sheet.inventory.filter(x => x.endsWith('(conjured)')), ['a lantern (conjured)']);
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(f.hero().sheet.inventory.filter(x => x.endsWith('(conjured)')), []);
  assert.ok(logs(f.table).some(x => /a lantern of Wizard vanishes/.test(x)));
});

test('Divination: Portent dice after a long rest replace a roll (low on foes, high on allies), any die by value', () => {
  const f = fight('wizard', 2, { subclass: 'divination', noFight: true, spells: ['poison spray', 'fire bolt'] });
  assert.equal(entry(f.table, 'feat:portent')!.disabled, 'None left (rest to get it back)');
  f.q.push(3, 18);
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(entry(f.table, 'feat:portent')!.uses, { left: 2, max: 2 });
  assert.ok(logs(f.table).some(x => /foresees 3, 18/.test(x)));
  // on the kobold: the low die; its CON save against Poison Spray rolls a 3
  assert.equal((f.use('feat:portent', [f.foe.token]).data as { value: number }).value, 3);
  f.events.length = 0;
  f.q.push(6, 15); // the damage d12, then what would be the save die
  assert.ok(f.use('spell:poison spray', [f.foe.token]).ok);
  assert.deepEqual(d20s(f.events, /CON save/), [[3]]);
  assert.equal(f.q[0], 15, 'the real d20 was not used');
  f.q.length = 0;
  assert.deepEqual(entry(f.table, 'feat:portent')!.uses, { left: 1, max: 2 });
  // on yourself: the 18, for the next attack (advantage and the kobold next to the caster cancel: one d20)
  f.use('feat:portent', ['th']);
  f.hero().conditions.push('helped');
  f.ch(f.foe.char).conditions.push('outlined'); // two advantages, one disadvantage: still a straight roll (5e)
  f.events.length = 0;
  assert.ok(f.use('spell:fire bolt', [f.foe.token]).ok);
  assert.deepEqual(d20s(f.events, /Fire Bolt ->/), [[18]]);
  assert.equal(f.use('feat:portent', ['th']).ok, false);
  // pick a die by its value
  f.q.push(7, 12);
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal((f.use('feat:portent', [f.foe.token], { item: '12' }).data as { value: number }).value, 12);
});

test('Divination: an online diviner is asked at a creature\'s turn start; a yes costs no reaction', () => {
  const f = fight('wizard', 2, { subclass: 'divination', noFight: true, mut: s => void (s.players.p1.online = true) });
  f.q.push(5, 16);
  f.table.act(DM, { type: 'rest', kind: 'long' });
  f.q.push(20, 1, 5);
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  assert.equal(f.hero().ask?.feature, 'portent');
  assert.ok(f.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.ok(f.hero().conditions.includes('portent:hero:portent.1'), 'the high die on its own roll');
  assert.equal(f.table.state.combat!.economy.hero.reaction, true);
  f.table.act(P1, { type: 'nextTurn' }); // the kobold's turn: asked again (nothing armed: the hero's lapsed)
  assert.equal(f.hero().ask?.feature, 'portent');
  assert.equal(f.hero().ask?.byName, 'Kobold');
});

test('Enchantment: Hypnotic Gaze charms and dazes on a failed WIS save, kept with the action, broken by damage', () => {
  const f = fight('wizard', 2, { subclass: 'enchantment' });
  const kob = () => f.ch(f.foe.char);
  f.q.push(5); // WIS save 5 vs DC 13
  assert.equal((f.use('feat:hypnotic-gaze', [f.foe.token]).data as { saved: boolean }).saved, false);
  assert.ok(kob().conditions.includes('charmed') && kob().conditions.includes('incapacitated'));
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' }); // the hero's turn again: still held until the end of this turn
  assert.ok(kob().conditions.includes('charmed'));
  assert.ok((f.use('feat:hypnotic-gaze', [f.foe.token]).data as { kept: boolean }).kept);
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  assert.ok(kob().conditions.includes('charmed'));
  f.table.act(P1, { type: 'nextTurn' }); // not kept up this time: ends at the end of this turn
  assert.ok(!kob().conditions.includes('charmed'));
  assert.match(f.table.act(DM, { type: 'use', char: 'hero', action: 'feat:hypnotic-gaze', targets: [f.foe.token] }).error || '', /until your long rest/);

  // damage breaks it; a save makes the creature immune too
  const g = fight('wizard', 2, { subclass: 'enchantment', spells: ['magic missile'] });
  g.q.push(5);
  g.use('feat:hypnotic-gaze', [g.foe.token]);
  g.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(g.use('spell:magic missile', [g.foe.token]).ok);
  assert.ok(!g.ch(g.foe.char).conditions.includes('charmed'));
  assert.ok(logs(g.table).some(x => /Hypnotic Gaze on Kobold ends/.test(x)));
  const h = fight('wizard', 2, { subclass: 'enchantment' });
  h.q.push(18);
  assert.equal((h.use('feat:hypnotic-gaze', [h.foe.token]).data as { saved: boolean }).saved, true);
  h.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(h.use('feat:hypnotic-gaze', [h.foe.token]).ok, false);
});

test('Evocation: Sculpt Spells spares 1 + spell level allies (no save roll, no damage)', () => {
  const run = (subclass?: string) => {
    const f = fight('wizard', 3, { subclass, noFight: true, spells: ['burning hands'] });
    Object.assign(f.table.state.scenes.s1.tokens[f.foe.token], { x: 1, y: 3 }); // Zib at 1,2, kobold at 1,3: both in the cone
    f.q.push(6, 6, 6, 1, 1); // 18 fire, then the saves
    assert.ok(f.use('spell:burning hands', [], { dir: 'down' }).ok);
    return f;
  };
  const sculpted = run('evocation');
  assert.equal(sculpted.ch('zib').sheet.hp.cur, 7, 'Zib is spared');
  assert.equal(sculpted.ch(sculpted.foe.char).sheet.hp.cur, 30 - 18, 'the kobold is not');
  assert.ok(logs(sculpted.table).some(x => /sculpts the spell around Zib/.test(x)));
  const plain = run('abjuration');
  assert.ok(plain.ch('zib').sheet.hp.cur < 7, 'without Sculpt Spells Zib burns');
});

test('Illusion and Transmutation: Improved Minor Illusion casts sound and image; Minor Alchemy is narrated, not in a fight', () => {
  const f = fight('wizard', 2, { subclass: 'illusion' });
  assert.equal(entry(f.table, 'feat:improved-minor-illusion')!.cost, 'action');
  assert.ok(f.use('feat:improved-minor-illusion').ok);
  assert.ok(logs(f.table).some(x => /Minor Illusion with both a sound and an image/.test(x)));
  assert.equal(f.table.state.combat!.economy.hero.action, false);
  const g = fight('wizard', 2, { subclass: 'transmutation' });
  assert.match(g.use('feat:minor-alchemy', [], { item: 'the iron lock turns to wood' }).error!, /Not during a fight/);
  g.table.act(DM, { type: 'endCombat' });
  assert.ok(g.use('feat:minor-alchemy', [], { item: 'the iron lock turns to wood' }).ok);
  assert.ok(logs(g.table).some(x => /Minor Alchemy: the iron lock turns to wood/.test(x)));
});

test('Necromancy: Grim Harvest heals 2 x slot level on a spell kill (3 x with necromancy), once a turn, not undead', () => {
  const kill = (spell: string, notes = '', subclass = 'necromancy') => {
    const f = fight('wizard', 2, { subclass, spells: [spell] });
    f.table.act(DM, { type: 'setHp', char: 'hero', hp: 5 });
    f.table.act(DM, { type: 'setHp', char: f.foe.char, hp: 1 });
    if (notes) f.ch(f.foe.char).sheet.notes = notes;
    f.q.push(15);
    assert.ok(f.use(`spell:${spell}`, [f.foe.token]).ok);
    assert.ok(f.ch(f.foe.char).conditions.includes('dead'));
    return f.hero().sheet.hp.cur - 5;
  };
  assert.equal(kill('magic missile'), 2);
  assert.equal(kill('ray of sickness'), 3);
  assert.equal(kill('fire bolt'), 0, 'cantrips do not count');
  assert.equal(kill('magic missile', 'An undead servant'), 0);
  assert.equal(kill('magic missile', '', 'evocation'), 0);
});

test('wizard: the Savants are on the sheet only', () => {
  const f = fight('wizard', 2, { subclass: 'evocation', noFight: true });
  assert.ok(featuresOf(f.hero()).some(x => x.id === 'evocation-savant'));
  assert.equal(entry(f.table, 'feat:evocation-savant'), undefined);
  assert.equal(english(W.subclasses[0].features[0].text!(2)), 'Copying an abjuration spell into your book takes half the gold and time.');
});
