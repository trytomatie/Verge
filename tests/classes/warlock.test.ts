// Warlock levels 1-3: Pact Magic (slots back on a short rest), the three patrons (Fey Presence, Dark One's
// Blessing, Awakened Mind, expanded spells), Eldritch Invocations (every one up to level 3) and the Pact Boons.
// Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANY_CANTRIPS, FIRST_RITUALS, INVOCATIONS, PACT_WEAPONS, warlock } from '../../shared/classes/warlock.ts';
import { featuresOf, hotbarOf } from '../../shared/hotbar.ts';
import { en } from '../../shared/i18n/en.ts';
import { SPELLS, acOf, rangeOf, statsOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import * as wl from '../../server/rules/classes/warlock.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { DM, P1, fight } from './helper.ts';

type F = ReturnType<typeof fight>;
const logText = (f: F) => f.table.state.log.map(e => e.text).join('\n');
const entry = (f: F, id: string) => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === id);
const tok = (f: F, id: string) => f.table.state.scenes.s1.tokens[id];
/** The hero's turn ends, Zib's and the kobold's pass, the hero's next turn starts. */
const round = (f: F) => {
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
};
const inv = (...picks: string[]) => ({ 'eldritch-invocations': picks });
/** Moves the kobold away from the hero (no "enemy next to you" disadvantage on spell attacks). */
const away = (f: F, x = 5) => void (tok(f, f.foe.token).x = x);

test('warlock data: every feature has name and text in both languages, costs, uses and choices', () => {
  const all = [...warlock.features, ...warlock.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [warlock.en, warlock.de]) {
    assert.ok(d[`hb.${f.id}`], `name of ${f.id}`);
    assert.ok(d[`hb.${f.id}.text`], `text of ${f.id}`);
  }
  const byId = Object.fromEntries(all.map(f => [f.id, f]));
  assert.deepEqual(INVOCATIONS.map(i => byId[`inv-${i}`]?.level), INVOCATIONS.map(i => (i === 'book-of-ancient-secrets' || i === 'voice-of-the-chain-master' ? 3 : 2)));
  assert.deepEqual(byId['eldritch-invocations'].choices, { count: 2, options: INVOCATIONS, key: 'inv' });
  assert.deepEqual(byId['pact-boon'].choices?.options, ['chain', 'blade', 'tome']);
  assert.equal(byId['pact-tome'].choices?.count, 3);
  assert.equal(byId['inv-book-of-ancient-secrets'].choices?.count, 2);
  const costs = ['inv-armor-of-shadows', 'inv-fiendish-vigor', 'inv-thief-of-five-fates', 'pact-blade', 'pact-chain', 'fey-presence', 'awakened-mind'].map(id => byId[id].cost);
  assert.deepEqual(costs, ['action', 'action', 'action', 'action', 'action', 'action', 'free']);
  assert.equal(byId['fey-presence'].max!(1, {} as Character), 1);
  assert.equal(byId['fey-presence'].rest, 'short');
  assert.equal(byId['inv-thief-of-five-fates'].rest, 'long');
  // option labels and the spells they name exist
  for (const f of all) for (const o of f.choices?.options || []) assert.ok(en[`${f.choices!.key}.${o}`], `${f.choices!.key}.${o}`);
  assert.ok(ANY_CANTRIPS.every(k => SPELLS[k]?.lvl === 0));
  assert.deepEqual(Object.keys(SPELLS).filter(k => SPELLS[k].lvl === 0).sort(), [...ANY_CANTRIPS].sort());
  assert.ok(FIRST_RITUALS.every(k => SPELLS[k]?.lvl === 1 && SPELLS[k].ritual), 'rituals');
  for (const s of warlock.subclasses) assert.ok(s.expanded!.every(k => SPELLS[k]), s.id);
  assert.ok(Object.values(PACT_WEAPONS).every(([d, t]) => /^\d+d\d+$/.test(d) && /slashing|piercing|bludgeoning/.test(t)));
  // spells known and cantrips, PHB table
  assert.deepEqual([1, 2, 3].map(L => warlock.spellcasting!.known!(L)), [2, 3, 4]);
  assert.deepEqual([1, 2, 3, 4].map(L => warlock.spellcasting!.cantrips(L)), [2, 2, 2, 3]);
});

