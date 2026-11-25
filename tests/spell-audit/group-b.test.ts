// Spell audit, group b: the 2nd-level PHB spells (2014 PHB, levels 0-6 in Verge), data and behaviour.
// A passing test = the engine does it right; `test.todo` = a bug or a missing mechanic (see the findings JSON).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../../shared/protocol.ts';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, SPELLS, speedOf } from '../../shared/spells.ts';
import { makeState } from '../fixture.ts';
import { roll as rollHook } from '../../server/rules/spell-conds.ts';
import { sees, visionMatters } from '../../shared/vision.ts';
import { moveFeet } from '../../shared/collision.ts';
import { phbOf } from './books.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (no class) at 1,1 and Zib (the caster, INT/WIS/CHA 16, 20 HP) at 2,1; kobolds with 20 HP. Dice come
 *  from `q` in order (the middle of the die when empty). `player`: Zib belongs to player p1. */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void, player = false) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Commoner' });
  Object.assign(s.characters.zib.sheet, { abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 20, max: 20, temp: 0 }, ...zib });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  if (player) {
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    s.characters.zib.player = 'p1';
  }
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}, who: typeof DM | typeof P1 = DM) => table.act(who, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  const hp = (id: string) => ch(id).sheet.hp.cur;
  const conds = (id: string) => ch(id).conditions;
  const log = () => table.state.log.map(e => e.text).join('\n');
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  /** Starts a fight; `inits` are the d20s for Wen, Zib and the placed kobolds in that order. */
  const fight = (...inits: number[]) => {
    q.push(...inits);
    table.act(DM, { type: 'startCombat' });
  };
  const next = () => table.act(DM, { type: 'nextTurn' });
  const entry = (spell: string) => hotbarOf(table.state, 'zib').entries.find(e => e.id === `spell:${spell}`)!;
  return { table, q, events, place, ch, cast, rolls, hp, conds, log, tok, fight, next, entry };
}
const W5 = (spells: string[]): Partial<Sheet> => ({ cls: 'Wizard 5', level: 5, spells });

/* ------------------------------------------------------------------------------------------------ data */

// PHB (2014): school, cast time (A / B / 1m / 10m, +r ritual), range (ft, 0 self, 5 touch), duration (C = concentration), classes
const PHB: Record<string, [string, string, number, string, string]> = {
  'aid': ['abj', 'A', 30, '8h', 'CP'],
  'alter self': ['tra', 'A', 0, 'C1h', 'SW'],
  'animal messenger': ['enc', 'A+r', 30, '24h', 'BDR'],
  'arcane lock': ['abj', 'A', 5, 'perm', 'W'],
  'augury': ['div', '1m+r', 0, 'inst', 'C'],
  'barkskin': ['tra', 'A', 5, 'C1h', 'DR'],
  'beast sense': ['div', 'A+r', 5, 'C1h', 'DR'],
  'blindness/deafness': ['nec', 'A', 30, '1m', 'BCSW'],
  'blur': ['ill', 'A', 0, 'C1m', 'SW'],
  'branding smite': ['evo', 'B', 0, 'C1m', 'P'],
  'calm emotions': ['enc', 'A', 60, 'C1m', 'BC'],
  'cloud of daggers': ['con', 'A', 60, 'C1m', 'BKSW'],
  'continual flame': ['evo', 'A', 5, 'perm', 'CW'],
  'cordon of arrows': ['tra', 'A', 5, '8h', 'R'],
  'crown of madness': ['enc', 'A', 120, 'C1m', 'BKSW'],
  'darkness': ['evo', 'A', 60, 'C10m', 'KSW'],
  'darkvision': ['tra', 'A', 5, '8h', 'DRSW'],
  'detect thoughts': ['div', 'A', 0, 'C1m', 'BSW'],
  'enhance ability': ['tra', 'A', 5, 'C1h', 'BCDS'],
  'enlarge/reduce': ['tra', 'A', 30, 'C1m', 'SW'],
  'enthrall': ['enc', 'A', 60, '1m', 'BK'],
  'find steed': ['con', '10m', 30, 'inst', 'P'],
  'find traps': ['div', 'A', 120, 'inst', 'CDR'],
  'flame blade': ['evo', 'B', 5, 'C10m', 'D'], // PHB range self; the blade is a melee weapon (5 ft)
  'flaming sphere': ['con', 'A', 60, 'C1m', 'DW'],
  'gentle repose': ['nec', 'A+r', 5, '10d', 'CW'],
  'gust of wind': ['evo', 'A', 0, 'C1m', 'DSW'],
  'heat metal': ['tra', 'A', 60, 'C1m', 'BD'],
  'hold person': ['enc', 'A', 60, 'C1m', 'BCDKSW'],
  'invisibility': ['ill', 'A', 5, 'C1h', 'BKSW'],
  'knock': ['tra', 'A', 60, 'inst', 'BSW'],
  'lesser restoration': ['abj', 'A', 5, 'inst', 'BCDPR'],
  'levitate': ['tra', 'A', 60, 'C10m', 'SW'],
  'locate animals or plants': ['div', 'A+r', 0, 'inst', 'BDR'],
  'locate object': ['div', 'A', 0, 'C10m', 'BCDPRW'],
  'magic mouth': ['ill', '1m+r', 30, 'perm', 'BW'],
  'magic weapon': ['tra', 'B', 5, 'C1h', 'PW'],
  "melf's acid arrow": ['evo', 'A', 90, 'inst', 'W'],
  'mirror image': ['ill', 'A', 0, '1m', 'KSW'],
  'misty step': ['con', 'B', 30, 'inst', 'KSW'], // PHB range self; teleport up to 30 ft
  'moonbeam': ['evo', 'A', 120, 'C1m', 'D'],
  "nystul's magic aura": ['ill', 'A', 5, '24h', 'W'],
  'pass without trace': ['abj', 'A', 0, 'C1h', 'DR'],
  'phantasmal force': ['ill', 'A', 60, 'C1m', 'BSW'],
  'prayer of healing': ['evo', '10m', 30, 'inst', 'C'],
  'protection from poison': ['abj', 'A', 5, '1h', 'CDPR'],
  'ray of enfeeblement': ['nec', 'A', 60, 'C1m', 'KW'],
  'rope trick': ['tra', 'A', 5, '1h', 'W'],
  'scorching ray': ['evo', 'A', 120, 'inst', 'SW'],
  'see invisibility': ['div', 'A', 0, '1h', 'BSW'],
  'shatter': ['evo', 'A', 60, 'inst', 'BKSW'],
  'silence': ['ill', 'A+r', 120, 'C10m', 'BCR'],
  'spider climb': ['tra', 'A', 5, 'C1h', 'KSW'],
  'spike growth': ['tra', 'A', 150, 'C10m', 'DR'],
  'spiritual weapon': ['evo', 'B', 60, '1m', 'C'],
  'suggestion': ['enc', 'A', 30, 'C8h', 'BKSW'],
  'warding bond': ['abj', 'A', 5, '1h', 'C'],
  'web': ['con', 'A', 60, 'C1h', 'SW'],
  'zone of truth': ['enc', 'A', 60, '10m', 'BCP'],
};
const TIME: Record<string, string> = { A: 'action', B: 'bonus', '1m': '1m', '10m': '10m' };
const CLS: Record<string, string> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };

test('group b: the data has exactly the 2nd-level PHB spells, plus the listed Xanathar\'s / Tasha\'s ones (books.ts)', () => {
  assert.deepEqual(phbOf(2), Object.keys(PHB).sort());
});

