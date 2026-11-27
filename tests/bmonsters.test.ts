// Monsters using their whole stat block: recharge abilities (breath weapons), legendary actions and resistance,
// lair actions, fly speeds in pathing, falling when knocked prone, Search, knocked out at 0 HP, a cornered
// fleer, third factions (teams), loot piles from dead monsters, and a crowded fight that must stay fast.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { cleanTemplate, parseCreature } from '../shared/statblock.ts';
import { legendaryPoints, legendaryResistance, monsterActions } from '../shared/monster-actions.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { moveSpeed } from '../shared/spells.ts';
import { english } from '../shared/i18n/index.ts';
import { pickAbility } from '../server/rules/monster-actions.ts';
import { hostile } from '../server/rules/core.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;

const DRAGON = `Young Test Dragon
Large dragon, chaotic evil
Armor Class 18 (natural armor)
Hit Points 178 (17d10 + 85)
Speed 40 ft., climb 40 ft., fly 80 ft.
STR DEX CON INT WIS CHA
23 (+6) 10 (+0) 21 (+5) 14 (+2) 11 (+0) 19 (+4)
Saving Throws Dex +4, Con +9
Senses blindsight 30 ft., darkvision 120 ft., passive Perception 18
Languages Common, Draconic
Challenge 10 (5,900 XP)
Legendary Resistance (3/Day). If the dragon fails a saving throw, it can choose to succeed instead.
Actions
Multiattack. The dragon makes three attacks: one with its bite and two with its claws.
Bite. Melee Weapon Attack: +10 to hit, reach 10 ft., one target. Hit: 17 (2d10 + 6) piercing damage plus 3 (1d6) fire damage.
Claw. Melee Weapon Attack: +10 to hit, reach 5 ft., one target. Hit: 13 (2d6 + 6) slashing damage.
Tail. Melee Weapon Attack: +10 to hit, reach 15 ft., one target. Hit: 15 (2d8 + 6) bludgeoning damage.
Fire Breath (Recharge 5–6). The dragon exhales fire in a 30-foot cone. Each creature in that area must make a DC 17 Dexterity saving throw, taking 56 (16d6) fire damage on a failed save, or half as much damage on a successful one.
Legendary Actions
The dragon can take 3 legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn. The dragon regains spent legendary actions at the start of its turn.
Detect. The dragon makes a Wisdom (Perception) check.
Tail Attack. The dragon makes a tail attack.
Wing Attack (Costs 2 Actions). The dragon beats its wings. Each creature within 10 feet of the dragon must succeed on a DC 19 Dexterity saving throw or take 13 (2d6 + 6) bludgeoning damage and be knocked prone. The dragon can then fly up to half its flying speed.
Lair Actions
On initiative count 20 (losing initiative ties), the dragon takes a lair action to cause one of the following effects:
• Magma erupts from a point on the ground the dragon can see within 120 feet of it, creating a 20-foot-high, 5-foot-radius geyser. Each creature in the geyser's area must make a DC 15 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save, or half as much damage on a successful one.
• A tremor shakes the lair in a 60-foot radius around the dragon. Each creature other than the dragon on the ground in that area must succeed on a DC 15 Dexterity saving throw or be knocked prone.`;

function dragon(): NpcTemplate {
  const t = parseCreature(DRAGON);
  assert.ok(typeof t !== 'string', String(t));
  return t;
}
function tpl(name: string, o: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): NpcTemplate {
  const t = cleanTemplate({ side: 'enemy', cr: '1', ...extra, sheet: { ...sheet(name, { hp: { cur: 30, max: 30, temp: 0 }, attacks: [{ name: 'Club', bonus: 4, damage: '1d6+2 bludgeoning' }] }), ...o } });
  assert.ok(typeof t !== 'string', String(t));
  return t;
}