test('warlock: Pact Magic slots (1 at 1, 2 at 2, 2nd level at 3) come back on a short rest', () => {
  const st = (L: number) => statsOf(fight('warlock', L, { noFight: true }).hero()).slotsMax;
  assert.deepEqual([st(1), st(2), st(3)], [[1], [2], [0, 2]]);
  const f = fight('warlock', 3, { noFight: true, spells: ['hex', 'eldritch blast'] });
  assert.equal(statsOf(f.hero()).spellDc, 13);
  assert.ok(f.use('spell:hex', [f.foe.token]).ok);
  assert.equal(f.hero().resources?.slot2, 1, 'a 1st-level spell takes the 2nd-level pact slot');
  assert.ok(f.use('spell:hex', [f.foe.token]).ok);
  assert.equal(f.use('spell:hex', [f.foe.token]).ok, false, 'no slot left');
  assert.deepEqual(hotbarOf(f.table.state, 'hero').slots, [{ level: 2, max: 2, left: 0 }]);
  assert.ok(f.table.act(DM, { type: 'rest', kind: 'short' }).ok);
  assert.deepEqual(hotbarOf(f.table.state, 'hero').slots, [{ level: 2, max: 2, left: 2 }]);
  // other casters keep their used slots on a short rest
  const w = fight('wizard', 3, { noFight: true, spells: ['magic missile'] });
  w.use('spell:magic missile', [w.foe.token]);
  w.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(w.hero().resources?.slot1, 1);
});

test('warlock: invocations exist only when picked (and from level 2)', () => {
  const ids = (f: F) => featuresOf(f.hero()).map(x => x.id).filter(x => x.startsWith('inv-'));
  assert.deepEqual(ids(fight('warlock', 2, { noFight: true })), []);
  assert.deepEqual(ids(fight('warlock', 1, { noFight: true, choices: inv('armor-of-shadows') })), []);
  const f = fight('warlock', 2, { noFight: true, choices: inv('armor-of-shadows', 'devils-sight') });
  assert.deepEqual(ids(f), ['inv-armor-of-shadows', 'inv-devils-sight']);
  assert.ok(entry(f, 'feat:inv-armor-of-shadows'));
  assert.equal(entry(f, 'feat:inv-devils-sight'), undefined, 'sheet only');
  assert.equal(entry(f, 'feat:inv-fiendish-vigor'), undefined);
  // Book of Ancient Secrets needs the Pact of the Tome
  const book = (pact: string) => ids(fight('warlock', 3, { noFight: true, choices: { ...inv('book-of-ancient-secrets'), 'pact-boon': pact } }));
  assert.deepEqual([book('blade'), book('tome')], [[], ['inv-book-of-ancient-secrets']]);
});

test('warlock: Agonizing Blast adds CHA to each beam', () => {
  const f = fight('warlock', 2, { spells: ['eldritch blast'], choices: inv('agonizing-blast') });
  away(f);
  f.q.push(15, 5); // hit, 5 force
  const r = f.use('spell:eldritch blast', [f.foe.token]);
  assert.ok(r.ok, String(r.error));
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 8);
  assert.match(logText(f), /agonizing/);
  const plain = fight('warlock', 2, { spells: ['eldritch blast'] });
  away(plain);
  plain.q.push(15, 5);
  plain.use('spell:eldritch blast', [plain.foe.token]);
  assert.equal(plain.ch(plain.foe.char).sheet.hp.cur, 25);
});

test('warlock: Repelling Blast pushes 10 ft on a hit, not on a miss', () => {
  const f = fight('warlock', 2, { spells: ['eldritch blast'], choices: inv('repelling-blast') });
  away(f, 4);
  f.q.push(15, 5);
  f.use('spell:eldritch blast', [f.foe.token]);
  assert.equal(tok(f, f.foe.token).x, 6);
  assert.match(logText(f), /pushes Kobold back 10 ft/);
  const m = fight('warlock', 2, { spells: ['eldritch blast'], choices: inv('repelling-blast') });
  away(m, 4);
  m.q.push(2);
  m.use('spell:eldritch blast', [m.foe.token]);
  assert.equal(tok(m, m.foe.token).x, 4);
});

