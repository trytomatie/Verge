// Feats (optional rule): data and texts, prerequisites, taking one at an ASI level (shared/feat-rules.ts via
// shared/create.ts), feat spells on the bar, the engine side (server/rules/feats.ts) and the MCP tools.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { autoLevel, starterBuild } from '../shared/builds.ts';
import { FEATURES } from '../shared/classes/index.ts';
import { applyLevel, buildSheet, levelOffer, validateLevel, type LevelInput } from '../shared/create.ts';
import { featOptions, featsOpen, preOk } from '../shared/feat-rules.ts';
import { FEAT_ACTIONS, FEATS, featOf } from '../shared/feats.ts';
import { buildEntries, hasFeature, hotbarOf } from '../shared/hotbar.ts';
import { maneuversOf, supDieOf, supLeft } from '../shared/classes/fighter.ts';
import { metaKnown, metaOptions, pointsLeft } from '../shared/classes/sorcerer.ts';
import { SPELLS, acOf, rangeOf } from '../shared/spells.ts';
import { de } from '../shared/i18n/de.ts';
import { en } from '../shared/i18n/en.ts';
import { english } from '../shared/i18n/index.ts';
import type { ClassId } from '../shared/classes/types.ts';
import type { Character, GameState, Sheet } from '../shared/types.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';
import { DM, P1, fight } from './classes/helper.ts';

/** A real sheet from the class's starter build, levelled with the default picks up to `level`. */
function pc(cls: ClassId, level: number, given: Record<string, unknown> = {}): Sheet {
  const sh = buildSheet(starterBuild(cls, given));
  while (sh.level < level) applyLevel(sh, autoLevel(sh), levelOffer(sh)!.avgHp);
  return sh;
}
const asChar = (sheet: Sheet): Character => ({ id: 'x', kind: 'pc', side: 'party', sheet, conditions: [] });

test('feats: every official feat, unique ids, English and German texts, bar entries named', () => {
  assert.equal(FEATS.filter(f => f.src === 'phb').length, 42);
  assert.equal(FEATS.filter(f => f.src === 'xge').length, 15);
  assert.equal(FEATS.filter(f => f.src === 'tce').length, 15);
  assert.equal(new Set(FEATS.map(f => f.id)).size, FEATS.length);
  for (const f of FEATS) for (const k of [`feat.${f.id}`, `feat.${f.id}.text`]) assert.ok(en[k] && de[k], `text ${k}`);
  for (const f of FEATS) for (const c of f.choices || []) assert.ok(en[`featc.${c.id}`] && de[`featc.${c.id}`], `choice ${c.id}`);
  for (const a of FEAT_ACTIONS) {
    assert.ok(en[`hb.${a.id}`] && en[`hb.${a.id}.text`] && de[`hb.${a.id}`], a.id);
    assert.ok(!FEATURES.some(f => f.id === a.id), `${a.id} clashes with a class feature`);
    assert.ok(featOf(a.feat), a.feat);
  }
});

test('feats: prerequisites (ability, armor, spellcasting, race)', () => {
  const fighter = pc('fighter', 3); // human fighter of the starter build, heavy armor
  const wizard = pc('wizard', 3);
  assert.ok(preOk(featOf('heavy-armor-master')!, fighter));
  assert.ok(!preOk(featOf('heavy-armor-master')!, wizard));
  assert.ok(preOk(featOf('war-caster')!, wizard));
  assert.ok(!preOk(featOf('war-caster')!, fighter));
  assert.ok(!preOk(featOf('metamagic-adept')!, fighter));
  wizard.abilities.cha = 12;
  assert.ok(!preOk(featOf('inspiring-leader')!, wizard));
  wizard.abilities.cha = 13;
  assert.ok(preOk(featOf('inspiring-leader')!, wizard));
  const race = (raceId: string, subrace?: string) => ({ ...fighter, raceId, subrace });
  assert.ok(preOk(featOf('elven-accuracy')!, race('elf', 'high-elf')));
  assert.ok(preOk(featOf('fey-teleportation')!, race('elf', 'high-elf')));
  assert.ok(!preOk(featOf('fey-teleportation')!, race('elf', 'wood-elf')));
  assert.ok(preOk(featOf('squat-nimbleness')!, race('gnome')), 'a Small race');
  assert.ok(!preOk(featOf('squat-nimbleness')!, race('human')));
  assert.ok(!featsOpen(race('human')).some(f => f.id === 'orcish-fury'));
});

