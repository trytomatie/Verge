// Rogue, PHB levels 4-12: Uncanny Dodge, second Expertise, Evasion, Reliable Talent, Supreme Sneak,
// Infiltration Expertise, Magical Ambush, Sneak Attack and Arcane Trickster scaling, and a full 1 -> 12
// level-up through the table for each archetype.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { toolsBonus } from '../../server/rules/classes/rogue.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const kobAttacks = (t: ReturnType<typeof fight>) => t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
const profs = (skills: string[], expertise: string[] = []): Sheet['profs'] => ({ skills, expertise, armor: [], weapons: [], tools: ['thieves-tools'] });
const rollEvents = (t: ReturnType<typeof fight>, label: RegExp) => t.events.filter(e => e.type === 'roll' && label.test((e as { label?: string }).label || '')) as unknown as { dice: number[]; total: number }[];
/** Zib becomes a level-1 wizard with Burning Hands (DC 10), for DEX saves against a half-damage spell. */
const zibCaster = (s: GameState) => Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', classId: 'wizard', level: 1, spells: ['Burning Hands'] });

test('rogue 4-12: features by level, texts in both languages', () => {
  const r = CLASSES.rogue;
  const lv = (id: string) => [...r.features, ...r.subclasses.flatMap(s => s.features)].find(f => f.id === id)?.level;
  assert.deepEqual(['uncanny-dodge', 'expertise-rogue', 'evasion', 'reliable-talent', 'supreme-sneak', 'infiltration-expertise', 'magical-ambush'].map(lv), [5, 6, 7, 11, 9, 9, 9]);
  for (const id of ['uncanny-dodge', 'expertise-rogue', 'evasion', 'reliable-talent', 'supreme-sneak', 'infiltration-expertise', 'magical-ambush']) {
    assert.ok(r.en[`hb.${id}.text`] && r.de[`hb.${id}.text`], id);
  }
  assert.deepEqual(Object.keys(r.en).sort(), Object.keys(r.de).sort());
  const { table } = fight('rogue', 12, { noFight: true });
  assert.match(hotbarOf(table.state, 'hero').entries.find(e => e.id === 'feat:sneak-attack')!.text!, /\+6d6/);
  assert.equal(hotbarOf(table.state, 'hero').entries.find(e => e.id === 'feat:uncanny-dodge')!.cost, 'reaction');
});