test('warlock: Eldritch Spear makes Eldritch Blast reach 300 ft', () => {
  const f = fight('warlock', 2, { spells: ['eldritch blast'], choices: inv('eldritch-spear') });
  assert.equal(entry(f, 'spell:eldritch blast')!.rangeFt, 300);
  assert.equal(rangeOf(f.hero(), 'eldritch blast'), 300);
  f.table.state.scenes.s1.grid.feet = 30; // 7 squares = 210 ft
  away(f, 8);
  const r = f.use('spell:eldritch blast', [f.foe.token]);
  assert.ok(r.ok, String(r.error));
  assert.deepEqual([tok(f, 'th').x, tok(f, 'th').y], [1, 1], 'no walk needed');
  const plain = fight('warlock', 2, { spells: ['eldritch blast'] });
  assert.equal(entry(plain, 'spell:eldritch blast')!.rangeFt, 120);
});

test('warlock: Armor of Shadows (Mage Armor at will) and Fiendish Vigor (False Life at will)', () => {
  const f = fight('warlock', 2, { noFight: true, abilities: { dex: 16 }, choices: inv('armor-of-shadows', 'fiendish-vigor') });
  assert.equal(acOf(f.hero()), 13);
  assert.ok(f.use('feat:inv-armor-of-shadows').ok);
  assert.equal(acOf(f.hero()), 16);
  assert.ok(f.use('feat:inv-armor-of-shadows').ok, 'at will');
  assert.equal(f.hero().effects?.filter(e => e.spell === 'mage armor').length, 1);
  assert.equal(f.hero().resources?.slot1 || 0, 0, 'no slot');
  f.q.push(3);
  assert.ok(f.use('feat:inv-fiendish-vigor').ok);
  assert.equal(f.hero().sheet.hp.temp, 7);
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(acOf(f.hero()), 13, 'gone after a long rest');
});

test('warlock: Beguiling Influence adds proficiency to Deception and Persuasion checks', () => {
  const f = fight('warlock', 2, { noFight: true, choices: inv('beguiling-influence') });
  const bonus = (c: Character, key: string) => {
    const x = { ctx: {} as RollInfo['ctx'], c, kind: 'check', key, ability: 'cha', adv() {}, bonus: '' } as RollInfo;
    wl.roll(x);
    return x.bonus;
  };
  assert.equal(bonus(f.hero(), 'persuasion'), '+2');
  assert.equal(bonus(f.hero(), 'deception'), '+2');
  assert.equal(bonus(f.hero(), 'intimidation'), '');
  f.hero().sheet.profs = { skills: ['deception'], expertise: [], armor: [], weapons: [], tools: [] };
  assert.equal(bonus(f.hero(), 'deception'), '', 'already proficient');
  assert.equal(bonus(fight('warlock', 2, { noFight: true }).hero(), 'persuasion'), '');
});

test('warlock: Thief of Five Fates casts Bane with a pact slot, once per long rest', () => {
  const f = fight('warlock', 2, { choices: inv('thief-of-five-fates') });
  away(f, 4);
  f.q.push(3); // the kobold's CHA save fails
  const r = f.use('feat:inv-thief-of-five-fates', [f.foe.token]);
  assert.ok(r.ok, String(r.error));
  assert.ok(f.ch(f.foe.char).conditions.includes('baned'));
  assert.equal(f.hero().resources?.slot1, 1);
  assert.ok(f.hero().conditions.includes('concentrating'));
  assert.deepEqual([tok(f, 'th').x, tok(f, 'th').y], [1, 1], '30 ft reach: no walk');
  assert.equal(entry(f, 'feat:inv-thief-of-five-fates')!.uses!.left, 0);
});