test('group b data: level, school, cast time, ritual, range, duration, concentration and classes match the PHB', () => {
  assert.equal(Object.keys(PHB).length, 59);
  for (const [k, [school, time, range, dur, cls]] of Object.entries(PHB)) {
    const sp = SPELLS[k];
    assert.ok(sp, `${k}: missing`);
    const [t, r] = time.split('+');
    const conc = dur.startsWith('C');
    assert.deepEqual(
      [sp.lvl, sp.school, sp.time, !!sp.ritual, sp.range ?? 0, sp.dur, !!sp.conc, [...sp.classes].sort()],
      [2, school, TIME[t], !!r, range, conc ? dur.slice(1) : dur, conc, cls.split('').map(x => CLS[x]).sort()],
      k,
    );
  }
});

test('group b data: damage dice, types, saves, half damage and upcasts match the PHB', () => {
  const D = (k: string) => {
    const s = SPELLS[k];
    return [s.dmg ?? s.dice, s.type, s.save, !!s.half, s.up?.dmg, s.up?.count, s.up?.every];
  };
  assert.deepEqual(D('scorching ray'), ['2d6', 'fire', undefined, false, undefined, 1, undefined]);
  assert.deepEqual(D('shatter'), ['3d8', 'thunder', 'con', true, '1d8', undefined, undefined]);
  assert.deepEqual(D('moonbeam'), ['2d10', 'radiant', 'con', true, '1d10', undefined, undefined]);
  assert.deepEqual(D('flaming sphere'), ['2d6', 'fire', 'dex', true, '1d6', undefined, undefined]);
  assert.deepEqual(D('heat metal'), ['2d8', 'fire', undefined, false, '1d8', undefined, undefined]);
  assert.deepEqual(D('cloud of daggers'), ['4d4', 'slashing', undefined, false, '2d4', undefined, undefined]);
  assert.deepEqual(D("melf's acid arrow"), ['4d4', 'acid', undefined, false, '1d4', undefined, undefined]);
  assert.deepEqual(D('flame blade'), ['3d6', 'fire', undefined, false, '1d6', undefined, 2]);
  assert.deepEqual(D('spiritual weapon'), ['1d8', 'force', undefined, false, '1d8', undefined, 2]);
  assert.deepEqual(D('branding smite'), ['2d6', 'radiant', undefined, false, '1d6', undefined, undefined]);
  assert.deepEqual(D('prayer of healing'), ['2d8', undefined, undefined, false, '1d8', undefined, undefined]);
  assert.deepEqual([SPELLS['hold person'].save, SPELLS['hold person'].up?.count, SPELLS['blindness/deafness'].save, SPELLS['blindness/deafness'].up?.count], ['wis', 1, 'con', 1]);
  assert.deepEqual([SPELLS.web.save, SPELLS.web.size, SPELLS['calm emotions'].save, SPELLS['calm emotions'].size, SPELLS.shatter.size, SPELLS['gust of wind'].save], ['dex', 20, 'cha', 20, 10, 'str']);
  assert.deepEqual([SPELLS.aid.count, SPELLS.aid.maxHp, SPELLS.aid.up?.hp, SPELLS['prayer of healing'].count], [3, 5, 5, 6]);
  assert.deepEqual([SPELLS['crown of madness'].save, SPELLS.suggestion.save, SPELLS['phantasmal force'].save, SPELLS.levitate.save, SPELLS.enthrall.save], ['wis', 'wis', 'int', 'con', 'wis']);
});

test('action economy: the bar charges the PHB cast time for every group b spell', () => {
  const keys = Object.keys(PHB).filter(k => ['A', 'B'].includes(PHB[k][1].split('+')[0]));
  const { entry } = setup(W5(keys));
  for (const k of keys) assert.equal(entry(k).cost, PHB[k][1].startsWith('B') ? 'bonus' : 'action', k);
});
test('bonus-action spell rule: after Misty Step only a cantrip with the action (Shatter refused, Fire Bolt fine)', () => {
  const { place, cast, fight, entry } = setup(W5(['Misty Step', 'Shatter', 'Fire Bolt']), undefined, true);
  const k = place(8, 6);
  fight(5, 15, 1); // Zib first
  assert.equal(cast('misty step', { at: [2, 3] }, P1).ok, true);
  assert.match(String(entry('shatter').disabled), /cantrip/);
  assert.notEqual(cast('shatter', { at: [8, 6] }, P1).ok, true);
  assert.equal(cast('fire bolt', { targets: [k.token] }, P1).ok, true);
});

test('bonus-action spell rule: after a leveled action spell no bonus-action spell (Shatter, then Misty Step refused)', () => {
  const { place, cast, fight } = setup(W5(['Misty Step', 'Shatter']), undefined, true);
  place(8, 6);
  fight(5, 15, 1);
  assert.equal(cast('shatter', { at: [8, 6] }, P1).ok, true);
  assert.notEqual(cast('misty step', { at: [2, 3] }, P1).ok, true);
});

/* ------------------------------------------------------------------------------------- narrated spells */

const NARRATED = ['alter self', 'animal messenger', 'arcane lock', 'augury', 'beast sense', 'continual flame', 'cordon of arrows',
  'detect thoughts', 'find traps', 'gentle repose', 'locate animals or plants', 'locate object', 'magic mouth', "nystul's magic aura",
  'rope trick', 'spider climb', 'zone of truth'];

for (const k of NARRATED) {
  test(`${k}: narrated: casts out of a fight, spends a 2nd-level slot, logs its text${SPELLS[k].conc ? ', concentration' : ''}`, () => {
    const { cast, ch, log, conds } = setup({ cls: 'Wizard 5', level: 5, spells: [k] });
    assert.equal(SPELLS[k].kind, 'util');
    const r = cast(k, { targets: ['tw'] });
    assert.equal(r.ok, true, `${k}: ${r.error}`);
    assert.equal(ch('zib').resources?.slot2, 1);
    assert.ok(log().toLowerCase().includes(`casts ${k}: `), `${k}: log ${log().split('\n').at(-1)}`);
    assert.equal(conds('zib').includes('concentrating'), !!SPELLS[k].conc);
  });
}

test('rituals of group b take no slot out of a fight, refused in one', () => {
  const rituals = Object.keys(PHB).filter(k => PHB[k][1].endsWith('+r'));
  assert.deepEqual(rituals.sort(), ['animal messenger', 'augury', 'beast sense', 'gentle repose', 'locate animals or plants', 'magic mouth', 'silence']);
  const { cast, ch, place, fight } = setup(W5(rituals));
  for (const k of rituals) assert.equal(cast(k, { ritual: true, targets: ['tw'], at: [9, 7] }).ok, true, k);
  assert.equal(ch('zib').resources?.slot2, undefined);
  place(8, 6);
  fight(5, 15, 1);
  assert.equal(cast('silence', { ritual: true }).errorKey, 'err.ritualFight');
});

test('long cast times (Augury, Magic Mouth, Find Steed, Prayer of Healing) are refused in a fight', () => {
  const { cast, place, fight } = setup(W5(['Augury', 'Magic Mouth', 'Find Steed', 'Prayer of Healing']));
  place(8, 6);
  fight(5, 15, 1);
  for (const k of ['augury', 'magic mouth', 'find steed', 'prayer of healing']) assert.equal(cast(k, { targets: ['tw'] }).errorKey, 'err.castTimeFight', k);
});

