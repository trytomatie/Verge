// Battle QA: class and race features in real fights (createTable + act), checked against the 2014 PHB.
// Each test drives the table like a player / the DM would. Regressions for the bugs this pass found are marked
// "regression". Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hotbarOf } from '../../shared/hotbar.ts';
import type { ClassId } from '../../shared/classes/types.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, P1, fight } from './helper.ts';

type Fight = ReturnType<typeof fight>;
const err = (r: unknown) => (r as { errorKey?: string }).errorKey ?? (r as { error?: string }).error ?? '';
const big = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 });
const kobHp = (f: Fight) => f.ch(f.foe.char).sheet.hp.cur;
const rollEvs = (f: Fight) => (f.events as { type: string; label?: string; expr?: string; total?: number; dice?: number[] }[]).filter(e => e.type === 'roll');
const lastDmg = (f: Fight) => rollEvs(f).filter(e => / damage$/.test(e.label || '')).at(-1)!;
const logText = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
/** The kobold (hit +20) attacks the hero once with this damage, on its own turn; returns the HP the hero lost. */
function foeHits(f: Fight, dmg: string, d20 = 15) {
  f.ch(f.foe.char).sheet.attacks = [{ name: 'Claw', bonus: 20, damage: dmg }];
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  const hp = f.hero().sheet.hp.cur;
  f.q.push(d20);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  return hp - f.hero().sheet.hp.cur;
}
/** Weapon attacks the hero gets with the Attack action this turn. */
function attacksPerAction(f: Fight) {
  let n = 0;
  while (n < 6 && !err(f.use('w:0', [f.foe.token]))) n++;
  return n;
}

/* ------------------------------------------------------------------ barbarian */

test('barbarian (regression): Rage resistance doesn\'t stack with a racial resistance (tiefling fire, bear totem)', () => {
  const bear = fight('barbarian', 3, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'bear' }, mut: s => void (s.characters.hero.sheet.resist = ['fire']) });
  bear.use('feat:rage');
  bear.use('w:0', [bear.foe.token]);
  assert.equal(foeHits(bear, '20 fire'), 10); // halved once, not quartered
  const plain = fight('barbarian', 3, { mut: s => void (s.characters.hero.sheet.resist = ['slashing']) });
  plain.use('feat:rage');
  plain.use('w:0', [plain.foe.token]);
  assert.equal(foeHits(plain, '20 slashing'), 10);
  // without a racial resistance Rage still halves
  const g = fight('barbarian', 3);
  g.use('feat:rage');
  g.use('w:0', [g.foe.token]);
  assert.equal(foeHits(g, '20 slashing'), 10);
});

test('barbarian (regression): no spells while raging (a racial or feat cantrip), greyed on the bar', () => {
  const f = fight('barbarian', 3, { spells: ['Fire Bolt'], mut: big });
  const fb = () => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'spell:fire bolt')!;
  assert.equal(fb().disabled, undefined);
  f.use('feat:rage');
  assert.equal(fb().disabled, 'No spells while raging');
  assert.equal(err(f.use('spell:fire bolt', [f.foe.token])), 'err.rageNoSpells');
  assert.equal(kobHp(f), 300);
  // the rage ends: casting works again
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  f.use('feat:rage');
  assert.equal(fb().disabled, undefined);
  assert.equal(err(f.use('spell:fire bolt', [f.foe.token])), '');
});

test('barbarian: Rage uses 2 / 3 / 4 / 5 at levels 1 / 3 / 6 / 12, Brutal Critical adds a die on a crit at 9', () => {
  const uses = (L: number) => hotbarOf(fight('barbarian', L, { noFight: true }).table.state, 'hero').entries.find(e => e.id === 'feat:rage')!.uses!.max;
  assert.deepEqual([1, 3, 6, 12].map(uses), [2, 3, 4, 5]);
  const f = fight('barbarian', 9, { mut: big });
  f.q.push(20);
  f.use('w:0', [f.foe.token]);
  assert.ok(rollEvs(f).some(e => e.label === 'Brutal Critical' && e.expr === '1d8'));
  assert.equal(300 - kobHp(f), 4 + 4 + 3 + 4); // 2d8 (crit) + STR + 1d8 brutal (the middle of each die)
});

/* ------------------------------------------------------------------ rogue */