/** A room; Wen (1,1) and Zib (2,1) with 40 HP; every die rolls half its sides unless `rng` says otherwise. */
function setup(lib: Record<string, NpcTemplate> = {}, o: { cols?: number; rows?: number; rng?: (n: number) => number; mut?: (s: GameState) => void } = {}) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: o.cols ?? 12, rows: o.rows ?? 10 });
  for (const [id, t] of Object.entries(lib)) s.library[id] = { ...t, id };
  for (const c of Object.values(s.characters)) c.sheet.hp = { cur: 40, max: 40, temp: 0 };
  o.mut?.(s);
  const events: GameEvent[] = [];
  const rng = o.rng || ((n: number) => Math.ceil(n / 2));
  const table = createTable(s, { rng, onEvent: e => void events.push(e) });
  const act = (a: Record<string, unknown>) => {
    const r = table.act(DM, a as never);
    assert.ok(r.ok, String(r.error));
    return r.data as any;
  };
  const place = (id: string, x: number, y: number) => act({ type: 'placeToken', libraryId: id, x, y }) as { token: string; char: string };
  const ch = (id: string): Character => table.state.characters[id];
  const tok = (id: string) => table.state.scenes[table.state.activeScene].tokens[id];
  const fight = () => act({ type: 'startCombat' });
  const turnOf = (token: string) => {
    const cb = table.state.combat!;
    cb.turn = cb.order.findIndex(o => o.tokenId === token);
    assert.ok(cb.turn >= 0, 'in the order');
    act({ type: 'restoreEconomy', char: table.state.characters[tok(token).charId!].id });
  };
  const turn = (token: string) => act({ type: 'monsterTurn', token });
  const logText = () => table.state.log.map(l => english(l.text)).join('\n');
  const ctx = (): Ctx => ({ state: table.state, actor: DM, rng, log: () => {}, emit: () => {} }) as unknown as Ctx;
  return { table, act, place, ch, tok, fight, turnOf, turn, events, logText, ctx, s: table.state };
}

/* ------------------------------------------------------------------ the stat block */

test('stat block: speeds, recharge breath, legendary actions and resistance, lair bullets are read', () => {
  const t = dragon();
  assert.deepEqual(t.sheet.speeds, { climb: 40, fly: 80 });
  const acts = monsterActions(t.sheet);
  const breath = acts.find(a => a.id === 'fire breath')!;
  assert.equal(breath.recharge, 5);
  assert.deepEqual(breath.area, { shape: 'cone', sizeFt: 30, origin: 'self' });
  assert.deepEqual(breath.save, { ab: 'dex', dc: 17 });
  assert.equal(breath.dmg, '16d6');
  assert.equal(breath.type, 'fire');
  assert.ok(breath.half);
  assert.equal(acts.find(a => a.id === 'tail attack')?.attack, 'Tail');
  assert.ok(acts.find(a => a.id === 'detect')?.detect);
  const wing = acts.find(a => a.id === 'wing attack')!;
  assert.equal(wing.legendary, 2);
  assert.deepEqual(wing.area, { shape: 'circle', sizeFt: 10, origin: 'self' });
  assert.equal(wing.cond, 'prone');
  const lair = acts.filter(a => a.lair);
  assert.equal(lair.length, 2);
  assert.deepEqual(lair[0].area, { shape: 'circle', sizeFt: 5, origin: 'point', rangeFt: 120 });
  assert.deepEqual(lair[1].area, { shape: 'circle', sizeFt: 60, origin: 'self' });
  assert.equal(legendaryPoints(t.sheet), 3);
  assert.equal(legendaryResistance(t.sheet), 3);
});