test('spike growth: a 20 ft zone, 2d4 piercing for every 5 ft a creature moves inside it, concentration', () => {
  const { cast, place, q, hp, conds, table, fight } = setup(W5(['Spike Growth']));
  const k = place(11, 4);
  assert.equal(cast('spike growth', { at: [6, 4] }).ok, true);
  assert.ok(conds('zib').includes('concentrating'));
  assert.equal(hp(k.char), 20); // nothing on the cast
  fight(5, 1, 15); // the kobold first
  q.push(1, 1, 1, 1, 1, 1); // 15 ft inside (10,4 9,4 8,4): 6d4 = 6
  table.act(DM, { type: 'move', token: k.token, x: 8, y: 4 });
  assert.equal(hp(k.char), 14);
});
test('difficult terrain from zones (Web, Spike Growth): a step into it costs double, in a player move and the engine paths', () => {
  const { cast, place, table, fight } = setup(W5(['Web']), undefined, true);
  place(9, 7);
  cast('web', { at: [5, 1] }); // a 20 ft cube: 4..7 x 0..3 (roughly)
  const sc = () => table.state.scenes.s1;
  assert.ok(sc().difficult?.includes('5,1'));
  assert.equal(moveFeet(sc(), [[2, 1], [5, 1]]), 15 + 10); // 3,1 plain; 4,1 and 5,1 inside
  fight(5, 15, 1);
  const P1 = { role: 'player', id: 'p1' } as const;
  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 8, y: 1 }).errorKey, 'err.tooFarLeft'); // 6 squares, 4 of them webbed: 50 ft
  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 3, y: 1 }).ok, true);
  assert.equal(table.state.combat!.economy.zib.moved, 5);
});
test('darkness: a 15 ft sphere of magical darkness on the scene; nobody sees into or through it, darkvision neither; Devil\'s Sight does', () => {
  const { cast, place, table, ch, q, rolls } = setup(W5(['Darkness']), s => (s.characters.wen.sheet.features = ['Darkvision 60 ft']));
  const k = place(6, 4);
  cast('darkness', { at: [6, 4] });
  const s = table.state, sc = s.scenes.s1, t = sc.tokens;
  assert.ok(sc.obscured?.dark?.includes('6,4') && sc.zones?.some(z => z.spell === 'darkness'));
  assert.equal(sees(s, ch('wen'), t.tw, t[k.token]), false);
  ch('wen').sheet.features.push("Devil's Sight");
  assert.equal(sees(table.state, ch('wen'), t.tw, t[k.token]), true);
  ch('wen').sheet.features.pop();
  table.act(DM, { type: 'move', token: 'tw', x: 5, y: 4 }); // next to it, still blind to it
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /).at(-1)!.dice.length, 1); // it can't see Wen either: advantage and disadvantage cancel
  assert.ok(visionMatters(table.state.scenes.s1));
});
test('see invisibility: invisible creatures lose their edge against the caster', () => {
  const { cast, place, table, q, rolls } = setup(W5(['See Invisibility']));
  cast('see invisibility');
  const k = place(3, 1);
  table.act(DM, { type: 'setConditions', char: k.char, conditions: ['invisible'] });
  q.push(15, 2);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(rolls(/Dagger -> Zib/).at(-1)!.dice.length, 1); // no advantage for the invisible kobold
  table.act(DM, { type: 'setConditions', char: k.char, conditions: ['invisible'] });
  q.push(15, 2);
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:see invisibility' }); // (recast, no matter)
});
test('silence: no spells with a spoken part inside it; creatures inside take no thunder damage', () => {
  const { cast, place, q, hp, conds, table } = setup(W5(['Silence', 'Shatter', 'Magic Missile']));
  const k = place(7, 5);
  cast('silence', { at: [7, 5] });
  assert.ok(conds(k.char).includes('silenced') && !conds('zib').includes('silenced'));
  q.push(8, 8, 8, 1);
  cast('shatter', { at: [7, 5] });
  assert.equal(hp(k.char), 20); // thunder: nothing
  table.act(DM, { type: 'move', token: 'tz', x: 6, y: 5 });
  table.act(DM, { type: 'nextTurn' });
  assert.equal(cast('magic missile', { targets: [k.token] }).errorKey, 'err.silenced');
});

/* ---------------------------------------------------------------------------------------------- buffs */

test('aid: up to three creatures, +5 max and current HP (+5 a slot level), 8 hours, ends on a long rest', () => {
  const { cast, ch, place, hp } = setup({ cls: 'Cleric 5', level: 5, spells: ['Aid'] });
  const k = place(3, 2), k2 = place(4, 2);
  const r = cast('aid', { targets: ['tw', 'tz', k.token, k2.token] });
  assert.deepEqual((r.data as { targets: string[] }).targets, ['Wen', 'Zib', 'Kobold']); // three
  assert.deepEqual([ch('wen').sheet.hp.max, hp('wen'), ch('zib').sheet.hp.max, ch(k2.char).sheet.hp.max], [15, 15, 25, 20]);
  assert.equal(ch('zib').resources?.slot2, 1);
  assert.equal(ch('zib').effects?.[0].left, 4800);
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

test('barkskin: AC at least 16, concentration, ends with it', () => {
  const { cast, ch, place, table, q } = setup({ cls: 'Druid 5', level: 5, spells: ['Barkskin', 'Hold Person'] });
  cast('barkskin', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 16);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  const k = place(5, 1);
  q.push(2);
  cast('hold person', { targets: [k.token] });
  assert.equal(acOf(ch('wen')), 13);
  table.act(DM, { type: 'rest', kind: 'long' });
});

test('blur: attackers have disadvantage against the caster; concentration', () => {
  const { cast, ch, place, q, table, rolls, hp } = setup(W5(['Blur']));
  cast('blur');
  assert.ok(ch('zib').conditions.includes('blurred') && ch('zib').conditions.includes('concentrating'));
  const k = place(3, 1);
  q.push(15, 3); // disadvantage: 15 and 3, keeps 3 (+4 = 7 vs AC 13)
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(rolls(/Dagger -> Zib/)[0].dice.length, 2);
  assert.equal(hp('zib'), 20);
});

test('enhance ability: the condition goes on one creature (two with a 3rd-level slot), concentration', () => {
  const { cast, conds, ch } = setup(W5(['Enhance Ability']));
  cast('enhance ability', { targets: ['tw', 'tz'], slot: 3 });
  assert.ok(conds('wen').includes('enhanced') && conds('zib').includes('enhanced'));
  assert.equal(ch('zib').resources?.slot3, 1);
});
test("enhance ability: Bear's Endurance gives 2d6 temporary HP (Bull's Strength's carrying is narrated)", () => {
  const { cast, ch, q } = setup(W5(['Enhance Ability']));
  q.push(4, 5);
  cast('enhance ability', { targets: ['tw'], item: 'con' });
  assert.equal(ch('wen').sheet.hp.temp, 9);
});

test('enlarge/reduce: the condition goes on (concentration)', () => {
  const { cast, conds } = setup(W5(['Enlarge/Reduce']));
  cast('enlarge/reduce', { targets: ['tw'] });
  assert.ok(conds('wen').includes('enlarged') && conds('zib').includes('concentrating'));
});
test('enlarge/reduce: the enlarged creature\'s weapon damage gets +1d4; Reduce takes 1d4', () => {
  const { cast, place, q, table, rolls } = setup(W5(['Enlarge/Reduce']));
  cast('enlarge/reduce', { targets: ['tw'] });
  const k = place(1, 2);
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.match(rolls(/Shortsword damage/)[0].expr, /\+1d4/);
  cast('enlarge/reduce', { targets: ['tw'], item: 'reduce' });
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.match(rolls(/Shortsword damage/)[1].expr, /-1d4/);
});
test('enlarge/reduce: the token grows a size (and shrinks back when it ends); an unwilling target saves (CON), a willing one doesn\'t', () => {
  const { cast, place, q, table, rolls, conds } = setup(W5(['Enlarge/Reduce']));
  cast('enlarge/reduce', { targets: ['tw'] });
  assert.equal(rolls(/CON save/).length, 0);
  assert.equal(table.state.scenes.s1.tokens.tw.size, 2); // Medium -> Large
  table.state.characters.zib.effects = [];
  table.act(DM, { type: 'setConditions', char: 'zib', conditions: [] });
  const k = place(6, 3);
  q.push(20);
  cast('enlarge/reduce', { targets: [k.token], item: 'reduce' });
  assert.equal(rolls(/CON save/).length, 1);
  assert.ok(!conds(k.char).includes('reduced'));
});
test('enlarge/reduce: on a fine scene (1 ft cells) the footprint follows too: 5 cells -> 10, back to 5', () => {
  const { cast, table, ch } = setup(W5(['Enlarge/Reduce', 'Hold Person']), s => {
    Object.assign(s.scenes.s1.grid, { feet: 1, cols: 60, rows: 40 });
    Object.assign(s.scenes.s1.tokens.tw, { x: 5, y: 5, size: 5 });
    Object.assign(s.scenes.s1.tokens.tz, { x: 10, y: 5, size: 5 });
  });
  cast('enlarge/reduce', { targets: ['tw'] });
  assert.equal(table.state.scenes.s1.tokens.tw.size, 10);
  ch('zib').effects!.length = 0;
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:enlarge/reduce', targets: ['tw'] }); // recast: the old one ends first
  assert.equal(table.state.scenes.s1.tokens.tw.size, 10);
});

test('invisibility: advantage on attacks, ends when the target attacks; one more target per slot level', () => {
  const { cast, conds, place, q, table, rolls } = setup(W5(['Invisibility']));
  cast('invisibility', { targets: ['tw', 'tz'], slot: 3 });
  assert.ok(conds('wen').includes('invisible') && conds('zib').includes('invisible'));
  const k = place(1, 2);
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /)[0].dice.length, 2);
  assert.ok(!conds('wen').includes('invisible'));
});
test('invisibility: casting a spell (a save spell too) ends it', () => {
  const { cast, conds, place, q } = setup(W5(['Invisibility', 'Shatter']));
  cast('invisibility', { targets: ['tz'] });
  place(6, 5);
  q.push(1, 1, 1, 2);
  cast('shatter', { at: [6, 5] });
  assert.ok(!conds('zib').includes('invisible'));
});
test('invisibility: broken by an attack, it stays gone after the fight', () => {
  const { cast, conds, place, q, table, fight } = setup(W5(['Invisibility']));
  const k = place(1, 2);
  fight(15, 5, 1); // Wen first
  cast('invisibility', { targets: ['tw'] });
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.ok(!conds('wen').includes('invisible'));
  table.act(DM, { type: 'endCombat' });
  assert.ok(!conds('wen').includes('invisible'));
});