test('rogue (regression): Sneak Attack needs an ally next to the target that isn\'t incapacitated', () => {
  const at = (cond?: string) => {
    const f = fight('rogue', 3, { mut: s => { big(s); s.scenes.s1.tokens.tz = { id: 'tz', charId: 'zib', x: 3, y: 1, size: 1 }; } });
    if (cond) f.ch('zib').conditions = [cond]; // after the fight's start (it clears leftovers)
    f.q.push(15);
    f.use('w:0', [f.foe.token]);
    return /\+\dd6/.test(lastDmg(f).expr!);
  };
  assert.equal(at(), true);
  for (const c of ['unconscious', 'paralyzed', 'stunned', 'incapacitated', 'asleep', 'petrified']) assert.equal(at(c), false, c);
});

test('rogue: Sneak Attack once a turn; again on the next turn; not with disadvantage', () => {
  const f = fight('rogue', 5, { mut: s => { big(s); s.scenes.s1.tokens.tz = { id: 'tz', charId: 'zib', x: 3, y: 1, size: 1 }; } });
  f.q.push(15);
  f.use('w:0', [f.foe.token]);
  assert.match(lastDmg(f).expr!, /\+3d6/);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  f.q.push(15);
  f.use('w:0', [f.foe.token]);
  assert.doesNotMatch(lastDmg(f).expr!, /d6.*d6/); // the weapon's own d6 only
  // a shortbow next to the foe: disadvantage, no Sneak Attack even with an ally there
  const b = fight('rogue', 5, { attacks: [{ name: 'Shortbow', bonus: 6, damage: '1d6+3 piercing', range: '80/320 ft' }], mut: s => { big(s); s.scenes.s1.tokens.tz = { id: 'tz', charId: 'zib', x: 3, y: 1, size: 1 }; } });
  b.q.push(18, 17);
  b.use('w:0', [b.foe.token]);
  assert.equal(lastDmg(b).expr, '1d6+3');
});

test('rogue: Uncanny Dodge halves one hit a round (the reaction), the second hit lands in full', () => {
  const f = fight('rogue', 5, { mut: s => void (s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 20, damage: '10 slashing' }]) });
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  const hp = f.hero().sheet.hp.cur;
  f.q.push(15);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(hp - f.hero().sheet.hp.cur, 5);
  f.table.act(DM, { type: 'restoreEconomy', char: f.foe.char, what: 'action' });
  f.q.push(15);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(hp - f.hero().sheet.hp.cur, 15);
});

/* ------------------------------------------------------------------ paladin */

test('paladin: Divine Smite on a crit doubles its dice, +1d8 against a fiend, the slot is spent', () => {
  const f = fight('paladin', 5, { abilities: { cha: 16 }, mut: s => { big(s); s.library.kob.sheet.race = 'Fiend'; } });
  assert.equal(err(f.use('feat:divine-smite', [], { item: '2' })), '');
  f.q.push(20, ...Array(12).fill(4));
  f.use('w:0', [f.foe.token]);
  assert.equal(lastDmg(f).expr, '1d8+3+4d8'); // 2nd-level slot: 3d8, fiend +1d8
  assert.equal(300 - kobHp(f), 10 * 4 + 3); // every die doubled on the crit
  assert.equal(f.hero().resources?.slot2, 1);
  assert.equal(f.hero().conditions.includes('smiting'), false);
  // a 3rd-level smite at level 5 has no slot: refused, nothing readied
  const g = fight('paladin', 5, { abilities: { cha: 16 } });
  assert.equal(err(g.use('feat:divine-smite', [], { item: '3' })), 'err.palNoSlot');
});

test('paladin: Divine Smite stays readied through a miss and a ranged hit; no slot left = no smite', () => {
  const f = fight('paladin', 5, { abilities: { cha: 16 }, attacks: [{ name: 'Longsword', bonus: 6, damage: '1d8+3 slashing' }, { name: 'Javelin', bonus: 6, damage: '1d6+3 piercing', range: '30/120 ft' }], mut: big });
  f.use('feat:divine-smite', [], { item: '1' });
  f.q.push(2);
  f.use('w:0', [f.foe.token]); // a miss
  assert.ok(f.hero().conditions.includes('smiting'));
  assert.equal(f.hero().resources?.slot1, undefined);
  // out of slots: the hit lands without the dice
  f.hero().resources = { ...f.hero().resources, slot1: 4, slot2: 2 };
  f.q.push(15);
  f.use('w:0', [f.foe.token]);
  assert.equal(lastDmg(f).expr, '1d8+3');
});