test('feats: taken instead of the ASI at level 4; checks', () => {
  const sh = pc('fighter', 3);
  const base: LevelInput = autoLevel(sh);
  assert.equal(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }), null);
  assert.match(english(validateLevel(sh, { ...base, feat: { id: 'tough' } })!), /not both/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }, { noFeats: true })!), /switched off/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'war-caster' } })!), /prerequisite/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'athlete' } })!), /ability score/);
  const low = pc('fighter', 2);
  assert.match(english(validateLevel(low, { ...autoLevel(low), feat: { id: 'tough' } })!), /No Ability Score Improvement/);

  // Tough: twice the level now, +2 every level after
  const hp = sh.hp.max, avg = levelOffer(sh)!.avgHp;
  applyLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }, avg);
  assert.equal(sh.hp.max, hp + avg + 8);
  assert.deepEqual(sh.feats, [{ id: 'tough' }]);
  assert.match(english(validateLevel(sh, { ...autoLevel(sh), feat: { id: 'tough' } })!), /No Ability|already taken/);
  const avg5 = levelOffer(sh)!.avgHp;
  const st = pc('fighter', 4);
  assert.equal(avg5, levelOffer(st)!.avgHp + 2);
});

test('feats: half-feats and proficiencies (Resilient, Skill Expert, Weapon Master, armor)', () => {
  const sh = pc('rogue', 3);
  const wis = sh.abilities.wis;
  applyLevel(sh, { ...autoLevel(sh), asi: undefined, feat: { id: 'resilient', ab: 'wis' } }, 5);
  assert.equal(sh.abilities.wis, wis + 1);
  assert.ok(sh.saveProf.includes('wis'));
  assert.equal(sh.saves.wis, Math.floor((wis + 1 - 10) / 2) + 2);

  const w = pc('wizard', 3);
  const skill = featOptions(featOf('skill-expert')!.choices![0], w)[0];
  const f = { id: 'skill-expert', ab: 'int' as const, picks: { skill: [skill], expertise: [skill] } };
  assert.equal(validateLevel(w, autoLevel(w, { feat: f })), null);
  assert.match(english(validateLevel(w, autoLevel(w, { feat: { ...f, picks: { skill: [skill], expertise: ['athletics'] } } }))!), /athletics|Athletics/);
  applyLevel(w, autoLevel(w, { feat: f }), 4);
  assert.ok(w.profs!.skills.includes(skill) && w.profs!.expertise!.includes(skill));

  const m = pc('wizard', 3);
  applyLevel(m, autoLevel(m, { feat: { id: 'moderately-armored', ab: 'dex' } }), 4);
  assert.ok(m.profs!.armor.includes('medium') && m.profs!.armor.includes('shields'));
});

test('feats: Magic Initiate spells on the bar without slots (cantrips at will, the spell once a day)', () => {
  const sh = pc('fighter', 3);
  const feat = { id: 'magic-initiate', picks: { class: ['wizard'], cantrips: ['fire bolt', 'light'], spell: ['magic missile'] } };
  assert.equal(validateLevel(sh, { ...autoLevel(sh), asi: undefined, feat }), null);
  assert.match(english(validateLevel(sh, { ...autoLevel(sh), asi: undefined, feat: { ...feat, picks: { ...feat.picks, spell: ['cure wounds'] } } })!), /cure wounds/);
  applyLevel(sh, { ...autoLevel(sh), asi: undefined, feat }, 6);
  const bar = buildEntries(asChar(sh));
  const mm = bar.find(e => e.id === 'spell:magic missile')!;
  assert.ok(mm.innate && !mm.disabled);
  assert.deepEqual(mm.uses, { left: 1, max: 1 });
  assert.ok(bar.find(e => e.id === 'spell:fire bolt')?.innate);
});