test('stat block: 2024 wording (Gear, a Line, "Saving Throw: DC", Recharge after a rest, 1/Day)', () => {
  const t = parseCreature(`Bandit Mage
Medium Humanoid, Neutral
AC 12 Initiative +2 (12)
HP 22 (5d8)
Speed 30 ft., Fly 30 ft. (hover)
Str 9 -1 -1 Dex 14 +2 +2 Con 11 +0 +0
Int 17 +3 +3 Wis 12 +1 +1 Cha 11 +0 +0
Gear Dagger, Spellbook, 12 gp
Senses Passive Perception 11
Languages Common
CR 2 (XP 450; PB +2)
Actions
Arc Lash (Recharge after a Short or Long Rest). Dexterity Saving Throw: DC 13, each creature in a 60-foot-long, 5-foot-wide Line. Failure: 14 (4d6) Lightning damage. Success: Half damage.
Frost Puff (1/Day). Constitution Saving Throw: DC 13, each creature in a 15-foot Cube. Failure: 7 (2d6) Cold damage, and the target has the Restrained condition until the start of the mage's next turn.`);
  assert.ok(typeof t !== 'string', String(t));
  assert.deepEqual(t.sheet.speeds, { fly: 30, hover: true });
  assert.deepEqual(t.sheet.inventory, ['Dagger', 'Spellbook', '12 gp']);
  const [lash, puff] = monsterActions(t.sheet);
  assert.ok(lash.rest);
  assert.deepEqual(lash.area, { shape: 'line', sizeFt: 60, widthFt: 5, origin: 'self' });
  assert.deepEqual(lash.save, { ab: 'dex', dc: 13 });
  assert.equal(lash.type, 'lightning');
  assert.equal(puff.day, 1);
  assert.equal(puff.area?.shape, 'cube');
  assert.equal(puff.cond, 'restrained');
});

/* ------------------------------------------------------------------ recharge */

test('recharge: the dragon breathes on both PCs, it is spent, a d6 of 5+ at its turn start brings it back', () => {
  let six = false;
  const t = setup({ drg: dragon() }, { rng: n => (n === 6 && six ? 6 : Math.ceil(n / 2)) });
  const d = t.place('drg', 6, 1);
  t.fight();
  t.turnOf(d.token);
  const r = t.turn(d.token);
  assert.equal(r.ability?.ability, 'Fire Breath', JSON.stringify(r));
  assert.ok(t.ch('wen').sheet.hp.cur < 40 && t.ch('zib').sheet.hp.cur < 40, 'both burnt');
  assert.equal(t.ch(d.char).resources?.['rch:fire breath'], 1);
  const entry = buildEntries(t.ch(d.char), t.s).find(e => e.id === 'mon:fire breath')!;
  assert.ok(entry.disabled, 'shown as recharging');
  // its next turn: a 3 keeps it spent, a 6 brings it back
  t.turnOf(d.token);
  assert.equal(t.ch(d.char).resources?.['rch:fire breath'], 1);
  six = true;
  t.act({ type: 'nextTurn' });
  while (t.s.combat!.order[t.s.combat!.turn].tokenId !== d.token) t.act({ type: 'nextTurn' });
  assert.ok(!t.ch(d.char).resources?.['rch:fire breath'], 'recharged at its turn start');
});

test('recharge: the DM uses the breath from the action bar; a second use is refused while it recharges', () => {
  const t = setup({ drg: dragon() });
  const d = t.place('drg', 6, 1);
  t.fight();
  t.turnOf(d.token);
  const r = t.act({ type: 'use', char: d.char, action: 'mon:fire breath', at: [2, 1] });
  assert.ok(r.saves.Wen && r.saves.Zib, JSON.stringify(r));
  assert.equal(t.s.combat!.economy[d.char].action, false);
  t.act({ type: 'restoreEconomy', char: d.char });
  const again = t.table.act(DM, { type: 'use', char: d.char, action: 'mon:fire breath', at: [2, 1] } as never);
  assert.equal(again.ok, false);
});