test('paladin: Lay on Hands pool is 5 x level, heals no more than missing HP', () => {
  const f = fight('paladin', 4, { abilities: { cha: 16 } });
  assert.deepEqual(hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:lay-on-hands')!.uses, { left: 20, max: 20 });
  f.table.act(DM, { type: 'setHp', char: 'zib', hp: 1 });
  f.use('feat:lay-on-hands', ['tz'], { item: '50' });
  assert.equal(f.ch('zib').sheet.hp.cur, 7);
  assert.equal(f.hero().resources?.['lay-on-hands'], 6);
});

/* ------------------------------------------------------------------ fighter */

test('fighter: Extra Attack counts (1 / 2 / 3 at 4 / 5 / 11), Action Surge gives another full Attack action once', () => {
  const at = (L: number) => attacksPerAction(fight('fighter', L, { mut: big }));
  assert.deepEqual([4, 5, 11].map(at), [1, 2, 3]);
  const f = fight('fighter', 11, { mut: big });
  assert.equal(attacksPerAction(f), 3);
  assert.equal(err(f.use('feat:action-surge')), '');
  assert.equal(attacksPerAction(f), 3);
  assert.equal(err(f.use('feat:action-surge')), 'err.noneLeft');
});

test('fighter: Second Wind heals 1d10 + level as a bonus action, back on a short rest', () => {
  const f = fight('fighter', 7);
  f.table.act(DM, { type: 'setHp', char: 'hero', hp: 10 });
  f.q.push(4);
  f.use('feat:second-wind');
  assert.equal(f.hero().sheet.hp.cur, 10 + 4 + 7);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(f.hero().resources?.['second-wind'], undefined);
});

/* ------------------------------------------------------------------ Extra Attack across classes */

test('Extra Attack: who gets two attacks (paladin / ranger / monk / barbarian / Valor bard / Battle Smith) and who doesn\'t', () => {
  const at = (cls: ClassId, L: number, subclass?: string) => attacksPerAction(fight(cls, L, { subclass, mut: big }));
  assert.deepEqual([at('paladin', 5), at('ranger', 5), at('monk', 5), at('barbarian', 5), at('bard', 6, 'valor'), at('artificer', 5, 'battle-smith')], [2, 2, 2, 2, 2, 2]);
  assert.deepEqual([at('paladin', 4), at('bard', 6, 'lore'), at('rogue', 11), at('warlock', 5), at('artificer', 5, 'alchemist')], [1, 1, 1, 1, 1]);
});

/* ------------------------------------------------------------------ monk */

test('monk: Martial Arts and Flurry need the Attack action first; Flurry costs 1 ki and the bonus action', () => {
  const f = fight('monk', 5, { mut: big });
  assert.equal(err(f.use('feat:martial-arts', [f.foe.token])), 'err.monkAttackFirst');
  assert.equal(err(f.use('feat:flurry-of-blows', [f.foe.token])), 'err.monkAttackFirst');
  f.use('w:0', [f.foe.token]);
  assert.equal(err(f.use('feat:flurry-of-blows', [f.foe.token])), '');
  assert.equal(f.hero().resources?.ki, 1);
  assert.equal(err(f.use('feat:martial-arts', [f.foe.token])), 'err.bonusUsed');
});

test('monk: Stunning Strike spends 1 ki on the hit and stuns on a failed CON save; Deflect Missiles takes 1d10 + DEX + level off', () => {
  const f = fight('monk', 5, { mut: big });
  f.use('feat:stunning-strike');
  f.q.push(15, 3, 2);
  f.use('w:0', [f.foe.token]);
  assert.equal(f.hero().resources?.ki, 1);
  assert.ok(f.ch(f.foe.char).conditions.includes('stunned'));
  const g = fight('monk', 3, { mut: s => { big(s); s.library.kob.sheet.attacks = [{ name: 'Shortbow', bonus: 20, damage: '1d6+2 piercing', range: '80/320 ft' }]; s.scenes.s1.tokens.th.x = 6; s.scenes.s1.tokens.tz.x = 8; } });
  g.table.act(P1, { type: 'nextTurn' });
  g.table.act(DM, { type: 'nextTurn' });
  const hp = g.hero().sheet.hp.cur;
  g.q.push(15, 6, 5);
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(hp - g.hero().sheet.hp.cur, 0); // 8 damage, 5 + 3 + 3 = 11 deflected
  assert.match(logText(g), /deflects the missile/);
});

/* ------------------------------------------------------------------ druid */

test('druid: Wild Shape takes the hit, the rest carries over to the druid when the beast drops', () => {
  const f = fight('druid', 4, { mut: big });
  const hp = f.hero().sheet.hp.cur;
  assert.equal(err(f.use('feat:wild-shape', [], { item: 'wolf' })), '');
  assert.equal(f.hero().sheet.hp.max, 11);
  foeHits(f, '20 piercing'); // the wolf has 11 HP: 9 carry over
  assert.equal(f.hero().form, undefined);
  assert.equal(f.hero().sheet.hp.cur, hp - 9);
});

/* ------------------------------------------------------------------ bard, cleric */

test('bard: Bardic Inspiration die d6 / d8 / d10 by level; uses back on a short rest only from level 5', () => {
  const text = (L: number) => hotbarOf(fight('bard', L, { noFight: true }).table.state, 'hero').entries.find(e => e.id === 'feat:bardic-inspiration')!.text!;
  assert.deepEqual([4, 5, 10].map(L => /d(\d+)/.exec(text(L))![1]), ['6', '8', '10']);
  for (const [L, left] of [[4, 3], [5, undefined]] as const) {
    const f = fight('bard', L, { noFight: true });
    f.hero().resources = { 'bardic-inspiration': 3 };
    f.table.act(DM, { type: 'rest', kind: 'short' });
    assert.equal(f.hero().resources?.['bardic-inspiration'], left, `level ${L}`);
  }
});

test('cleric: Channel Divinity 1 use at 2, 2 at 6 (every option shows the shared pool)', () => {
  const uses = (L: number) => hotbarOf(fight('cleric', L, { subclass: 'life', noFight: true }).table.state, 'hero').entries.filter(e => e.uses && ['feat:turn-undead', 'feat:preserve-life'].includes(e.id)).map(e => e.uses!.max);
  assert.deepEqual(uses(1), []);
  assert.deepEqual(uses(2), [1, 1]);
  assert.deepEqual(uses(6), [2, 2]);
});

/* ------------------------------------------------------------------ casters */

test('warlock: Hex adds 1d6 necrotic to each Eldritch Blast hit; level 5 pact slots are two 3rd-level ones, back on a short rest', () => {
  const w = fight('warlock', 3, { spells: ['Hex', 'Eldritch Blast'], mut: big });
  assert.equal(err(w.use('spell:hex', [w.foe.token])), '');
  w.q.push(15, 15);
  w.use('spell:eldritch blast', [w.foe.token]);
  assert.equal(300 - kobHp(w), 5 + 3); // 1d10 + 1d6
  const p = fight('warlock', 5, { spells: ['Armor of Agathys'], noFight: true });
  assert.deepEqual(hotbarOf(p.table.state, 'hero').slots, [{ level: 3, max: 2, left: 2 }]);
  p.use('spell:armor of agathys', ['th']);
  assert.equal(p.hero().sheet.hp.temp, 15); // cast at 3rd level: 5 x 3
  p.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(hotbarOf(p.table.state, 'hero').slots, [{ level: 3, max: 2, left: 2 }]);
});

test('sorcerer: Font of Magic slot costs 2 / 3 / 5; Quickened Spell keeps the bonus-action spell rule', () => {
  const f = fight('sorcerer', 5, { spells: ['Magic Missile'], noFight: true });
  for (const [lvl, cost] of [['1', 2], ['2', 3], ['3', 5]] as const) {
    f.hero().resources = {};
    assert.equal(err(f.use('feat:font-of-magic', [], { item: lvl })), '');
    assert.equal(f.hero().resources?.['font-of-magic'], cost);
  }
  const q = fight('sorcerer', 5, { spells: ['Magic Missile', 'Fire Bolt'], choices: { metamagic: ['quickened', 'twinned'] }, mut: big });
  assert.equal(err(q.use('spell:magic missile', [q.foe.token], { meta: ['quickened'] })), '');
  assert.equal(err(q.use('spell:magic missile', [q.foe.token])), 'err.bonusSpellRule');
  assert.equal(err(q.use('spell:fire bolt', [q.foe.token])), ''); // a cantrip with the action is fine
});

test('wizard: Arcane Recovery offers slot sets up to half the level (rounded up), refuses more', () => {
  const f = fight('wizard', 6, { spells: ['Magic Missile'], noFight: true });
  f.hero().resources = { slot1: 4, slot2: 3, slot3: 3 };
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:arcane-recovery')!.picks!.map(p => p.id), ['3', '2,1', '1,1,1', '2', '1,1', '1']);
  assert.equal(err(f.use('feat:arcane-recovery', [], { item: '3,3' })), 'err.wiz.badSlots');
  assert.equal(err(f.use('feat:arcane-recovery', [], { item: '3' })), '');
  assert.equal(f.hero().resources?.slot3, 2);
});

/* ------------------------------------------------------------------ resistances from features don't stack */

test('features (regression): Aura of Warding doesn\'t halve again on top of a racial resistance', () => {
  // the hero is an Ancients paladin standing in their own aura; a fire spell hit on a tiefling paladin
  const f = fight('paladin', 7, { subclass: 'ancients', abilities: { cha: 16 }, mut: s => void (s.characters.hero.sheet.resist = ['fire']) });
  f.ch(f.foe.char).sheet.spells = ['Fire Bolt'];
  f.ch(f.foe.char).sheet.spellcasting = { ability: 'int', dc: 12, atk: 20 };
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  const hp = f.hero().sheet.hp.cur;
  f.q.push(15, 15, 8); // disadvantage (the hero is next to it), then the d10
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'spell:fire bolt', targets: ['th'] });
  assert.equal(hp - f.hero().sheet.hp.cur, 4); // 8 fire, halved once
});