test('warlock: narrated invocations log their text; Gaze of Two Minds needs an ally', () => {
  const f = fight('warlock', 2, { noFight: true, choices: inv('beast-speech', 'gaze-of-two-minds') });
  assert.ok(f.use('feat:inv-beast-speech').ok);
  assert.match(logText(f), /Beast Speech: Speak with Animals at will/);
  assert.equal(f.use('feat:inv-gaze-of-two-minds', [f.foe.token]).ok, false);
  assert.ok(f.use('feat:inv-gaze-of-two-minds', ['tz']).ok);
  assert.match(logText(f), /looks through the eyes of Zib/);
  for (const i of ['eldritch-sight', 'mask-of-many-faces', 'misty-visions']) {
    const g = fight('warlock', 2, { noFight: true, choices: inv(i) });
    assert.ok(g.use(`feat:inv-${i}`).ok, i);
  }
});

test('warlock (Archfey): Fey Presence frightens or charms on a failed WIS save until the end of the next turn', () => {
  const f = fight('warlock', 1, { subclass: 'archfey' });
  f.q.push(5); // the kobold's WIS save: 5 vs DC 13
  const r = f.use('feat:fey-presence', [], { at: [2, 1] });
  assert.ok(r.ok, String(r.error));
  const kob = () => f.ch(f.foe.char);
  assert.ok(kob().conditions.includes('frightened'));
  assert.ok(!f.ch('zib').conditions.includes('frightened'), 'Zib is beside, not in front');
  assert.equal(entry(f, 'feat:fey-presence')!.uses!.left, 0);
  round(f);
  assert.ok(kob().conditions.includes('frightened'), 'still on during the next turn');
  f.table.act(P1, { type: 'nextTurn' });
  assert.ok(!kob().conditions.includes('frightened'), 'ends with the next turn');
  // a short rest gives the use back; charm on request; a save keeps it off
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'short' });
  f.q.push(5);
  f.use('feat:fey-presence', [], { at: [2, 1], item: 'charm' });
  assert.ok(kob().conditions.includes('charmed'));
  const g = fight('warlock', 1, { subclass: 'archfey' });
  g.q.push(18);
  g.use('feat:fey-presence', [], { at: [2, 1] });
  assert.ok(!g.ch(g.foe.char).conditions.includes('frightened'));
});

test("warlock (Fiend): Dark One's Blessing gives CHA + level temp HP for a kill on your turn", () => {
  const f = fight('warlock', 1, { subclass: 'fiend', spells: ['eldritch blast'] });
  away(f);
  f.ch(f.foe.char).sheet.hp.cur = 3;
  f.q.push(15, 5);
  f.use('spell:eldritch blast', [f.foe.token]);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 0);
  assert.equal(f.hero().sheet.hp.temp, 4);
  assert.match(logText(f), /Dark One's Blessing/);
  // a hit that doesn't kill gives nothing; nor does another patron
  const g = fight('warlock', 1, { subclass: 'fiend', spells: ['eldritch blast'] });
  away(g);
  g.q.push(15, 5);
  g.use('spell:eldritch blast', [g.foe.token]);
  assert.equal(g.hero().sheet.hp.temp, 0);
  const h = fight('warlock', 1, { subclass: 'archfey', spells: ['eldritch blast'] });
  away(h);
  h.ch(h.foe.char).sheet.hp.cur = 3;
  h.q.push(15, 5);
  h.use('spell:eldritch blast', [h.foe.token]);
  assert.equal(h.hero().sheet.hp.temp, 0);
});

test('warlock (Great Old One): Awakened Mind opens a telepathic talk within 30 ft; expanded spells', () => {
  const f = fight('warlock', 1, { subclass: 'great-old-one' });
  const e = entry(f, 'feat:awakened-mind')!;
  assert.deepEqual([e.cost, e.rangeFt], ['free', 30]);
  const r = f.use('feat:awakened-mind', [f.foe.token]);
  assert.ok(r.ok, String(r.error));
  assert.deepEqual(r.data, { talkTo: f.foe.token, name: 'Kobold' });
  assert.deepEqual(warlock.subclasses.find(s => s.id === 'great-old-one')!.expanded, ['dissonant whispers', "tasha's hideous laughter", 'detect thoughts', 'phantasmal force', 'clairvoyance', 'sending', 'dominate beast', "evard's black tentacles", 'dominate person', 'telekinesis']);
});