test('recharge: the AI keeps its breath off its allies (no plan when every cone would catch them)', () => {
  const ally = tpl('Guard', { hp: { cur: 60, max: 60, temp: 0 } });
  const t = setup({ drg: dragon(), g: ally }, { mut: s => delete s.scenes.s1.tokens.tz });
  const d = t.place('drg', 6, 1);
  // Wen at (1,1) ringed by guards on every side
  for (const [x, y] of [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]]) t.place('g', x, y);
  const me = t.tok(d.token);
  const plan = pickAbility(t.ctx(), t.ch(d.char), me, [t.tok('tw')], 'action');
  assert.equal(plan, undefined, JSON.stringify(plan));
  // without the guards it would breathe
  const t2 = setup({ drg: dragon() }, { mut: s => delete s.scenes.s1.tokens.tz });
  const d2 = t2.place('drg', 6, 1);
  assert.ok(pickAbility(t2.ctx(), t2.ch(d2.char), t2.tok(d2.token), [t2.tok('tw')], 'action'));
});

test('recharge after a rest: a short rest brings it back', () => {
  const t = setup({ m: tpl('Mage', { features: ['Arc Lash (Recharge after a Short or Long Rest). DC 13 Dexterity saving throw, each creature in a 30-foot line that is 5 feet wide. Failure: 14 (4d6) lightning damage. Success: half damage.'] }) });
  const m = t.place('m', 6, 1);
  t.fight();
  t.turnOf(m.token);
  t.act({ type: 'use', char: m.char, action: 'mon:arc lash', at: [2, 1] });
  assert.equal(t.ch(m.char).resources?.['rst:arc lash'], 1);
  t.act({ type: 'endCombat' });
  t.act({ type: 'rest', kind: 'short', chars: [m.char] });
  assert.ok(!t.ch(m.char).resources?.['rst:arc lash']);
});

/* ------------------------------------------------------------------ legendary */

test('legendary: at the end of a PC\'s turn the dragon takes a legendary action, never more than 3 a round', () => {
  const t = setup({ drg: dragon() });
  const d = t.place('drg', 3, 1); // Wen and Zib in tail reach
  t.fight();
  const cb = t.s.combat!;
  cb.turn = cb.order.findIndex(o => o.tokenId === 'tw');
  t.act({ type: 'nextTurn' }); // Wen's turn ends
  assert.match(t.logText(), /uses a legendary action/);
  const used = t.ch(d.char).resources?.leg || 0;
  assert.ok(used >= 1 && used <= 3);
  // run turns until the dragon's own: never above 3, back to 0 when its turn starts
  let guard = 0;
  while (cb.order[cb.turn].tokenId !== d.token && guard++ < 10) {
    t.act({ type: 'nextTurn' });
    assert.ok((t.ch(d.char).resources?.leg || 0) <= 3);
  }
  assert.ok(!t.ch(d.char).resources?.leg, 'regained at its turn start');
});

test('legendary resistance: a failed save that brings a condition becomes a success, 3 a day', () => {
  // two dragons on different teams: one breathes a paralyzing gas at the other
  const gas = 'Paralyzing Breath (Recharge 5-6). The dragon exhales gas in a 30-foot cone. Each creature in that area must succeed on a DC 25 Constitution saving throw or be paralyzed for 1 minute. A creature can repeat the saving throw at the end of each of its turns.';
  const a = tpl('Gas Wyrm', { features: [gas] });
  const t = setup({ a, drg: dragon() }, { mut: s => { delete s.scenes.s1.tokens.tw; delete s.scenes.s1.tokens.tz; } });
  const x = t.place('a', 1, 1), y = t.place('drg', 3, 1);
  t.act({ type: 'setSide', char: x.char, side: 'enemy', team: 'red' });
  t.act({ type: 'setSide', char: y.char, side: 'enemy', team: 'blue' });
  t.fight();
  t.turnOf(x.token);
  t.act({ type: 'use', char: x.char, action: 'mon:paralyzing breath', at: [3, 1] });
  assert.ok(!t.ch(y.char).conditions.includes('paralyzed'));
  assert.equal(t.ch(y.char).resources?.lres, 1);
  assert.match(t.logText(), /Legendary Resistance/);
});

/* ------------------------------------------------------------------ lair */