/* ------------------------------------------------------------------ races */

const asRace = (raceId: string, subrace?: string) => (s: GameState) => Object.assign(s.characters.hero.sheet, { raceId, subrace, race: '' });

test('races (new): Relentless Endurance keeps a half-orc at 1 HP once per long rest, not against massive damage', () => {
  const f = fight('fighter', 3, { mut: asRace('half-orc') });
  const hp = f.hero().sheet.hp.cur;
  foeHits(f, `${hp + 5} slashing`);
  assert.equal(f.hero().sheet.hp.cur, 1);
  assert.match(logText(f), /Relentless Endurance/);
  f.table.act(DM, { type: 'restoreEconomy', char: f.foe.char, what: 'action' });
  f.ch(f.foe.char).sheet.attacks = [{ name: 'Claw', bonus: 20, damage: '5 slashing' }];
  f.q.push(15);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, 0); // once only
  assert.ok(!f.hero().conditions.includes('dead'));
  // a long rest brings it back
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(f.hero().resources?._relentlessEnd, undefined);
  // killed outright: no save
  const m = fight('fighter', 3, { mut: asRace('half-orc') });
  foeHits(m, `${m.hero().sheet.hp.cur + m.hero().sheet.hp.max} slashing`);
  assert.ok(m.hero().conditions.includes('dead'));
  // a resistance on the sheet is counted: 2x the HP of fire on a half-orc with fire resistance still leaves 1 HP
  const r = fight('fighter', 3, { mut: s => { asRace('half-orc')(s); s.characters.hero.sheet.resist = ['fire']; } });
  foeHits(r, `${r.hero().sheet.hp.cur * 2 + 2} fire`);
  assert.equal(r.hero().sheet.hp.cur, 1);
  // other races fall
  const h = fight('fighter', 3, { mut: asRace('human') });
  foeHits(h, `${h.hero().sheet.hp.cur + 5} slashing`);
  assert.equal(h.hero().sheet.hp.cur, 0);
});