test('feats engine: Alert adds 5 to initiative; Great Weapon Master toggles -5 / +10', () => {
  const t = fight('fighter', 4, { noFight: true, attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  t.hero().sheet.feats = [{ id: 'alert' }, { id: 'great-weapon-master' }];
  t.q.push(10, 1, 1);
  t.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', t.foe.token] });
  const init = t.events.find(e => e.type === 'roll' && (e as any).label === 'Initiative' && (e as any).who === t.hero().sheet.name) as any;
  assert.match(init.expr, /\+5/);
  assert.equal(t.table.state.combat!.order[0].tokenId, 'th');
  const t2 = fight('fighter', 4, { attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  t2.hero().sheet.feats = [{ id: 'great-weapon-master' }];
  const r = t2.use('feat:feat-gwm');
  assert.ok(!('error' in r) || !r.error, JSON.stringify(r));
  assert.ok(t2.hero().conditions.includes('power'));
  t2.q.push(15, 3, 3);
  t2.use('w:0', [t2.foe.token]);
  const rolls = t2.events.filter(e => e.type === 'roll') as any[];
  assert.match(rolls.at(-2).expr, /-5/);
  assert.match(rolls.at(-1).expr, /\+10/);
});

test('feats engine: Lucky gives advantage once; Heavy Armor Master takes 3 off; Elemental Adept ignores resistance', () => {
  const t = fight('fighter', 4);
  t.hero().sheet.feats = [{ id: 'lucky' }];
  t.use('feat:feat-lucky');
  assert.ok(t.hero().conditions.includes('lucky'));
  assert.equal(t.hero().resources!['feat-lucky'], 1);
  t.q.push(2, 15, 4);
  t.use('w:0', [t.foe.token]);
  assert.ok(!t.hero().conditions.includes('lucky'));
  const atk = t.events.filter(e => e.type === 'roll').at(-2) as any;
  assert.equal(atk.dice.length, 2, 'two d20s');

  // a kobold's hit on the hero in heavy armor: 3 less with Heavy Armor Master
  const hitHero = (feat: boolean) => {
    const h = fight('fighter', 4);
    if (feat) h.hero().sheet.feats = [{ id: 'heavy-armor-master', ab: 'str' }];
    h.hero().sheet.inventory = ['Chain mail'];
    h.hero().sheet.equip = { body: 'Chain mail' };
    const hp = h.hero().sheet.hp.cur;
    h.q.push(15, 4);
    h.table.act(DM, { type: 'use', char: h.foe.char, action: 'w:0', targets: ['th'] });
    return hp - h.hero().sheet.hp.cur;
  };
  const plain = hitHero(false);
  assert.ok(plain > 3, `kobold hit for ${plain}`);
  assert.equal(hitHero(true), plain - 3);

  // fire bolt on a fire-resistant kobold: halved, unless the caster is a fire Elemental Adept
  const burn = (feat: boolean, resist = true) => {
    const e = fight('wizard', 4, { spells: ['Fire Bolt'] });
    if (feat) e.hero().sheet.feats = [{ id: 'elemental-adept', picks: { element: ['fire'] } }];
    if (resist) e.ch(e.foe.char).sheet.resist = ['fire'];
    const hp = e.ch(e.foe.char).sheet.hp.cur;
    e.q.push(18, 8);
    e.use('spell:fire bolt', [e.foe.token]);
    return hp - e.ch(e.foe.char).sheet.hp.cur;
  };
  const full = burn(false, false);
  assert.ok(full >= 2);
  assert.equal(burn(false), Math.floor(full / 2));
  assert.equal(burn(true), full);
});

type Fight = ReturnType<typeof fight>;
const logOf = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
/** The kobold attacks `target` (default the hero) with its dagger (+4, 1d4+2). */
const kobAttacks = (f: Fight, target = 'th') => f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: [target] });
const online = (s: GameState) => void (s.players.p1.online = true);

test('feat reactions: Defensive Duelist turns a melee hit into a miss (NPC/AI at once, a player is asked after the hit)', () => {
  const t = fight('rogue', 4);
  t.hero().sheet.feats = [{ id: 'defensive-duelist' }];
  const ac = acOf(t.hero()), hp = t.hero().sheet.hp.cur;
  t.q.push(ac + 1 - 4); // the dagger hits by 1: +2 proficiency on AC makes it miss
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, hp);
  assert.match(logOf(t), new RegExp(`Defensive Duelist: .* raises their AC to ${ac + 2}`));
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  // a hit by more than the proficiency bonus: nothing to do
  const big = fight('rogue', 4);
  big.hero().sheet.feats = [{ id: 'defensive-duelist' }];
  big.q.push(19, 2);
  kobAttacks(big);
  assert.equal(big.table.state.combat!.economy.hero.reaction, true);
  // an online player: asked after the hit, a yes gives the damage back
  const p = fight('rogue', 4, { mut: online });
  p.hero().sheet.feats = [{ id: 'defensive-duelist' }];
  p.q.push(ac + 1 - 4, 2);
  kobAttacks(p);
  assert.equal(p.hero().sheet.hp.cur, hp - 4);
  assert.equal(p.hero().ask?.feature, 'feat-duelist');
  assert.ok(p.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.equal(p.hero().sheet.hp.cur, hp);
  assert.equal(p.table.state.combat!.economy.hero.reaction, false);
});

test('feat reactions: Second Chance makes the attacker roll again, once per fight; Bountiful Luck rerolls a friend\'s 1', () => {
  const t = fight('fighter', 4);
  t.hero().sheet.feats = [{ id: 'second-chance', ab: 'dex' }];
  const hp = t.hero().sheet.hp.cur;
  t.q.push(18, 2); // hits, Second Chance: 2 misses
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, hp);
  assert.match(logOf(t), /Second Chance: Kobold must roll again: 6 vs AC \d+, miss/);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'reaction' });
  t.q.push(18, 2);
  kobAttacks(t); // used up for this fight
  assert.ok(t.hero().sheet.hp.cur < hp);
  // an online player is asked; the reroll misses: the damage comes back
  const p = fight('fighter', 4, { mut: online });
  p.hero().sheet.feats = [{ id: 'second-chance', ab: 'dex' }];
  p.q.push(18, 2);
  kobAttacks(p);
  assert.equal(p.hero().ask?.feature, 'feat-second-chance');
  p.q.push(1);
  assert.ok(p.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.equal(p.hero().sheet.hp.cur, hp);
  assert.equal(p.hero().resources!['feat-second-chance'], 1);

  // Bountiful Luck: Zib (a halfling friend within 30 ft) lets the hero roll a 1 again, attack and save
  const b = fight('fighter', 4);
  b.ch('zib').sheet.feats = [{ id: 'bountiful-luck' }];
  b.q.push(1, 15);
  b.use('w:0', [b.foe.token]);
  assert.match(logOf(b), /Bountiful Luck: Zib lets .* roll the 1 again/);
  assert.match(logOf(b), /Longsword -> Kobold: \d+, hit/);
  assert.equal(b.table.state.combat!.economy.zib.reaction, false);
  const sv = fight('fighter', 4);
  sv.ch('zib').sheet.feats = [{ id: 'bountiful-luck' }];
  sv.ch(sv.foe.char).effects = [{ id: 'e1', spell: 'hold person', slot: 2, left: 10, targets: ['hero'], conds: ['paralyzed'], save: { ab: 'wis', dc: 15 } }];
  sv.q.push(1, 18);
  sv.table.act(P1, { type: 'nextTurn' }); // the hero's repeat save at the end of its turn
  assert.match(logOf(sv), /WIS save 18 vs DC 15, saved/);
});