test('lair: on a lair scene the lair acts once a round on initiative 20 (losing ties), a different one next round', () => {
  const t = setup({ drg: dragon() }, { mut: s => void (s.scenes.s1.lair = true) });
  const d = t.place('drg', 8, 6);
  t.fight(); // every roll is below 20: the lair goes before the first turn
  assert.equal(t.s.combat!.lairRound, 1);
  assert.match(t.logText(), /Lair action of Young Test Dragon: Lair Action 1/);
  const first = t.ch(d.char).resources?.lairLast;
  // the rest of round 1: no second lair action
  const n = t.s.combat!.order.length;
  for (let i = 0; i < n - 1; i++) t.act({ type: 'nextTurn' });
  assert.equal((t.logText().match(/Lair action of/g) || []).length, 1);
  t.act({ type: 'nextTurn' }); // round 2
  assert.equal(t.s.combat!.lairRound, 2);
  assert.notEqual(t.ch(d.char).resources?.lairLast, first);
});

test('lair: off without the scene flag (the DM marks it in the scene editor: sceneUpdate lair)', () => {
  const t = setup({ drg: dragon() });
  t.place('drg', 8, 6);
  t.fight();
  assert.equal(t.s.combat!.lairRound, undefined);
  t.act({ type: 'sceneUpdate', id: 's1', lair: true });
  assert.equal(t.s.scenes.s1.lair, true);
});

/* ------------------------------------------------------------------ flying */

test('fly: the fly speed is used and a flyer crosses low obstacles and difficult terrain a walker goes around', () => {
  const lowCol = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(y => `5,${y}`); // a counter across the room, open at row 9
  const flyer = tpl('Harpy', { speed: 20, speeds: { fly: 40 } });
  const walker = tpl('Wolf', { speed: 40 });
  const mut = (s: GameState) => { s.scenes.s1.walls = lowCol; s.scenes.s1.low = lowCol; s.scenes.s1.difficult = ['3,1', '4,1', '3,2', '4,2']; };
  const t = setup({ f: flyer }, { mut });
  const f = t.place('f', 8, 1);
  assert.equal(moveSpeed(t.ch(f.char)), 40);
  t.fight();
  t.turnOf(f.token);
  const r = t.turn(f.token);
  assert.ok(r.attack, `the flyer reaches and attacks: ${JSON.stringify(r)}`);
  const t2 = setup({ w: walker }, { mut });
  const w = t2.place('w', 8, 1);
  t2.fight();
  t2.turnOf(w.token);
  const r2 = t2.turn(w.token);
  assert.ok(!r2.attack, `the walker has to go around: ${JSON.stringify(r2)}`);
});

test('fly: a flyer knocked prone falls (1d6), one that hovers does not', () => {
  const shove = 'Gust (Recharge 5-6). Each creature in a 15-foot cone must succeed on a DC 30 Strength saving throw or be knocked prone.';
  const t = setup({ a: tpl('Storm', { features: [shove] }), f: tpl('Bat', { speeds: { fly: 40 } }), h: tpl('Wisp', { speeds: { fly: 40, hover: true } }) }, { mut: s => { delete s.scenes.s1.tokens.tw; delete s.scenes.s1.tokens.tz; } });
  const a = t.place('a', 1, 1), f = t.place('f', 3, 1), h = t.place('h', 3, 2);
  t.act({ type: 'setSide', char: a.char, side: 'enemy', team: 'storm' });
  for (const x of [f, h]) t.act({ type: 'setSide', char: x.char, side: 'enemy', team: 'air' });
  t.fight();
  t.turnOf(a.token);
  t.act({ type: 'use', char: a.char, action: 'mon:gust', at: [3, 1] });
  assert.ok(t.ch(f.char).conditions.includes('prone') && t.ch(h.char).conditions.includes('prone'));
  assert.equal(t.ch(f.char).sheet.hp.cur, 27, 'fell: 3 damage');
  assert.equal(t.ch(h.char).sheet.hp.cur, 30, 'hovers: no fall');
  assert.match(t.logText(), /Bat falls out of the air/);
});