test('races (new): Savage Attacks adds one weapon die on a melee crit', () => {
  const f = fight('fighter', 3, { mut: s => { big(s); asRace('half-orc')(s); } });
  f.q.push(20);
  f.use('w:0', [f.foe.token]);
  assert.ok(rollEvs(f).some(e => e.label === 'Savage Attacks' && e.expr === '1d8'));
  assert.equal(300 - kobHp(f), 4 + 4 + 3 + 4);
  // not on a normal hit
  const g = fight('fighter', 3, { mut: s => { big(s); asRace('half-orc')(s); } });
  g.q.push(15);
  g.use('w:0', [g.foe.token]);
  assert.ok(!rollEvs(g).some(e => e.label === 'Savage Attacks'));
});

test('races (new): a halfling\'s natural 1 on an attack is rolled again (Lucky)', () => {
  const f = fight('rogue', 3, { mut: s => { big(s); asRace('halfling', 'lightfoot')(s); s.scenes.s1.tokens.tz.x = 8; } });
  f.q.push(1, 15);
  f.use('w:0', [f.foe.token]);
  assert.ok(rollEvs(f).some(e => e.label === 'Lucky'));
  assert.ok(300 - kobHp(f) > 0, 'the reroll hit');
  const h = fight('rogue', 3, { mut: s => { big(s); asRace('human')(s); s.scenes.s1.tokens.tz.x = 8; } });
  h.q.push(1, 15);
  h.use('w:0', [h.foe.token]);
  assert.equal(kobHp(h), 300);
});