test('feat reactions: Mage Slayer strikes a caster next to it and has advantage on that spell\'s save', () => {
  const t = fight('fighter', 4);
  t.hero().sheet.feats = [{ id: 'mage-slayer' }];
  t.ch(t.foe.char).sheet.spells = ['Sacred Flame'];
  t.table.act(DM, { type: 'use', char: t.foe.char, action: 'spell:sacred flame', targets: ['th'] });
  const save = t.events.find(e => e.type === 'roll' && (e as any).label === 'DEX save') as any;
  assert.equal(save?.dice.length, 2, 'advantage on the DEX save');
  assert.match(logOf(t), /Mage Slayer: .* strikes at Kobold/);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  // an online player is asked; yes attacks
  const p = fight('fighter', 4, { mut: online });
  p.hero().sheet.feats = [{ id: 'mage-slayer' }];
  p.ch(p.foe.char).sheet.spells = ['Fire Bolt'];
  p.table.act(DM, { type: 'use', char: p.foe.char, action: 'spell:fire bolt', targets: ['tz'] });
  assert.equal(p.hero().ask?.feature, 'feat-mage-slayer');
  assert.ok(p.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.match(logOf(p), /Longsword -> Kobold/);
  assert.equal(p.table.state.combat!.economy.hero.reaction, false);
});

test('feat reactions: Sentinel strikes a creature next to it that attacks someone else', () => {
  const t = fight('fighter', 4);
  t.hero().sheet.feats = [{ id: 'sentinel' }];
  kobAttacks(t, 'tz');
  assert.match(logOf(t), /Sentinel: .* strikes at Kobold for attacking someone else/);
  assert.match(logOf(t), /Longsword -> Kobold/);
  // not when it attacks the Sentinel itself
  const me = fight('fighter', 4);
  me.hero().sheet.feats = [{ id: 'sentinel' }];
  kobAttacks(me);
  assert.equal(me.table.state.combat!.economy.hero.reaction, true);
  // a player is asked
  const p = fight('fighter', 4, { mut: online });
  p.hero().sheet.feats = [{ id: 'sentinel' }];
  kobAttacks(p, 'tz');
  assert.equal(p.hero().ask?.feature, 'feat-sentinel');
  assert.ok(p.table.act(P1, { type: 'react', char: 'hero', use: true }).ok);
  assert.match(logOf(p), /Longsword -> Kobold/);
  assert.match(p.table.act(P1, { type: 'use', char: 'hero', action: 'feat:feat-sentinel', targets: [p.foe.token] }).error!, /reaction|Nothing to react/i);
});

test('feats: Great Weapon Master\'s bonus attack after a crit; Polearm Master\'s attack when a creature enters the reach', () => {
  const t = fight('fighter', 4, { attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  t.hero().sheet.feats = [{ id: 'great-weapon-master' }];
  t.ch(t.foe.char).sheet.hp = { cur: 60, max: 60, temp: 0 };
  assert.match(t.use('feat:feat-gwm-strike', [t.foe.token]).error!, /critical hit or a kill/);
  t.q.push(20);
  t.use('w:0', [t.foe.token]);
  assert.match(logOf(t), /may make a bonus attack \(Great Weapon Master\)/);
  assert.ok(t.use('feat:feat-gwm-strike', [t.foe.token]).ok);
  assert.equal(t.table.state.combat!.economy.hero.bonus, false);
  assert.match(t.use('feat:feat-gwm-strike', [t.foe.token]).error!, /Bonus action|critical hit/i);

  const glaive = (feat: boolean) => {
    const f = fight('fighter', 4, { attacks: [{ name: 'Glaive', bonus: 5, damage: '1d10+3 slashing' }] });
    if (feat) f.hero().sheet.feats = [{ id: 'polearm-master' }];
    f.table.state.scenes.s1.tokens[f.foe.token].x = 6;
    f.table.act(P1, { type: 'nextTurn' }); // the kobold's turn
    f.table.act(DM, { type: 'move', token: f.foe.token, x: 3, y: 1 });
    return f;
  };
  const pam = glaive(true);
  assert.equal(pam.table.state.combat!.economy.hero.reaction, false);
  assert.ok(pam.table.state.log.some(e => e.key === 'log.oaAttack'));
  assert.equal(pam.table.state.scenes.s1.tokens[pam.foe.token].x, 3);
  assert.equal(glaive(false).table.state.combat!.economy.hero.reaction, true);
});

test('feats: Elemental Adept treats 1s on its element\'s damage dice as 2s', () => {
  const burn = (feat: boolean) => {
    const e = fight('wizard', 4, { spells: ['Fire Bolt'] });
    if (feat) e.hero().sheet.feats = [{ id: 'elemental-adept', picks: { element: ['fire'] } }];
    e.table.state.scenes.s1.tokens.th.x = 5; // no disadvantage for casting next to the kobold
    e.q.push(18, 1);
    e.use('spell:fire bolt', [e.foe.token]);
    return (e.events.filter(x => x.type === 'roll' && /damage/.test((x as any).label)).at(-1) as any).total;
  };
  assert.equal(burn(false), 1);
  assert.equal(burn(true), 2);
});

test('adept feats: Fighting Initiate\'s style works for any class; class options already known are not offered', () => {
  // a paladin (no Archery of its own) with Archery from the feat: +2 on the longbow
  const p = fight('paladin', 4, { attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+2 piercing', range: '150/600 ft' }] });
  p.hero().sheet.feats = [{ id: 'fighting-initiate', picks: { style: ['archery'] } }];
  p.table.state.scenes.s1.tokens.th.x = 6;
  p.use('w:0', [p.foe.token]);
  assert.match((p.events.filter(e => e.type === 'roll').at(-2) as any).expr, /\+5\+2/);
  // Defense: +1 AC in armor for a wizard too
  const w = asChar(pc('wizard', 4));
  w.sheet.inventory = ['Chain mail'];
  const ac = acOf(w);
  w.sheet.feats = [{ id: 'fighting-initiate', picks: { style: ['defense'] } }];
  assert.equal(acOf(w), ac + 1);
  // a fighter's own style, a sorcerer's Metamagic aren't offered again
  const f = pc('fighter', 4, { picks: { 'fighting-style': ['defense'] } });
  const style = String(f.choices!['fighting-style']);
  assert.ok(!featOptions(featOf('fighting-initiate')!.choices![0], f).includes(style));
  const s = pc('sorcerer', 4);
  const known = [s.choices!.metamagic].flat() as string[];
  assert.ok(known.length && known.every(m => !featOptions(featOf('metamagic-adept')!.choices![0], s).includes(m)));
});

test('adept feats: Martial Adept\'s maneuvers and d6 for any class; one more die for a Battle Master', () => {
  const r = fight('rogue', 4);
  r.hero().sheet.feats = [{ id: 'martial-adept', picks: { maneuvers: ['trip-attack', 'parry'] } }];
  const trip = () => hotbarOf(r.table.state, 'hero').entries.find(e => e.id === 'feat:trip-attack');
  assert.deepEqual(trip()?.uses, { left: 1, max: 1 });
  assert.ok(hotbarOf(r.table.state, 'hero').entries.some(e => e.id === 'feat:parry'));
  assert.ok(r.use('feat:trip-attack').ok);
  r.ch(r.foe.char).sheet.hp = { cur: 60, max: 60, temp: 0 }; // survives the hit, so the trip matters
  r.use('w:0', [r.foe.token]); // the middle of each die: a hit, the kobold's STR save (10) fails
  assert.ok(r.ch(r.foe.char).conditions.includes('prone'));
  assert.equal(supLeft(r.hero()), 0);
  assert.equal(trip()?.uses?.left, 0);
  // a Battle Master: 4 dice + 1
  const bm = asChar(pc('fighter', 4));
  bm.sheet.subclass = 'battle-master';
  bm.sheet.feats = [{ id: 'martial-adept', picks: { maneuvers: ['rally', 'riposte'] } }];
  assert.equal(supLeft(bm), 5);
  assert.equal(supDieOf(bm), 'd8');
  assert.ok(maneuversOf(bm).includes('rally'));
});

test('adept feats: Metamagic Adept gives any caster two options and 2 sorcery points; Eldritch Adept an invocation', () => {
  const w = fight('wizard', 4, { spells: ['Fire Bolt'] });
  w.hero().sheet.feats = [{ id: 'metamagic-adept', picks: { metamagic: ['quickened', 'distant'] } }];
  assert.deepEqual(metaKnown(w.hero()), ['quickened', 'distant']);
  assert.equal(pointsLeft(w.hero()), 2);
  assert.ok(metaOptions(w.hero(), SPELLS['fire bolt']).some(o => o.id === 'quickened' && o.ok));
  assert.ok(w.use('spell:fire bolt', [w.foe.token], { meta: ['quickened'] }).ok);
  const eco = w.table.state.combat!.economy.hero;
  assert.deepEqual([eco.action, eco.bonus], [true, false]);
  assert.equal(pointsLeft(w.hero()), 0);
  // a sorcerer's own pool grows by 2
  const s = asChar(pc('sorcerer', 4));
  const before = pointsLeft(s);
  s.sheet.feats = [{ id: 'metamagic-adept', picks: { metamagic: ['careful', 'extended'] } }];
  assert.equal(pointsLeft(s), before + 2);
  // Eldritch Adept: Eldritch Spear on a wizard's Eldritch Blast, Agonizing Blast as a feature
  const e = asChar(pc('wizard', 4));
  e.sheet.feats = [{ id: 'eldritch-adept', picks: { invocation: ['eldritch-spear'] } }];
  assert.equal(rangeOf(e, 'eldritch blast'), 300);
  e.sheet.feats = [{ id: 'eldritch-adept', picks: { invocation: ['agonizing-blast'] } }];
  assert.ok(hasFeature(e, 'inv-agonizing-blast'));
  assert.ok(!hasFeature(e, 'inv-eldritch-spear'));
});

test('feats MCP: grant_level and create_pc take a feat', async () => {
  const hub = createHub();
  const table = createTable(makeState(), { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  try {
    let out = await call('create_pc', { cls: 'fighter', name: 'Brakka', level: 4, feat: 'Great Weapon Master' });
    assert.match(out, /feat Great Weapon Master/);
    const b = Object.values(table.state.characters).find(c => c.sheet.name === 'Brakka')!;
    assert.deepEqual(b.sheet.feats?.map(f => f.id), ['great-weapon-master']);
    assert.ok(buildEntries(b).some(e => e.id === 'feat:feat-gwm'));
    out = await call('grant_level', { char: 'Brakka', n: 2, feat: 'elemental adept' });
    assert.match(out, /prerequisite/);
    out = await call('grant_level', { char: 'Brakka', n: 2, feat: 'resilient', feat_ability: 'wis' });
    assert.match(out, /feat Resilient \(WIS\+1\)/);
    assert.ok(b.sheet.saveProf.includes('wis'));
    assert.match(await call('create_pc', { cls: 'wizard', feat: 'lucky' }), /level/);
    table.act(DM, { type: 'settings', patch: { feats: false } });
    assert.match(await call('grant_level', { char: 'Brakka', feat: 'lucky' }), /switched off/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