/* ------------------------------------------------------------------ search */

test('search: with every foe hidden the monster searches, finds a poor hider and goes for it', () => {
  const t = setup({ k: tpl('Scout', { skills: { perception: 5 } }) });
  const k = t.place('k', 8, 6);
  t.fight();
  for (const id of ['wen', 'zib']) t.ch(id).conditions.push('hidden');
  t.ch('wen').resources = { stealth: 8 }; // a bad roll; Zib hides at 10 + 2 = 12... beaten by 15 too
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.searched?.includes('Wen'), JSON.stringify(r));
  assert.ok(!t.ch('wen').conditions.includes('hidden'));
  assert.ok(t.tok(k.token).x < 8 || t.tok(k.token).y < 6, 'it moves toward them');
  assert.equal(t.s.combat!.economy[k.char].action, false);
});

/* ------------------------------------------------------------------ 0 HP */

test('knocked out: a named NPC (library knockOut) is down and stable at 0 HP, more damage kills it; monsters still die', () => {
  const t = setup({ n: tpl('Captain Vey', {}, { knockOut: true }), k: tpl('Thug') });
  const n = t.place('n', 6, 1), k = t.place('k', 7, 1);
  t.act({ type: 'setHp', char: n.char, hp: 0 });
  assert.ok(t.ch(n.char).conditions.includes('down') && t.ch(n.char).conditions.includes('stable'));
  assert.ok(!t.ch(n.char).conditions.includes('dead'));
  assert.match(t.logText(), /Captain Vey is knocked out/);
  t.act({ type: 'setHp', char: k.char, hp: 0 });
  assert.ok(t.ch(k.char).conditions.includes('dead'));
  // the DM sets it per creature
  const k2 = t.place('k', 8, 1);
  t.act({ type: 'setKnockOut', char: k2.char, on: true });
  t.act({ type: 'setHp', char: k2.char, hp: 0 });
  assert.ok(!t.ch(k2.char).conditions.includes('dead'));
  // a knocked out NPC takes a hit: dead
  t.fight();
  t.turnOf('tw');
  t.act({ type: 'use', char: 'wen', action: 'w:0', targets: [n.token] });
  assert.ok(t.ch(n.char).conditions.includes('dead'));
});

/* ------------------------------------------------------------------ cornered */

test('cornered: a fleeing monster with nowhere farther to go fights instead', () => {
  const t = setup({ k: tpl('Bandit') }, { mut: s => { s.scenes.s1.tokens.tw.x = 1; s.scenes.s1.tokens.tw.y = 0; s.scenes.s1.tokens.tz.x = 0; s.scenes.s1.tokens.tz.y = 1; s.scenes.s1.walls = ['2,0', '2,1', '0,2', '1,2', '2,2']; } });
  t.s.library.k.tactics = 'flee at half';
  const k = t.place('k', 0, 0);
  t.fight();
  t.ch(k.char).sheet.hp.cur = 5;
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.cornered && r.attack && !r.fled, JSON.stringify(r));
});

/* ------------------------------------------------------------------ teams */

test('teams: two monster groups fight each other; creatures without a team behave as before', () => {
  const t = setup({ o: tpl('Orc'), g: tpl('Goblin') }, { mut: s => { delete s.scenes.s1.tokens.tw; delete s.scenes.s1.tokens.tz; } });
  const o = t.place('o', 2, 2), g = t.place('g', 4, 2);
  assert.equal(hostile(t.ch(o.char), t.ch(g.char)), false, 'both enemies, no team: allies');
  t.act({ type: 'setSide', char: o.char, side: 'neutral', team: 'orcs' });
  t.act({ type: 'setSide', char: g.char, side: 'neutral', team: 'goblins' });
  assert.equal(hostile(t.ch(o.char), t.ch(g.char)), true);
  assert.equal(hostile(t.ch(o.char), t.ch('wen')), false, 'a neutral team leaves the party alone');
  t.fight();
  assert.equal(t.ch(o.char).side, 'neutral', 'not turned hostile to the party by the fight start');
  t.turnOf(o.token);
  const r = t.turn(o.token);
  assert.ok(r.attack, JSON.stringify(r));
  t.act({ type: 'setSide', char: g.char, side: 'neutral', team: '' });
  assert.equal(t.ch(g.char).team, undefined);
});