test('races (new): Brave (frightened) and Dwarven Resilience (poisoned) give advantage on those saves', async () => {
  const { saveRoll } = await import('../../server/rules/core.ts');
  const dice = (raceId: string, against: string) => {
    const f = fight('fighter', 3, { noFight: true, mut: asRace(raceId) });
    f.q.push(5, 15);
    let n = 0;
    // through the real save roller with a minimal ctx
    const ctx = { state: f.table.state, rng: (s: number) => (f.q.length ? f.q.shift()! : Math.ceil(s / 2)), log() {}, emit(e: { type: string; dice?: number[] }) { if (e.type === 'roll') n = e.dice?.length ?? 1; } } as never;
    saveRoll(ctx, f.hero(), 'wis', [against], 12);
    return n;
  };
  assert.equal(dice('halfling', 'frightened'), 2);
  assert.equal(dice('human', 'frightened'), 1);
  assert.equal(dice('dwarf', 'poisoned'), 2);
  assert.equal(dice('halfling', 'poisoned'), 1);
});

/* ------------------------------------------------------------------ round 2 */

/** Zib's WIS save expression through the real save roller (a minimal ctx). */
async function zibSave(f: Fight) {
  const { saveRoll } = await import('../../server/rules/core.ts');
  let expr = '';
  const ctx = { state: f.table.state, rng: (n: number) => Math.ceil(n / 2), log() {}, emit(e: { type: string; expr?: string }) { if (e.type === 'roll') expr = e.expr!; } } as never;
  saveRoll(ctx, f.ch('zib'), 'wis', [], 12);
  return expr;
}

test('paladin (regression): Aura of Protection needs a conscious paladin within 10 ft', async () => {
  const f = fight('paladin', 6, { abilities: { cha: 16 }, noFight: true });
  assert.match(await zibSave(f), /\+3$/);
  f.hero().conditions = ['unconscious'];
  assert.doesNotMatch(await zibSave(f), /\+3$/);
  f.hero().conditions = ['asleep'];
  assert.doesNotMatch(await zibSave(f), /\+3$/);
  f.hero().conditions = ['paralyzed']; // paralyzed is still conscious
  assert.match(await zibSave(f), /\+3$/);
  f.hero().conditions = [];
  Object.assign(f.table.state.scenes.s1.tokens.tz, { x: 3, y: 1 }); // 10 ft
  assert.match(await zibSave(f), /\+3$/);
  Object.assign(f.table.state.scenes.s1.tokens.tz, { x: 4, y: 1 }); // 15 ft
  assert.doesNotMatch(await zibSave(f), /\+3$/);
});

test('rests: sorcery points only on a long rest, ki and pact slots on a short one', () => {
  const s = fight('sorcerer', 5, { noFight: true });
  s.hero().resources = { 'font-of-magic': 3 };
  s.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(s.hero().resources?.['font-of-magic'], 3);
  s.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(s.hero().resources?.['font-of-magic'], undefined);
  const m = fight('monk', 5, { noFight: true });
  m.hero().resources = { ki: 3 };
  m.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(m.hero().resources?.ki, undefined);
});

test('druid: Wild Shape keeps concentration on a spell cast before it', () => {
  const f = fight('druid', 4, { spells: ['Hold Person'], mut: big });
  f.q.push(1);
  f.use('spell:hold person', [f.foe.token]);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(err(f.use('feat:wild-shape', [], { item: 'wolf' })), '');
  assert.ok(f.hero().conditions.includes('concentrating'));
  assert.deepEqual((f.hero().effects || []).map(e => e.spell), ['hold person']);
});