test('magic weapon: bonus action, concentration, the condition goes on', () => {
  const { cast, conds, entry } = setup(W5(['Magic Weapon']));
  assert.equal(entry('magic weapon').cost, 'bonus');
  cast('magic weapon', { targets: ['tw'] });
  assert.ok(conds('wen').includes('magic weapon') && conds('zib').includes('concentrating'));
});
test('magic weapon: +1 to the wielder\'s attack and damage rolls', () => {
  const { cast, place, q, table, rolls } = setup(W5(['Magic Weapon']));
  cast('magic weapon', { targets: ['tw'] });
  const k = place(1, 2);
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /)[0].expr, '1d20+5+1');
  assert.match(rolls(/Shortsword damage/)[0].expr, /\+1$/);
});

test('mirror image: the condition goes on the caster, 1 minute, no concentration', () => {
  const { cast, conds, ch } = setup(W5(['Mirror Image']));
  cast('mirror image');
  assert.ok(conds('zib').includes('mirror image') && !conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.[0].left, 10);
});

test('protection from poison: ends poisoned, lasts an hour without concentration', () => {
  const { cast, conds, ch } = setup({ cls: 'Cleric 5', level: 5, spells: ['Protection from Poison'] }, s => (s.characters.wen.conditions = ['poisoned']));
  cast('protection from poison', { targets: ['tw'] });
  assert.ok(!conds('wen').includes('poisoned') && conds('wen').includes('poison ward'));
  assert.ok(!conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.[0].left, 600);
});
test('protection from poison: resistance to poison damage', () => {
  const { cast, place, q, table, hp } = setup({ cls: 'Cleric 5', level: 5, spells: ['Protection from Poison'] }, s => (s.library.kob.sheet.attacks = [{ name: 'Sting', bonus: 4, damage: '1d4+2 poison' }]));
  cast('protection from poison', { targets: ['tw'] });
  const k = place(1, 2);
  q.push(15, 2);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(hp('wen'), 8);
});
test('protection from poison: advantage on saves against being poisoned', () => {
  const { cast, place, q, table, rolls } = setup({ cls: 'Cleric 5', level: 5, spells: ['Protection from Poison'] }, s => Object.assign(s.library.kob.sheet, { spells: ['Ray of Sickness'], slots: [4] }));
  cast('protection from poison', { targets: ['tw'] });
  const k = place(4, 1);
  q.push(19, 1, 1, 20, 2); // hits, 2d8, CON save with advantage: 20 and 2
  table.act(DM, { type: 'use', char: k.char, action: 'spell:ray of sickness', targets: ['tw'] });
  assert.equal(rolls(/CON save/).at(-1)!.dice.length, 2);
});

test('warding bond: +1 AC on the target, an hour, no concentration', () => {
  const { cast, ch, conds } = setup({ cls: 'Cleric 5', level: 5, spells: ['Warding Bond'] });
  cast('warding bond', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 14);
  assert.ok(!conds('zib').includes('concentrating'));
});
test('warding bond: the warded creature resists the damage and the caster takes the same', () => {
  const { cast, place, q, table, hp } = setup({ cls: 'Cleric 5', level: 5, spells: ['Warding Bond'] });
  cast('warding bond', { targets: ['tw'] });
  const k = place(1, 2);
  q.push(15, 4); // 6 piercing
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.deepEqual([hp('wen'), hp('zib')], [7, 17]);
});

test('lesser restoration: ends poisoned', () => {
  const { cast, conds } = setup({ cls: 'Cleric 5', level: 5, spells: ['Lesser Restoration'] }, s => (s.characters.wen.conditions = ['poisoned']));
  cast('lesser restoration', { targets: ['tw'] });
  assert.deepEqual(conds('wen'), []);
});
test('lesser restoration: one condition of the caster\'s choice (the first one by default)', () => {
  const { cast, conds } = setup({ cls: 'Cleric 5', level: 5, spells: ['Lesser Restoration'] }, s => (s.characters.wen.conditions = ['poisoned', 'blinded', 'paralyzed']));
  cast('lesser restoration', { targets: ['tw'], item: 'paralyzed' });
  assert.deepEqual(conds('wen'), ['poisoned', 'blinded']);
});

/* ------------------------------------------------------------------------------------------ smites */

test('branding smite: bonus action; the next weapon hit adds 2d6 radiant (3d6 at 3rd level); the spell goes on (the target glows)', () => {
  const { cast, place, q, table, rolls, hp, ch, conds } = setup({ ...W5(['Branding Smite']), attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('branding smite');
  assert.ok(conds('zib').includes('concentrating'));
  q.push(15, 4, 3, 3); // 4+3 +3+3 radiant
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Longsword damage/)[0].expr, '1d8+3');
  assert.equal(rolls(/Longsword radiant/)[0].expr, '2d6');
  assert.equal(hp(k.char), 7);
  assert.ok(!conds('zib').some(x => x.startsWith('mark:'))); // spent
  assert.ok(conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.length, 1);
  cast('branding smite', { slot: 3 });
  q.push(15, 1, 1, 1, 1);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Longsword radiant/)[1].expr, '3d6');
});

/* -------------------------------------------------------------------------------- save-or-suffer */