test('warlock: Pact of the Blade calls a proficient pact weapon of the chosen form', () => {
  const f = fight('warlock', 3, { noFight: true, abilities: { str: 14 }, choices: { 'pact-boon': 'blade', 'pact-blade': 'glaive' } });
  assert.ok(f.use('feat:pact-blade').ok);
  const w = f.hero().sheet.attacks.find(a => a.name === 'Pact Glaive')!;
  assert.deepEqual([w.bonus, w.damage], [4, '1d10+2 slashing']);
  const bar = hotbarOf(f.table.state, 'hero').entries.find(x => x.name === 'Pact Glaive')!;
  assert.equal(bar.rangeFt, 10, 'reach');
  f.use('feat:pact-blade', [], { item: 'rapier' });
  assert.deepEqual(f.hero().sheet.attacks.filter(a => a.name.startsWith('Pact ')).map(a => a.name), ['Pact Rapier']);
  assert.equal(entry(f, 'feat:pact-chain'), undefined, 'only the chosen boon');
  assert.equal(fight('warlock', 3, { noFight: true, choices: { 'pact-boon': 'blade' } }).use('feat:pact-blade').ok, false, 'pick a form first');
});

test('warlock: Pact of the Chain finds a familiar (out of a fight); Pact of the Tome offers three cantrips', () => {
  const f = fight('warlock', 3, { noFight: true, choices: { 'pact-boon': 'chain', 'pact-chain': 'pseudodragon' } });
  const r = f.use('feat:pact-chain');
  assert.ok(r.ok, String(r.error));
  assert.deepEqual(r.data, { summoned: ['Pseudodragon'] });
  assert.match(logText(f), /calls a familiar: Pseudodragon/);
  const g = fight('warlock', 3, { choices: { 'pact-boon': 'chain', 'pact-chain': 'imp' } });
  assert.equal(g.use('feat:pact-chain').ok, false, 'an hour-long ritual');
  const t = fight('warlock', 3, { noFight: true, choices: { 'pact-boon': 'tome' } });
  assert.ok(featuresOf(t.hero()).some(x => x.id === 'pact-tome'));
  assert.ok(!featuresOf(t.hero()).some(x => x.id === 'pact-blade'));
});

test('warlock (the Fiend, Pact of the Chain, no Find Familiar known): the imp is a real creature on the map; a new call replaces it', () => {
  // as Ranta in a played campaign: the patron is the Fiend, the boon the Chain, the form picked at level 3
  const f = fight('warlock', 4, { noFight: true, subclass: 'fiend', spells: ['Eldritch Blast', 'Hex'], choices: { 'pact-boon': 'chain', 'pact-chain': 'imp' } });
  const slots = JSON.stringify(f.hero().resources || {});
  const r = f.use('feat:pact-chain');
  assert.ok(r.ok, String(r.error));
  const mine = () => Object.values(f.table.state.characters).filter(c => c.owner === 'hero');
  assert.deepEqual(mine().map(c => [c.sheet.name, c.side, c.libraryId]), [['Imp', 'party', 'summon-imp']]);
  assert.ok(Object.values(f.table.state.scenes.s1.tokens).some(t => t.charId === mine()[0].id), 'a token on the map');
  assert.equal(JSON.stringify(f.hero().resources || {}), slots, 'a ritual: no pact slot spent');
  // another form for this call: the old familiar goes, one familiar at a time
  assert.ok(f.use('feat:pact-chain', [], { item: 'quasit' }).ok);
  assert.deepEqual(mine().map(c => c.sheet.name), ['Quasit']);
  assert.equal(f.hero().effects?.filter(e => e.spell === 'find familiar').length, 1);
  // a chain warlock who knows Find Familiar is offered the special forms on the spell too
  const k = fight('warlock', 3, { noFight: true, spells: ['Find Familiar'], choices: { 'pact-boon': 'chain', 'pact-chain': 'imp' } });
  const picks = entry(k, 'spell:find familiar')?.picks?.map(p => p.id) || [];
  assert.ok(['imp', 'pseudodragon', 'quasit', 'sprite', 'owl'].every(x => picks.includes(x)), picks.join(','));
});