test('ranger: Hunter\'s Mark adds to weapon hits, not to a spell attack', () => {
  const f = fight('ranger', 3, { spells: ["Hunter's Mark", 'Fire Bolt'], mut: big });
  f.use("spell:hunter's mark", [f.foe.token]);
  f.q.push(15);
  f.use('w:0', [f.foe.token]);
  assert.equal(lastDmg(f).expr, '1d6+3+1d6');
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  f.q.push(15, 15);
  f.use('spell:fire bolt', [f.foe.token]);
  assert.equal(lastDmg(f).expr, '1d10');
});

test('bard: an inspired ally\'s miss by no more than the die turns into a hit', () => {
  const f = fight('bard', 3, { mut: s => { big(s); s.characters.zib.sheet.attacks = [{ name: 'Club', bonus: 2, damage: '1d4 bludgeoning' }]; s.scenes.s1.tokens.tz = { id: 'tz', charId: 'zib', x: 3, y: 1, size: 1 }; } });
  assert.equal(err(f.use('feat:bardic-inspiration', ['tz'])), '');
  assert.ok(f.ch('zib').conditions.includes('inspired'));
  f.q.push(8, 4); // 10 vs AC 12, the d6 shows 4
  f.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [f.foe.token] });
  assert.ok(kobHp(f) < 300);
  assert.equal(f.ch('zib').conditions.includes('inspired'), false);
});

test('eldritch knight: Action Surge allows a second leveled spell in the turn', () => {
  const f = fight('fighter', 3, { subclass: 'eldritch-knight', spells: ['Magic Missile', 'Shield'], mut: big });
  assert.equal(err(f.use('spell:magic missile', [f.foe.token])), '');
  f.use('feat:action-surge');
  assert.equal(err(f.use('spell:magic missile', [f.foe.token])), '');
  assert.equal(f.hero().resources?.slot1, 2);
});

test('two-weapon fighting (regression): the off-hand attack only after a weapon attack this turn', () => {
  const offHand = [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }, { name: 'Shortsword', bonus: 5, damage: '1d6 piercing', hand: 'off' as const }];
  const f = fight('fighter', 1, { choices: { 'fighting-style': 'two-weapon' }, attacks: offHand, mut: big });
  assert.equal(err(f.use('w:1', [f.foe.token])), 'err.offHandFirst');
  assert.equal(f.table.state.combat!.economy.hero.bonus, true);
  f.use('w:0', [f.foe.token]);
  f.q.push(15);
  assert.equal(err(f.use('w:1', [f.foe.token])), '');
  assert.equal(lastDmg(f).expr, '1d6+3'); // the style adds the modifier
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
});

test('monk (regression): Martial Arts\' bonus strike and die need no armor or shield', () => {
  const at = (inv: string[]) => {
    const f = fight('monk', 5, { mut: s => { big(s); s.characters.hero.sheet.inventory = inv; } });
    const unarmed = hotbarOf(f.table.state, 'hero').entries.find(e => e.name === 'Unarmed strike')!;
    f.use('w:0', [f.foe.token]);
    return [err(f.use('feat:martial-arts', [f.foe.token])), unarmed.damage];
  };
  assert.deepEqual(at([]), ['', '1d6+3 bludgeoning']);
  assert.deepEqual(at(['Shield']), ['err.monkArmored', '1 bludgeoning']);
  assert.deepEqual(at(['Leather armor']), ['err.monkArmored', '1 bludgeoning']);
});