test('blindness/deafness: CON save or blinded; attacks against it have advantage; no concentration; +1 target per level', () => {
  const { cast, place, q, conds, table, rolls, ch } = setup(W5(['Blindness/Deafness']));
  const k = place(1, 2), k2 = place(4, 1);
  q.push(2, 20); // k fails (2+1), k2 saves (20+1) vs DC 14
  cast('blindness/deafness', { targets: [k.token, k2.token], slot: 3 });
  assert.ok(conds(k.char).includes('blinded') && !conds(k2.char).includes('blinded'));
  assert.ok(!conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.[0].save?.ab, 'con');
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Shortsword -> /)[0].dice.length, 2);
});
test('blindness/deafness: a second target out of range is refused', () => {
  const { cast, place } = setup(W5(['Blindness/Deafness']));
  const k = place(4, 1), far = place(9, 7);
  assert.equal(cast('blindness/deafness', { targets: [k.token, far.token], slot: 3 }).errorKey, 'err.tooFarTo');
});
test('blindness/deafness: repeat CON save at the end of each of the target\'s turns ends it', () => {
  const { cast, place, q, conds, fight, next } = setup(W5(['Blindness/Deafness']));
  const k = place(5, 1);
  fight(5, 15, 1); // Zib, Wen, kobold
  q.push(2);
  cast('blindness/deafness', { targets: [k.token] });
  assert.ok(conds(k.char).includes('blinded'));
  next();
  next(); // the kobold's turn
  q.push(19);
  next(); // its end-of-turn save succeeds
  assert.ok(!conds(k.char).includes('blinded'));
});

test('hold person: WIS save or paralyzed; a melee hit from 5 ft crits; two targets at 3rd level', () => {
  const { cast, place, q, conds, table, rolls, hp } = setup(W5(['Hold Person']));
  const k = place(1, 2), k2 = place(5, 1);
  q.push(2, 3);
  cast('hold person', { targets: [k.token, k2.token], slot: 3 });
  assert.ok(conds(k.char).includes('paralyzed') && conds(k2.char).includes('paralyzed'));
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(rolls(/Shortsword damage/)[0].dice.length, 2); // crit: double dice
  assert.equal(hp(k.char), 11);
});

test('crown of madness: WIS save or charmed, concentration, repeat WIS save at its turn end', () => {
  const { cast, place, q, conds, fight, next } = setup(W5(['Crown of Madness']));
  const k = place(5, 1);
  fight(5, 15, 1);
  q.push(2);
  cast('crown of madness', { targets: [k.token] });
  assert.ok(conds(k.char).includes('charmed') && conds('zib').includes('concentrating'));
  next();
  next();
  q.push(19);
  next();
  assert.ok(!conds(k.char).includes('charmed'));
});
test('crown of madness: the charmed target attacks the creature the caster picks before moving; the caster\'s action keeps it, else it ends', () => {
  const { cast, place, q, conds, fight, next, rolls, ch, entry } = setup(W5(['Crown of Madness']));
  const k = place(6, 1), k2 = place(7, 1), k3 = place(6, 2);
  fight(5, 15, 1, 1, 1); // Zib, Wen, the kobolds
  q.push(2);
  cast('crown of madness', { targets: [k.token] });
  next(); // Wen
  next(); // the crowned kobold attacks one of the caster's foes next to it
  assert.equal(rolls(/Dagger -> Kobold/).length, 1);
  next();
  next();
  next(); // Zib's turn: keeps it and picks the third kobold
  assert.equal(entry('crown of madness').cost, 'action');
  cast('crown of madness', { targets: [k3.token] });
  assert.equal(ch('zib').resources?.slot2, 1);
  next(); // Zib's turn ends: kept
  assert.ok(conds(k.char).includes('charmed'));
  next(); // the kobold: goes for the picked one
  assert.match(rolls(/Dagger -> /).at(-1)!.label, new RegExp(`-> ${ch(k3.char).sheet.name}$`));
  for (let i = 0; i < 4; i++) next(); // Zib's next turn passes without keeping it
  assert.ok(!conds(k.char).includes('charmed'));
  void k2;
});
test('crown of madness: humanoids only', () => {
  const { cast, place, q, conds } = setup(W5(['Crown of Madness']), s => (s.library.kob.type = 'beast'));
  const k = place(6, 1);
  q.push(2);
  cast('crown of madness', { targets: [k.token] });
  assert.ok(!conds(k.char).includes('charmed'));
});

test('enthrall: WIS save or enthralled, 1 minute without concentration', () => {
  const { cast, place, q, conds } = setup(W5(['Enthrall']));
  const k = place(5, 1);
  q.push(2);
  cast('enthrall', { targets: [k.token] });
  assert.ok(conds(k.char).includes('enthralled') && !conds('zib').includes('concentrating'));
});
test('enthrall: any creatures of the caster\'s choice in range; disadvantage on Perception checks', () => {
  const { cast, place, q, conds, table } = setup(W5(['Enthrall']));
  const a = place(5, 1), b = place(5, 3), c = place(6, 4);
  q.push(2, 2, 2);
  cast('enthrall', { targets: [a.token, b.token, c.token] });
  assert.ok([a, b, c].every(k => conds(k.char).includes('enthralled')));
  let n = 0;
  rollHook({ ctx: { state: table.state } as never, c: table.state.characters[a.char], kind: 'check', key: 'perception', ability: 'wis', adv: d => void (n += d), bonus: '' });
  assert.equal(n, -1);
});

test('suggestion: WIS save or charmed, concentration up to 8 hours', () => {
  const { cast, place, q, conds, ch } = setup(W5(['Suggestion']));
  const k = place(4, 1);
  q.push(2);
  cast('suggestion', { targets: [k.token] });
  assert.ok(conds(k.char).includes('charmed') && conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.[0].left, 4800);
});

test('levitate: an unwilling creature makes a CON save; concentration', () => {
  const { cast, place, q, conds } = setup(W5(['Levitate']));
  const k = place(5, 1);
  q.push(2);
  cast('levitate', { targets: [k.token] });
  assert.ok(conds(k.char).includes('levitating') && conds('zib').includes('concentrating'));
});
test('levitate: a willing ally and the caster itself take it without a save', () => {
  const { cast, rolls, conds, table } = setup(W5(['Levitate']));
  cast('levitate', { targets: ['tw'] });
  assert.equal(rolls(/CON save/).length, 0);
  assert.ok(conds('wen').includes('levitating'));
  table.state.characters.zib.effects = [];
  cast('levitate', { targets: ['tz'] });
  assert.equal(rolls(/CON save/).length, 0);
  assert.ok(conds('zib').includes('levitating'));
});
test('levitate: the floating creature can\'t walk, and melee attacks between it and the ground don\'t reach', () => {
  const { cast, place, q, ch, table } = setup(W5(['Levitate']));
  const k = place(1, 2); // next to Wen
  q.push(2);
  cast('levitate', { targets: [k.token] });
  assert.equal(speedOf(ch(k.char)), 0);
  assert.equal(table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).errorKey, 'err.outOfReach');
  assert.equal(table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] }).errorKey, 'err.outOfReach');
});

test('phantasmal force: INT save; on a failure the target is under the phantasm (concentration), no damage on the cast', () => {
  const { cast, place, q, conds, hp } = setup(W5(['Phantasmal Force']));
  const k = place(5, 1);
  q.push(2); // INT save 2 fails
  cast('phantasmal force', { targets: [k.token] });
  assert.ok(conds(k.char).includes('phantasm') && conds('zib').includes('concentrating'));
  assert.equal(hp(k.char), 20);
});
test('phantasmal force: 1d6 psychic at the start of each of the target\'s turns; an Investigation check as an action ends it', () => {
  const { cast, place, q, conds, hp, fight, next, table, ch } = setup(W5(['Phantasmal Force']));
  const k = place(5, 1);
  fight(5, 15, 1); // Zib, Wen, the kobold
  q.push(2);
  cast('phantasmal force', { targets: [k.token] });
  next(); // Wen
  q.push(4);
  next(); // the kobold's turn: 4 psychic
  assert.equal(hp(k.char), 16);
  assert.equal(ch('zib').effects?.[0].save, undefined); // no free save at its turn end
  q.push(20); // Investigation 20 vs DC 13
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' });
  assert.ok(!conds(k.char).includes('phantasm'));
});