test('rogue 1 -> 12 through grantLevel + levelUp, for every archetype', () => {
  for (const sub of CLASSES.rogue.subclasses.map(s => s.id)) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('rogue') });
    assert.ok(r.ok, String(r.error));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 12) {
      const inp = autoLevel(c().sheet, c().sheet.level === 2 ? { subclass: sub } : {});
      const up = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.ok(up.ok, `${sub} -> ${c().sheet.level + 1}: ${up.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub);
    for (const f of ['Uncanny Dodge', 'Evasion', 'Reliable Talent']) assert.ok(sh.features.includes(f), `${sub}: ${f}`);
    const nine = { thief: 'Supreme Sneak', assassin: 'Infiltration Expertise', 'arcane-trickster': 'Magical Ambush' }[sub]!;
    assert.ok(sh.features.includes(nine), `${sub}: ${nine}`);
    assert.equal(sh.profs?.expertise?.length, 4, `${sub}: four expertise picks`);
    assert.equal(statsOf(c()).prof, 4);
    if (sub === 'arcane-trickster') {
      assert.deepEqual(statsOf(c()).slotsMax, [4, 3]); // third caster at 12: 2nd-level spells, 3rd at 13
      const at = CLASSES.rogue.subclasses.find(s => s.id === sub)!.spellcasting!;
      assert.equal(sh.spells.length, at.cantrips(12) + at.known!(12));
    }
    assert.ok(hotbarOf(table.state, id).entries.some(e => e.id === 'feat:uncanny-dodge'));
  }
});

test("second Expertise: thieves' tools picked at 6 counts double", () => {
  const { hero } = fight('rogue', 6, { noFight: true, choices: { expertise: ['stealth', 'perception'], 'expertise-rogue': ['thieves_tools', 'acrobatics'] } });
  assert.equal(toolsBonus(hero()), 3 + 3 * 2);
});

test('Uncanny Dodge: the AI halves a hit by itself and spends its reaction', () => {
  const t = fight('rogue', 5);
  const max = t.hero().sheet.hp.max;
  t.q.push(15, 4); // dagger 1d4+2 = 6
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, max - 3);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  assert.match(t.table.state.log.map(e => e.text).join('\n'), /Uncanny Dodge \(3 less\)/);
  t.q.push(15, 4); // reaction spent: the next hit lands in full
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, max - 9);
});

test('Uncanny Dodge: a player at the table is asked; yes gives half back', () => {
  const t = fight('rogue', 5, { mut: s => void (s.players.p1.online = true) });
  const max = t.hero().sheet.hp.max;
  assert.ok(t.use('feat:uncanny-dodge').error); // nothing to dodge yet
  t.q.push(15, 3); // 5 damage
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, max - 5);
  assert.equal(t.hero().ask?.feature, 'uncanny-dodge');
  t.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.equal(t.hero().sheet.hp.cur, max - 2); // takes 2 of 5
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
});

test('Uncanny Dodge: not below level 5, not against an attacker it cannot see', () => {
  const t = fight('rogue', 4);
  const max = t.hero().sheet.hp.max;
  t.q.push(15, 4);
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, max - 6);
  const u = fight('rogue', 5);
  u.ch(u.foe.char).conditions.push('invisible');
  u.q.push(15, 4, 4);
  kobAttacks(u);
  assert.equal(u.hero().sheet.hp.cur, u.hero().sheet.hp.max - 6);
});

test('Evasion: a DEX save for half takes nothing on a success and half on a failure', () => {
  const t = fight('rogue', 7, { noFight: true, mut: zibCaster });
  const max = t.hero().sheet.hp.max;
  t.q.push(3, 3, 3, 20); // 9 fire, the hero saves
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] }).ok);
  assert.equal(t.hero().sheet.hp.cur, max);
  t.table.act(DM, { type: 'rest', kind: 'long', chars: ['zib'] });
  t.q.push(3, 3, 3, 1); // fails: half instead of 9
  t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] });
  assert.equal(t.hero().sheet.hp.cur, max - 4);
  // a level-6 rogue has no Evasion: a failure takes it all
  const u = fight('rogue', 6, { noFight: true, mut: zibCaster });
  u.q.push(3, 3, 3, 1);
  u.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] });
  assert.equal(u.hero().sheet.hp.cur, u.hero().sheet.hp.max - 9);
});

test('Reliable Talent: a proficient check never counts a d20 under 10; others roll as usual', () => {
  const t = fight('rogue', 11, { subclass: 'thief', mut: s => void ((s.characters.hero.sheet.profs = profs(['sleight_of_hand'])), (s.scenes.s1.light = 'dim')) }); // dim: Hide works without cover
  t.q.push(2);
  assert.equal((t.use('feat:fast-hands-sleight').data as { sleightOfHand: number }).sleightOfHand, 10 + 3);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  t.q.push(2); // thieves' tools: proficient (rogue)
  assert.equal((t.use('feat:fast-hands-tools').data as { thievesTools: number }).thievesTools, 10 + toolsBonus(t.hero()));
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  t.q.push(2, 2); // Stealth: not proficient here (Supreme Sneak gives advantage: two dice)
  assert.equal((t.use('feat:cunning-hide').data as { stealth: number }).stealth, 2 + 3);
  // level 10: no Reliable Talent
  const u = fight('rogue', 10, { subclass: 'thief', mut: s => void (s.characters.hero.sheet.profs = profs(['sleight_of_hand'])) });
  u.q.push(2);
  assert.equal((u.use('feat:fast-hands-sleight').data as { sleightOfHand: number }).sleightOfHand, 2 + 3);
});

test('Supreme Sneak: Stealth with advantage after moving at most half the speed this turn', () => {
  const t = fight('rogue', 9, { subclass: 'thief', mut: s => void (s.scenes.s1.light = 'dim') }); // dim: Hide works without cover
  t.q.push(3, 17);
  assert.equal((t.use('feat:cunning-hide').data as { stealth: number }).stealth, 17 + 3);
  assert.equal(rollEvents(t, /Stealth/).at(-1)!.dice.length, 2);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  t.table.state.combat!.economy.hero.moved = 20; // more than half of 30 ft
  t.q.push(3, 17);
  assert.equal((t.use('feat:cunning-hide').data as { stealth: number }).stealth, 3 + 3);
  // an assassin doesn't have it
  const u = fight('rogue', 9, { subclass: 'assassin', mut: s => void (s.scenes.s1.light = 'dim') });
  u.q.push(3, 17);
  assert.equal((u.use('feat:cunning-hide').data as { stealth: number }).stealth, 3 + 3);
});

test('Infiltration Expertise: a free bar entry that logs the false identity for the DM', () => {
  const t = fight('rogue', 9, { subclass: 'assassin', noFight: true });
  assert.ok(t.use('feat:infiltration-expertise').ok);
  assert.match(t.table.state.log.at(-1)!.text, /false identity/);
});

test('Magical Ambush: saves against a hidden Arcane Trickster\'s spell have disadvantage', () => {
  const cast = (level: number) => {
    const t = fight('rogue', level, { subclass: 'arcane-trickster', spells: ['Mage Hand', 'Burning Hands'], mut: s => void Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 }) });
    t.hero().conditions.push('hidden');
    t.q.push(3, 3, 3, 15, 2); // 9 fire; the kobold's DEX save d20s
    assert.ok(t.use('spell:burning hands', [], { at: [3, 1] }).ok);
    return rollEvents(t, /DEX save/).at(-1)!;
  };
  const amb = cast(9);
  assert.deepEqual(amb.dice, [15, 2]);
  assert.equal(cast(8).dice.length, 1); // no Magical Ambush yet
});