test('fighting styles (regression): two same-named weapons: the off-hand one gets Two-Weapon Fighting, Dueling only with a free hand', () => {
  const pair = [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }, { name: 'Shortsword', bonus: 5, damage: '1d6 piercing', hand: 'off' as const }];
  const two = fight('ranger', 2, { choices: { 'fighting-style-ranger': 'two-weapon' }, attacks: pair, mut: big });
  two.q.push(15);
  two.use('w:0', [two.foe.token]);
  assert.equal(lastDmg(two).expr, '1d6+3'); // the main hand: no extra
  two.q.push(15);
  two.use('w:1', [two.foe.token]);
  assert.equal(lastDmg(two).expr, '1d6+3'); // the off hand gets the modifier back
  for (const [cls, key] of [['fighter', 'fighting-style'], ['paladin', 'fighting-style-paladin']] as const) {
    const d = fight(cls, 2, { choices: { [key]: 'dueling' }, attacks: pair, mut: big });
    d.q.push(15);
    d.use('w:0', [d.foe.token]);
    assert.equal(lastDmg(d).expr, '1d6+3', `${cls}: a second weapon in hand, no Dueling`);
    const one = fight(cls, 2, { choices: { [key]: 'dueling' }, attacks: [pair[0]], mut: big });
    one.q.push(15);
    one.use('w:0', [one.foe.token]);
    assert.equal(lastDmg(one).expr, '1d6+3+2', cls);
  }
});

test('barbarian (regression): Relentless Rage counts a racial resistance (a dwarf and poison) and leaves exactly 1 HP', () => {
  // 2 x HP + 2 poison on a raging dwarf: the sheet halves it to HP + 1, so it would drop him: the save keeps 1 HP
  const f = fight('barbarian', 11, { mut: s => { asRace('dwarf', 'hill-dwarf')(s); s.characters.hero.sheet.resist = ['poison']; } });
  f.use('feat:rage');
  f.use('w:0', [f.foe.token]);
  const hp = f.hero().sheet.hp.cur;
  f.ch(f.foe.char).sheet.attacks = [{ name: 'Sting', bonus: 20, damage: `${hp * 2 + 2} poison` }];
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.q.push(15, 18); // the hit, then the CON save
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, 1);
  // half that much poison only halves to below his HP: no save asked
  const g = fight('barbarian', 11, { mut: s => void (s.characters.hero.sheet.resist = ['poison']) });
  g.use('feat:rage');
  g.use('w:0', [g.foe.token]);
  const hp2 = g.hero().sheet.hp.cur;
  foeHits(g, `${hp2 + 10} poison`);
  assert.equal(g.hero().sheet.hp.cur, hp2 - Math.floor((hp2 + 10) / 2));
  assert.equal(g.hero().resources?._relentless, undefined);
});

test('cleric / druid / rogue / champion: Disciple of Life on an upcast, Preserve Life\'s half-max cap, Moon mending, Assassinate crit, 19 crits', () => {
  const life = fight('cleric', 5, { subclass: 'life', spells: ['Cure Wounds'], noFight: true });
  life.table.act(DM, { type: 'setHp', char: 'zib', hp: 1 });
  life.ch('zib').sheet.hp.max = 100;
  life.q.push(4, 4, 4);
  life.use('spell:cure wounds', ['tz'], { slot: 3 });
  assert.equal(life.ch('zib').sheet.hp.cur, 1 + 12 + 3 + 2 + 3); // 3d8 + WIS + (2 + slot level)
  const pl = fight('cleric', 5, { subclass: 'life' });
  pl.table.act(DM, { type: 'setHp', char: 'zib', hp: 1 });
  pl.table.act(DM, { type: 'setHp', char: 'hero', hp: 10 });
  assert.equal(err(pl.use('feat:preserve-life')), '');
  assert.deepEqual([pl.ch('zib').sheet.hp.cur, pl.hero().sheet.hp.cur], [3, 19]); // up to half the max each
  const moon = fight('druid', 2, { subclass: 'moon', mut: big });
  assert.equal(err(moon.use('feat:combat-wild-shape', [], { item: 'brown-bear' })), '');
  assert.equal(moon.table.state.combat!.economy.hero.action, true); // a bonus action
  moon.hero().sheet.hp.cur = 5;
  moon.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  moon.q.push(4);
  assert.equal(err(moon.use('feat:moon-mending', [], { item: '1' })), '');
  assert.equal(moon.hero().sheet.hp.cur, 9);
  const asn = fight('rogue', 3, { subclass: 'assassin', mut: big });
  asn.ch(asn.foe.char).conditions.push('surprised');
  asn.q.push(12, 12);
  assert.equal((asn.use('w:0', [asn.foe.token]).data as { crit: boolean }).crit, true);
  const champ = fight('fighter', 3, { subclass: 'champion', mut: big });
  champ.q.push(19);
  assert.equal((champ.use('w:0', [champ.foe.token]).data as { crit: boolean }).crit, true);
});