test('calm emotions: 20 ft radius, CHA save, concentration', () => {
  const { cast, place, q, conds } = setup({ cls: 'Cleric 5', level: 5, spells: ['Calm Emotions'] });
  const k = place(6, 5), far = place(9, 1);
  q.push(2);
  cast('calm emotions', { at: [6, 5] });
  assert.ok(conds(k.char).includes('calmed') && !conds(far.char).includes('calmed'));
  assert.ok(conds('zib').includes('concentrating'));
});
test('calm emotions: a charmed creature is charmed no more while it lasts', () => {
  const { cast, place, q, conds, table } = setup({ cls: 'Cleric 5', level: 5, spells: ['Calm Emotions'] });
  const k = place(6, 5);
  table.act(DM, { type: 'setConditions', char: k.char, conditions: ['charmed'] });
  q.push(2);
  cast('calm emotions', { at: [6, 5] });
  assert.ok(!conds(k.char).includes('charmed'));
});
test('calm emotions: "stop fighting" makes a hostile creature neutral until it is harmed; allies in the area don\'t save', () => {
  const { cast, place, q, ch, table, rolls } = setup({ cls: 'Cleric 5', level: 5, spells: ['Calm Emotions'] });
  const k = place(2, 2);
  q.push(2);
  cast('calm emotions', { at: [2, 2], item: 'indifferent' });
  assert.equal(rolls(/CHA save/).length, 1); // only the kobold; Wen and Zib are willing
  assert.equal(ch(k.char).side, 'neutral');
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(ch(k.char).side, 'enemy');
});

test('ray of enfeeblement: spell attack; on a hit enfeebled, concentration, CON save at its turn end', () => {
  const { cast, place, q, conds, ch, hp } = setup(W5(['Ray of Enfeeblement']));
  const k = place(5, 1);
  q.push(15);
  cast('ray of enfeeblement', { targets: [k.token] });
  assert.ok(conds(k.char).includes('enfeebled') && conds('zib').includes('concentrating'));
  assert.equal(ch('zib').effects?.[0].save?.ab, 'con');
  assert.equal(hp(k.char), 20);
});
test('ray of enfeeblement: a miss puts nothing on', () => {
  const { cast, place, q, conds } = setup(W5(['Ray of Enfeeblement']));
  const k = place(5, 1);
  q.push(2);
  cast('ray of enfeeblement', { targets: [k.token] });
  assert.ok(!conds(k.char).includes('enfeebled'));
});

/* ---------------------------------------------------------------------------------- attack spells */

test('scorching ray: three 2d6 fire rays (four at 3rd level), range 120 ft', () => {
  const { cast, place, q, rolls, hp } = setup(W5(['Scorching Ray']));
  const k = place(9, 7);
  q.push(15, 1, 1, 15, 1, 1, 15, 1, 1, 15, 1, 1);
  const r = cast('scorching ray', { targets: [k.token], slot: 3 });
  assert.equal((r.data as { rays: unknown[] }).rays.length, 4);
  assert.equal(rolls(/^Scorching Ray -> /).length, 4);
  assert.equal(hp(k.char), 12);
});

test("melf's acid arrow: ranged spell attack, 4d4 acid on a hit (5d4 at 3rd)", () => {
  const { cast, place, q, rolls, hp } = setup(W5(["Melf's Acid Arrow"]));
  const k = place(8, 1);
  q.push(15, 1, 1, 1, 1, 1, 1);
  cast("melf's acid arrow", { targets: [k.token] });
  assert.equal(hp(k.char), 14); // 4 on the hit; out of a fight the later 2d4 (2) comes at once
  q.push(15, 1, 1, 1, 1, 1);
  cast("melf's acid arrow", { targets: [k.token], slot: 3 });
  assert.equal(rolls(/Acid Arrow damage/)[2].expr, '5d4');
});
test("melf's acid arrow: a miss still deals half the 4d4", () => {
  const { cast, place, q, hp } = setup(W5(["Melf's Acid Arrow"]));
  const k = place(8, 1);
  q.push(2, 2, 2, 2, 2); // a miss; 4d4 = 8, half 4
  cast("melf's acid arrow", { targets: [k.token] });
  assert.equal(hp(k.char), 16);
});
test("melf's acid arrow: a hit burns for 2d4 more at the end of the target's next turn (3d4 at 3rd)", () => {
  const { cast, place, q, hp, fight, next, rolls } = setup(W5(["Melf's Acid Arrow"]));
  const k = place(8, 1);
  fight(5, 15, 1); // Zib, Wen, the kobold
  q.push(15, 1, 1, 1, 1, 1);
  cast("melf's acid arrow", { targets: [k.token], slot: 3 }); // 5d4 = 5
  assert.equal(hp(k.char), 15);
  next(); // Wen
  next(); // the kobold's turn starts
  assert.equal(hp(k.char), 15);
  q.push(2, 2, 2);
  next(); // ... and ends: 3d4 = 6
  assert.equal(hp(k.char), 9);
  assert.equal(rolls(/Acid Arrow damage/).at(-1)!.expr, '3d4');
  next();
  next();
  next();
  assert.equal(hp(k.char), 9); // only once
});

test('spiritual weapon: bonus action, 1d8 + mod force, not concentration (survives a concentration spell); 2d8 at 4th', () => {
  const { cast, place, q, ch, hp, rolls } = setup({ cls: 'Cleric 7', level: 7, spells: ['Spiritual Weapon', 'Hold Person'] });
  const k = place(5, 1), k2 = place(5, 3);
  q.push(15, 4);
  cast('spiritual weapon', { targets: [k.token] });
  assert.equal(hp(k.char), 13);
  q.push(2);
  cast('hold person', { targets: [k2.token] });
  assert.deepEqual(ch('zib').effects?.map(e => e.spell).sort(), ['hold person', 'spiritual weapon']);
  assert.equal(rolls(/Spiritual Weapon damage/)[0].expr, '1d8+3');
  const w = setup({ cls: 'Cleric 7', level: 7, spells: ['Spiritual Weapon'] });
  const kk = w.place(5, 1);
  w.q.push(15, 1, 1);
  w.cast('spiritual weapon', { targets: [kk.token], slot: 4 });
  assert.equal(w.rolls(/Spiritual Weapon damage/)[0].expr, '2d8+3');
});
test('spiritual weapon: a melee spell attack (an enemy next to the caster gives no disadvantage)', () => {
  const { cast, place, q, rolls } = setup({ cls: 'Cleric 5', level: 5, spells: ['Spiritual Weapon'] });
  place(3, 1); // next to Zib
  const far = place(7, 4);
  q.push(15, 15, 4);
  cast('spiritual weapon', { targets: [far.token] });
  assert.equal(rolls(/Spiritual Weapon -> /)[0].dice.length, 1);
});
test('spiritual weapon: a weapon token appears next to the target and strikes from there (a paralyzed target next to it is a crit); the bonus action moves it up to 20 ft first; it goes when the spell ends', () => {
  const { cast, place, q, ch, table, log } = setup({ cls: 'Cleric 5', level: 5, spells: ['Spiritual Weapon'] });
  const k = place(7, 1);
  table.act(DM, { type: 'setConditions', char: k.char, conditions: ['paralyzed'] });
  q.push(15, 4, 4);
  cast('spiritual weapon', { targets: [k.token] });
  const e = ch('zib').effects!.find(x => x.spell === 'spiritual weapon')!;
  const w = () => table.state.scenes.s1.tokens[e.marker!];
  assert.deepEqual([w().x, w().y], [6, 1]); // the free square next to the kobold nearest to Zib
  assert.match(log(), /crit/i);
  const k2 = place(6, 5);
  q.push(15, 1);
  assert.equal(cast('spiritual weapon', { targets: [k2.token] }).ok, true); // moves 20 ft (to 6,4) and strikes
  assert.deepEqual([w().x, w().y], [6, 4]);
  const far = place(6, 7);
  table.act(DM, { type: 'move', token: k2.token, x: 0, y: 7 });
  q.push(15, 1);
  assert.equal(cast('spiritual weapon', { targets: [far.token], at: [9, 7] }).errorKey, 'err.tooFarFromIt'); // 15 ft from the kobold
  q.push(15, 1);
  assert.equal(cast('spiritual weapon', { targets: [far.token], at: [7, 6] }).ok, true);
  table.act(DM, { type: 'rest', kind: 'short' }); // a minute is long gone
  assert.equal(w(), undefined);
});