/* ------------------------------------------------------------------ loot */

test('loot: at the fight\'s end dead monsters leave piles with their gear, coins by CR when they list none', () => {
  const t = setup({ b: tpl('Bandit', { inventory: ['Shortsword', 'Pouch of dice'], gold: 5 }), k: tpl('Thug'), w: tpl('Wolf', {}, { type: 'beast' }) });
  const b = t.place('b', 6, 1), k = t.place('k', 8, 3), w = t.place('w', 8, 6);
  t.fight();
  for (const x of [b, k, w]) t.act({ type: 'setHp', char: x.char, hp: 0 });
  t.act({ type: 'endCombat' });
  const piles = Object.values(t.s.scenes.s1.tokens).filter(x => x.loot);
  assert.equal(piles.length, 2, 'bandit and thug; the wolf carries nothing');
  const bp = piles.find(p => p.name === 'Bandit')!;
  assert.deepEqual(bp.loot!.items.sort(), ['Pouch of dice', 'Shortsword']);
  assert.ok(bp.loot!.gold > 0);
  assert.ok(piles.find(p => p.name === 'Thug')!.loot!.gold > 0, 'a CR 1 thug: 2d6 gp');
  assert.deepEqual(t.ch(b.char).sheet.inventory, [], 'nothing comes twice');
});

test('loot: off by the table rule; coins off leaves only listed gear', () => {
  const t = setup({ b: tpl('Bandit', { inventory: ['Shortsword'] }), k: tpl('Thug') });
  t.s.settings.lootCoins = false;
  const b = t.place('b', 6, 1), k = t.place('k', 8, 3);
  t.fight();
  for (const x of [b, k]) t.act({ type: 'setHp', char: x.char, hp: 0 });
  t.act({ type: 'endCombat' });
  assert.equal(Object.values(t.s.scenes.s1.tokens).filter(x => x.loot).length, 1);
  const t2 = setup({ b: tpl('Bandit', { inventory: ['Shortsword'] }) });
  t2.s.settings.autoLoot = false;
  const b2 = t2.place('b', 6, 1);
  t2.fight();
  t2.act({ type: 'setHp', char: b2.char, hp: 0 });
  t2.act({ type: 'endCombat' });
  assert.equal(Object.values(t2.s.scenes.s1.tokens).filter(x => x.loot).length, 0);
});

/* ------------------------------------------------------------------ performance */

test('performance: a big fight with legendary dragons and many monsters plays a round fast', () => {
  const t = setup({ drg: dragon(), k: tpl('Kobold', { hp: { cur: 8, max: 8, temp: 0 } }) }, { cols: 40, rows: 30 });
  for (let i = 0; i < 6; i++) t.place('drg', 10 + i * 4, 5);
  for (let i = 0; i < 24; i++) t.place('k', 5 + (i % 12) * 3, 12 + Math.floor(i / 12) * 3);
  t.fight();
  const start = Date.now();
  const cb = t.s.combat!;
  const n = cb.order.length;
  for (let i = 0; i < n; i++) {
    const id = cb.order[cb.turn].tokenId, c = t.s.characters[t.tok(id).charId!];
    if (c.kind === 'npc') t.act({ type: 'monsterTurn', token: id, next: true });
    else t.act({ type: 'nextTurn' });
    if (!t.s.combat) break;
  }
  const ms = Date.now() - start;
  assert.ok(ms < 20000, `a round took ${ms} ms`);
});