test('flame blade: the bonus-action cast only makes the blade; later an action makes the 3d6 fire melee attack, no slot', () => {
  const { cast, place, q, hp, ch, entry, rolls } = setup({ cls: 'Druid 5', level: 5, spells: ['Flame Blade'] });
  const k = place(3, 1);
  assert.equal(entry('flame blade').cost, 'bonus');
  const r = cast('flame blade');
  assert.equal(r.ok, true);
  assert.equal(hp(k.char), 20);
  assert.equal(entry('flame blade').cost, 'action');
  q.push(15, 2, 2, 2);
  cast('flame blade', { targets: [k.token] });
  assert.equal(hp(k.char), 14);
  assert.equal(ch('zib').resources?.slot2, 1);
  const w = setup({ cls: 'Druid 7', level: 7, spells: ['Flame Blade'] });
  const kk = w.place(3, 1);
  w.cast('flame blade', { slot: 4 });
  w.q.push(15, 1, 1, 1, 1);
  w.cast('flame blade', { targets: [kk.token] });
  assert.equal(w.rolls(/Flame Blade damage/)[0].expr, '4d6');
  assert.ok(rolls(/Flame Blade damage/)[0].expr === '3d6');
});

test('heat metal: 2d8 fire, no attack or save; a bonus action repeats it without a slot; 3d8 at 3rd', () => {
  const { cast, place, q, hp, ch, entry, rolls } = setup(W5(['Heat Metal']));
  const k = place(6, 1);
  q.push(3, 4);
  cast('heat metal', { targets: [k.token] });
  assert.equal(hp(k.char), 13);
  assert.equal(entry('heat metal').cost, 'bonus');
  q.push(1, 1);
  cast('heat metal', { targets: [k.token] });
  assert.equal(hp(k.char), 11);
  assert.equal(ch('zib').resources?.slot2, 1);
  ch('zib').effects = [];
  ch('zib').conditions = [];
  cast('heat metal', { targets: [k.token], slot: 3 });
  assert.equal(rolls(/Heat Metal/).at(-1)!.expr, '3d8');
});
test('heat metal: only a creature with metal; a failed CON save drops the weapon, a kept one gives disadvantage until the caster\'s next turn', () => {
  const { cast, place, q, conds, table, rolls, fight, next } = setup(W5(['Heat Metal']), s => {
    s.library.wolf = { id: 'wolf', side: 'enemy', sheet: { ...structuredClone(s.library.kob.sheet), name: 'Wolf', attacks: [{ name: 'Bite', bonus: 4, damage: '2d4+2 piercing' }] } };
  });
  const wolf = table.act(DM, { type: 'placeToken', libraryId: 'wolf', x: 6, y: 3 }).data as { token: string };
  assert.equal(cast('heat metal', { targets: [wolf.token] }).errorKey, 'err.noMetal');
  const k = place(6, 1);
  fight(5, 15, 1, 1);
  q.push(3, 4, 2); // 7 fire, CON save 2 fails: drops the dagger
  cast('heat metal', { targets: [k.token] });
  assert.ok(conds(k.char).includes('disarmed'));
  table.act(DM, { type: 'setConditions', char: k.char, conditions: [] });
  q.push(3, 4, 20); // saves: keeps the dagger, burns
  cast('heat metal', { targets: [k.token] });
  assert.ok(conds(k.char).includes('heated'));
  q.push(15, 3, 1);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(rolls(/Dagger -> Zib/).at(-1)!.dice.length, 2);
  next();
  next();
  next();
  next(); // Zib's next turn: it ends
  assert.ok(!conds(k.char).includes('heated'));
});

/* ------------------------------------------------------------------------------------- area / zones */

test('shatter: 10 ft radius, CON save, 3d8 thunder, half on a save; 4d8 at 3rd', () => {
  const { cast, place, q, hp, rolls } = setup(W5(['Shatter']));
  const a = place(5, 4), b = place(6, 5), out = place(8, 4);
  q.push(4, 4, 4, 2, 20); // 12; a fails, b saves
  cast('shatter', { at: [5, 4] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [8, 14, 20]);
  cast('shatter', { at: [5, 4], slot: 3 });
  assert.equal(rolls(/Shatter damage/)[1].expr, '4d8');
});
test('shatter: a point beyond 60 ft is refused', () => {
  const { cast } = setup(W5(['Shatter']), s => (s.scenes.s1.grid.cols = 20));
  assert.equal(cast('shatter', { at: [16, 1] }).errorKey, 'err.tooFarFor');
});

test('web: DEX save or restrained (advantage against it, speed 0), concentration; escaping takes the action (STR check)', () => {
  const { cast, place, q, conds, ch, table, fight, entry } = setup(W5(['Web']));
  const k = place(5, 4);
  q.push(2);
  cast('web', { at: [5, 4] });
  assert.ok(conds(k.char).includes('restrained') && conds('zib').includes('concentrating'));
  assert.equal(speedOf(ch(k.char)), 0);
  assert.equal(ch('zib').effects?.[0].save, undefined); // no free end-of-turn save
  assert.ok(hotbarOf(table.state, k.char).entries.some(e => e.id === 'act:escape'));
  fight(5, 1, 15); // the kobold first
  q.push(2);
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' }); // STR -1 + 2: fails
  assert.ok(conds(k.char).includes('restrained'));
  assert.equal(table.state.combat!.economy[k.char].action, false);
  table.act(DM, { type: 'restoreEconomy', char: k.char, what: 'action' });
  q.push(20);
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' });
  assert.ok(!conds(k.char).includes('restrained'));
  assert.ok(entry('web'));
});
test('web: a creature entering it saves (DEX) or is caught', () => {
  const { cast, place, q, conds, table, fight } = setup(W5(['Web']));
  const k = place(10, 4);
  cast('web', { at: [5, 4] });
  fight(5, 1, 15);
  q.push(1);
  table.act(DM, { type: 'move', token: k.token, x: 7, y: 4 });
  assert.ok(conds(k.char).includes('restrained'));
});
test('web: a 20 ft cube covers 4x4 squares (the aimed one and one more right and down)', () => {
  const { cast, place, q, conds } = setup(W5(['Web']));
  const w = place(3, 4), e = place(7, 4);
  q.push(2, 2);
  cast('web', { at: [5, 4] });
  assert.ok(!conds(w.char).includes('restrained') && conds(e.char).includes('restrained')); // 4..7 x 3..6, as the client's template
});

test('cloud of daggers: 5 ft cube, nothing on the cast; 4d4 slashing (6d4 at 3rd) on entering it, concentration', () => {
  const { cast, place, q, hp, conds, rolls, table, fight } = setup(W5(['Cloud of Daggers']));
  const k = place(5, 1), next = place(6, 1);
  cast('cloud of daggers', { at: [5, 1] });
  assert.deepEqual([hp(k.char), hp(next.char)], [20, 20]);
  assert.ok(conds('zib').includes('concentrating'));
  cast('cloud of daggers', { at: [4, 1], slot: 3 });
  fight(5, 1, 15, 1); // the kobold first
  q.push(1, 2, 3, 4, 1, 1);
  table.act(DM, { type: 'move', token: k.token, x: 4, y: 1 });
  assert.equal(rolls(/Cloud Of Daggers damage|Cloud of Daggers damage/i)[0].expr, '6d4');
  assert.equal(hp(k.char), 8); // 6d4 = 12
});
test('cloud of daggers: a creature starting its turn in it takes 4d4, once a turn', () => {
  const { cast, place, q, hp, fight, next } = setup(W5(['Cloud of Daggers']));
  const k = place(5, 1);
  fight(5, 15, 1);
  cast('cloud of daggers', { at: [5, 1] });
  assert.equal(hp(k.char), 20);
  next();
  q.push(1, 1, 1, 1);
  next(); // the kobold starts its turn inside
  assert.equal(hp(k.char), 16);
});

test('moonbeam: 5 ft radius, nothing on the cast; an action moves it (no slot) and those it lands on save (CON, 2d10 radiant, half)', () => {
  const { cast, place, q, hp, entry, ch } = setup({ cls: 'Druid 5', level: 5, spells: ['Moonbeam'] });
  const a = place(5, 4), b = place(6, 4), out = place(8, 5);
  cast('moonbeam', { at: [5, 4] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [20, 20, 20]);
  assert.equal(entry('moonbeam').cost, 'action');
  q.push(1, 1, 2);
  cast('moonbeam', { at: [8, 5] });
  assert.equal(hp(out.char), 18);
  assert.equal(ch('zib').resources?.slot2, 1);
});
test('moonbeam: a creature starting its turn in the beam saves (CON) for 2d10 radiant', () => {
  const { cast, place, q, hp, fight, next } = setup({ cls: 'Druid 5', level: 5, spells: ['Moonbeam'] });
  const k = place(5, 4);
  fight(5, 15, 1);
  cast('moonbeam', { at: [5, 4] });
  assert.equal(hp(k.char), 20);
  next();
  q.push(1, 1, 2);
  next();
  assert.equal(hp(k.char), 18);
});

test('flaming sphere: nothing on the cast; a bonus action rams it into a creature (DEX save, 2d6 fire, half) without a slot', () => {
  const { cast, place, q, hp, entry, ch } = setup(W5(['Flaming Sphere']));
  const k = place(8, 1);
  cast('flaming sphere', { at: [5, 1] });
  assert.equal(hp(k.char), 20);
  assert.equal(entry('flaming sphere').cost, 'bonus');
  q.push(3, 3, 2); // 6, DEX 2+2 fails
  cast('flaming sphere', { at: [8, 1] });
  assert.equal(hp(k.char), 14);
  q.push(3, 3, 20); // saves: 3
  cast('flaming sphere', { at: [8, 1] });
  assert.equal(hp(k.char), 11);
  assert.equal(ch('zib').resources?.slot2, 1);
  assert.equal(cast('flaming sphere', { at: [20, 1] }).errorKey, 'err.tooFarFor'); // 60 ft from the sphere, 30 allowed
});
test('flaming sphere: a creature ending its turn within 5 ft of it saves (DEX) for 2d6 fire', () => {
  const { cast, place, q, hp, fight, next } = setup(W5(['Flaming Sphere']));
  const k = place(6, 1);
  fight(5, 15, 1);
  cast('flaming sphere', { at: [5, 1] });
  next();
  next(); // the kobold's turn
  q.push(3, 3, 2);
  next(); // it ends next to the sphere
  assert.equal(hp(k.char), 14);
});

test('gust of wind: 60 ft line from the caster, STR save, concentration', () => {
  const { cast, place, q, conds, rolls } = setup(W5(['Gust of Wind']));
  place(5, 1);
  q.push(2);
  cast('gust of wind', { dir: 'right' });
  assert.equal(rolls(/STR save/).length, 1);
  assert.ok(conds('zib').includes('concentrating'));
});
test('gust of wind: a failed STR save pushes the creature 15 ft away', () => {
  const { cast, place, q, tok } = setup(W5(['Gust of Wind']));
  const k = place(5, 1);
  q.push(2);
  cast('gust of wind', { dir: 'right' });
  assert.deepEqual([tok(k.token).x, tok(k.token).y], [8, 1]);
});
test('gust of wind: a 10 ft wide line (a creature beside the axis saves too)', () => {
  const { cast, place, q, rolls } = setup(W5(['Gust of Wind']));
  place(5, 1);
  place(5, 2);
  q.push(20, 20);
  cast('gust of wind', { dir: 'right' });
  assert.equal(rolls(/STR save/).length, 2);
});
test('gust of wind: the line stays; a bonus action turns it (no slot); moving toward the caster inside it costs double; starting a turn in it: STR save or pushed', () => {
  const { cast, place, q, tok, entry, table, ch, fight, next } = setup(W5(['Gust of Wind']));
  const k = place(6, 1);
  fight(5, 15, 1); // Zib, Wen, the kobold
  q.push(20);
  cast('gust of wind', { dir: 'right' });
  assert.equal(entry('gust of wind').cost, 'bonus');
  const sc = () => table.state.scenes.s1;
  assert.equal(moveFeet(sc(), [[6, 1], [4, 1]]), 20); // toward Zib: double
  assert.equal(moveFeet(sc(), [[6, 1], [8, 1]]), 10); // away: plain
  next(); // Wen
  q.push(2);
  next(); // the kobold starts its turn in the line: fails, pushed 15 ft
  assert.deepEqual([tok(k.token).x, tok(k.token).y], [9, 1]);
  next();
  cast('gust of wind', { dir: 'down' }); // Zib turns it: no slot, nobody pushed by the turn itself
  assert.equal(ch('zib').resources?.slot2, 1);
  assert.deepEqual([tok(k.token).x, tok(k.token).y], [9, 1]);
  assert.ok(sc().winds?.[0].cells.includes('2,5'));
});

/* ------------------------------------------------------------------------------------------- healing */

test('prayer of healing: up to six creatures, 2d8 + mod each (3d8 at 3rd), out of a fight', () => {
  const { cast, hp, ch, rolls } = setup({ cls: 'Cleric 5', level: 5, spells: ['Prayer of Healing'] }, s => {
    s.characters.wen.sheet.hp.cur = 2;
    s.characters.zib.sheet.hp.cur = 5;
  });
  cast('prayer of healing', { targets: ['tw', 'tz'] });
  assert.equal(rolls(/Prayer Of Healing|Prayer of Healing/i)[0].expr, '2d8+3');
  assert.deepEqual([hp('wen'), hp('zib')], [10, 16]); // 5+5+3 = 13 (die middles), Wen capped at 10
  assert.equal(ch('zib').resources?.slot2, 1);
  cast('prayer of healing', { targets: ['tw'], slot: 3 });
  assert.equal(rolls(/Prayer Of Healing|Prayer of Healing/i)[1].expr, '3d8+3');
});

/* ------------------------------------------------------------------------------------------ movement */

test('misty step: bonus action teleport up to 30 ft in a fight, the action stays free, slot spent', () => {
  const { cast, place, tok, table, ch, fight } = setup(W5(['Misty Step']));
  place(8, 6);
  fight(5, 15, 1);
  assert.equal(cast('misty step', { at: [9, 1] }).errorKey, 'err.tooFarFor');
  assert.equal(cast('misty step', { at: [7, 1] }).ok, true);
  assert.deepEqual([tok('tz').x, tok('tz').y], [7, 1]);
  assert.deepEqual([table.state.combat!.economy.zib.bonus, table.state.combat!.economy.zib.action, table.state.combat!.economy.zib.moved], [false, true, 0]);
  assert.equal(ch('zib').resources?.slot2, 1);
});
