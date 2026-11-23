// Spell audit, group c: 50 third-level spells checked against the 2014 PHB (data and behaviour).
// A passing test is correct behaviour; `{ todo }` tests assert the PHB behaviour and fail today (a bug the
// fix phase should make pass). Findings with details: the audit's findings-c.json.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../../shared/protocol.ts';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, SPELLS, speedOf, spellDice, spellCount, title } from '../../shared/spells.ts';
import { spell as S, type SpellDef } from '../../shared/spells/def.ts';
import { makeState } from '../fixture.ts';

const DM = { role: 'dm' } as const;
const ALL9 = [9, 9, 9, 9, 9, 9, 9, 9, 9];

/** Zib: a 17th-level wizard (INT 16: DC 17, +9 to hit) with 9 slots of every level, at 2,1; Wen at 1,1;
 *  a 30x20 scene; kobolds with 40 HP (DEX save +2, WIS +0, CON +1). Dice from `q` (the die's middle when empty). */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 40, rows: 20 });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 17', level: 17, slots: ALL9, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 }, ...zib });
  s.characters.wen.sheet.hp = { cur: 10, max: 30, temp: 0 };
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const hp = (id: string) => table.state.characters[id].sheet.hp.cur;
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const log = () => table.state.log.map(e => e.text).join('\n');
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  const entry = (key: string, who = 'zib') => hotbarOf(table.state, who).entries.find(e => e.id === `spell:${key}`);
  const slots = (l: number) => ch('zib').resources?.[`slot${l}`] || 0;
  const fight = (tokens: string[], inits: number[]) => {
    q.push(...inits);
    return table.act(DM, { type: 'startCombat', tokens });
  };
  return { table, q, events, place, ch, hp, cast, log, rolls, entry, slots, fight };
}

/* ------------------------------------------------------------------ data */

// The PHB (2014) row of each spell, written independently and parsed with the same helper:
// time (A/B/R/1m/10m/1h, +r ritual), range, components, duration (C = concentration), classes.
const PHB: Record<string, [string, string, 'self' | 'touch' | number, string, string, string]> = {
  'animate dead': ['nec', '1m', 10, 'VSM', 'inst', 'CW'],
  'aura of vitality': ['evo', 'A', 30, 'V', 'C1m', 'P'], // self (30-ft radius)
  'beacon of hope': ['abj', 'A', 30, 'VS', 'C1m', 'C'],
  'bestow curse': ['nec', 'A', 'touch', 'VS', 'C1m', 'BCW'],
  'blinding smite': ['evo', 'B', 'self', 'V', 'C1m', 'P'],
  'blink': ['tra', 'A', 'self', 'VS', '1m', 'SW'],
  'call lightning': ['con', 'A', 120, 'VS', 'C10m', 'D'],
  'clairvoyance': ['div', '10m', 5280, 'VSM', 'C10m', 'BCSW'],
  'conjure animals': ['con', 'A', 60, 'VS', 'C1h', 'DR'],
  'conjure barrage': ['con', 'A', 'self', 'VSM', 'inst', 'R'],
  'counterspell': ['abj', 'R', 60, 'S', 'inst', 'KSW'],
  'create food and water': ['con', 'A', 30, 'VS', 'inst', 'CP'],
  "crusader's mantle": ['evo', 'A', 'self', 'V', 'C1m', 'P'],
  'daylight': ['evo', 'A', 60, 'VS', '1h', 'CDPRS'],
  'dispel magic': ['abj', 'A', 120, 'VS', 'inst', 'BCDKPSW'],
  'elemental weapon': ['tra', 'A', 'touch', 'VS', 'C1h', 'P'],
  'fear': ['ill', 'A', 'self', 'VSM', 'C1m', 'BKSW'],
  'feign death': ['nec', 'A+r', 'touch', 'VSM', '1h', 'BCDW'],
  'fireball': ['evo', 'A', 150, 'VSM', 'inst', 'SW'],
  'fly': ['tra', 'A', 'touch', 'VSM', 'C10m', 'KSW'],
  'gaseous form': ['tra', 'A', 'touch', 'VSM', 'C1h', 'KSW'],
  'glyph of warding': ['abj', '1h', 'touch', 'VSM', 'perm', 'BCW'],
  'haste': ['tra', 'A', 30, 'VSM', 'C1m', 'SW'],
  'hunger of hadar': ['con', 'A', 150, 'VSM', 'C1m', 'K'],
  'hypnotic pattern': ['ill', 'A', 120, 'SM', 'C1m', 'BKSW'],
  "leomund's tiny hut": ['evo', '1m+r', 'self', 'VSM', '8h', 'BW'],
  'lightning arrow': ['tra', 'B', 'self', 'VS', 'C1m', 'R'],
  'lightning bolt': ['evo', 'A', 'self', 'VSM', 'inst', 'SW'],
  'magic circle': ['abj', '1m', 10, 'VSM', '1h', 'CKPW'],
  'major image': ['ill', 'A', 120, 'VSM', 'C10m', 'BKSW'],
  'mass healing word': ['evo', 'B', 60, 'V', 'inst', 'C'],
  'meld into stone': ['tra', 'A+r', 'touch', 'VS', '8h', 'CD'],
  'nondetection': ['abj', 'A', 'touch', 'VSM', '8h', 'BRW'],
  'phantom steed': ['ill', '1m+r', 30, 'VS', '1h', 'W'],
  'plant growth': ['tra', 'A', 150, 'VS', 'inst', 'BDR'],
  'protection from energy': ['abj', 'A', 'touch', 'VS', 'C1h', 'CDRSW'],
  'remove curse': ['abj', 'A', 'touch', 'VS', 'inst', 'CKPW'],
  'revivify': ['nec', 'A', 'touch', 'VSM', 'inst', 'CP'],
  'sending': ['evo', 'A', 'self', 'VSM', '1r', 'BCW'], // unlimited range (the data's documented shortcut)
  'sleet storm': ['con', 'A', 150, 'VSM', 'C1m', 'DSW'],
  'slow': ['tra', 'A', 120, 'VSM', 'C1m', 'SW'],
  'speak with dead': ['nec', 'A', 10, 'VSM', '10m', 'BC'],
  'speak with plants': ['tra', 'A', 'self', 'VS', '10m', 'BDR'],
  'spirit guardians': ['con', 'A', 'self', 'VSM', 'C10m', 'C'],
  'stinking cloud': ['con', 'A', 90, 'VSM', 'C1m', 'BSW'],
  'tongues': ['div', 'A', 'touch', 'VM', '1h', 'BCKSW'],
  'vampiric touch': ['nec', 'A', 'touch', 'VS', 'C1m', 'KW'], // self, a melee spell attack: touch is the same reach
  'water breathing': ['tra', 'A+r', 30, 'VSM', '24h', 'DRSW'],
  'water walk': ['tra', 'A+r', 30, 'VSM', '1h', 'CDRS'],
  'wind wall': ['evo', 'A', 120, 'VSM', 'C1m', 'DR'],
};

// PHB mechanics: save ability, damage dice and type, half on a save, area, upcast dice, target count.
const MECH: Record<string, Partial<SpellDef>> = {
  'bestow curse': { save: 'wis' },
  'blinding smite': { dice: '3d8', type: 'radiant', up: undefined }, // no "At Higher Levels" in the 2014 PHB
  'call lightning': { save: 'dex', dmg: '3d10', type: 'lightning', half: true, shape: 'circle', size: 5, up: { dmg: '1d10' } },
  'conjure barrage': { save: 'dex', dmg: '3d8', half: true, shape: 'cone', size: 60, up: undefined },
  'fear': { save: 'wis', shape: 'cone', size: 30, cond: 'frightened' },
  'fireball': { save: 'dex', dmg: '8d6', type: 'fire', half: true, shape: 'circle', size: 20, up: { dmg: '1d6' } },
  'hunger of hadar': { shape: 'circle', size: 20, up: undefined },
  'hypnotic pattern': { save: 'wis', shape: 'cube', size: 30 },
  'lightning arrow': { dice: '4d8', type: 'lightning', up: { dmg: '1d8' } },
  'lightning bolt': { save: 'dex', dmg: '8d6', type: 'lightning', half: true, shape: 'line', size: 100, up: { dmg: '1d6' } },
  'mass healing word': { dmg: '1d4', count: 6, up: { dmg: '1d4' } },
  'sleet storm': { save: 'dex', shape: 'circle', size: 20, cond: 'prone' }, // 20-ft radius, 40 ft tall
  'slow': { save: 'wis', shape: 'cube', size: 40, repeat: 'wis', count: 6 }, // up to six creatures of your choice
  'spirit guardians': { save: 'wis', dmg: '3d8', type: 'radiant', half: true, aura: 15, up: { dmg: '1d8' } },
  'stinking cloud': { save: 'con', shape: 'circle', size: 20 },
  'vampiric touch': { dmg: '3d6', type: 'necrotic', drain: true, again: 'action', up: { dmg: '1d6' } },
  'aura of vitality': { dmg: '2d6', again: 'bonus' },
  'fly': { count: 1, up: { count: 1 } },
};

// Known differences from the PHB: these fields are tested as todo (they fail until fixed).
const WRONG: Record<string, Record<string, string>> = {
  'blinding smite': { up: 'the 2014 PHB has no upcast; the data adds +1d8 a slot level (the 2024 rule)' },
  'sleet storm': { size: '40 ft is the cylinder height; the radius is 20 ft' },
  'slow': { count: 'up to six creatures of your choice; the data hits every creature in the cube' },
};

const LIST = Object.keys(PHB);

test('group c: the list has 50 third-level spells, all in the data', () => {
  assert.equal(LIST.length, 50);
  for (const k of LIST) assert.ok(SPELLS[k], k);
  for (const k of LIST) assert.equal(SPELLS[k].lvl, 3, k);
});

for (const k of LIST) {
  const [school, time, range, comp, dur, cls] = PHB[k];
  const want = S(3, SPELLS[k].kind, school as SpellDef['school'], time, range, comp, dur, cls);
  test(`data ${k}: school, cast time, ritual, range, components, duration, concentration, classes`, () => {
    const sp = SPELLS[k];
    assert.deepEqual(
      { school: sp.school, time: sp.time, ritual: !!sp.ritual, range: sp.range, touch: !!sp.touch, comp: sp.comp, dur: sp.dur, conc: !!sp.conc, classes: [...sp.classes].sort() },
      { school: want.school, time: want.time, ritual: !!want.ritual, range: want.range, touch: !!want.touch, comp: want.comp, dur: want.dur, conc: !!want.conc, classes: [...want.classes].sort() },
    );
  });
  const mech = MECH[k];
  if (!mech) continue;
  const bad = WRONG[k] || {};
  const fields = Object.keys(mech) as (keyof SpellDef)[];
  const good = fields.filter(f => !bad[f]);
  test(`data ${k}: ${good.join(', ')}`, () => {
    for (const f of good) assert.deepEqual(SPELLS[k][f], mech[f], `${k}.${f}`);
  });
  for (const f of fields.filter(f => bad[f])) {
    test(`data ${k}: ${f}`, { todo: `${k}: ${bad[f]}` }, () => assert.deepEqual(SPELLS[k][f], mech[f]));
  }
}

/* ------------------------------------------------------------ narrated */

// The engine logs the spell's description and the DM narrates (summons, utility, walls without damage).
const NARRATED = [
  'animate dead', 'clairvoyance', 'conjure animals', 'create food and water', 'daylight', 'feign death', 'glyph of warding',
  "leomund's tiny hut", 'magic circle', 'major image', 'meld into stone', 'nondetection', 'phantom steed', 'plant growth',
  'sending', 'speak with dead', 'speak with plants', 'tongues', 'water breathing', 'water walk',
];

for (const k of NARRATED) {
  test(`narrated ${k}: casts cleanly, logs its text, spends a 3rd-level slot`, () => {
    const { cast, slots, log, ch } = setup({ spells: [title(k)] });
    const r = cast(k, { targets: ['tw'] });
    assert.equal(r.error, undefined, String(r.error));
    assert.deepEqual(r.data, { cast: title(k), narrate: true });
    assert.equal(slots(3), 1);
    assert.match(log(), new RegExp(k.replace(/[()']/g, '.'), 'i'));
    // a concentration spell is still tracked (a new one or damage ends it); others leave nothing behind
    const conc = !!SPELLS[k].conc;
    assert.equal(ch('zib').effects?.length ?? 0, conc ? 1 : 0);
    assert.equal(ch('zib').conditions.includes('concentrating'), conc);
  });
  if (SPELLS[k].ritual) {
    test(`narrated ${k}: as a ritual out of a fight it takes no slot; refused in a fight`, () => {
      const { cast, slots, place, fight } = setup({ spells: [title(k)] });
      assert.equal(cast(k, { targets: ['tw'], ritual: true }).error, undefined);
      assert.equal(slots(3), 0);
      const kb = place(20, 10);
      fight(['tz', kb.token], [15, 1]);
      assert.ok(cast(k, { targets: ['tw'], ritual: true }).error);
    });
  }
}

test('narrated: spells with a 1-minute or longer cast time are refused in a fight', () => {
  for (const k of ['animate dead', 'clairvoyance', 'glyph of warding', 'magic circle', "leomund's tiny hut", 'phantom steed']) {
    const { cast, place, fight, slots } = setup({ spells: [title(k)] });
    const kb = place(20, 10);
    fight(['tz', kb.token], [15, 1]);
    assert.ok(cast(k, { targets: ['tw'] }).error, k);
    assert.equal(slots(3), 0, k);
  }
});

test('narrated upcasts: Animate Dead, Conjure Animals, Magic Circle, Glyph of Warding, Major Image offer higher slots', { todo: 'the bar offers no upcast for narrated spells whose PHB text scales (no `up` in the data)' }, () => {
  const { entry } = setup({ spells: ['Animate Dead', 'Conjure Animals', 'Major Image'] });
  for (const k of ['animate dead', 'conjure animals', 'major image']) assert.ok(entry(k)?.upcast?.length, k);
});

/* --------------------------------------------------- damaging area spells */

test('Fireball: 8d6 fire in a 20-ft radius at a point within 150 ft, DEX save for half; +1d6 a slot level', () => {
  const { place, cast, hp, q, slots, rolls } = setup({ spells: ['Fireball'] });
  const a = place(10, 1), b = place(11, 1), c = place(14, 1), d = place(15, 1);
  q.push(...Array(8).fill(2), 2, 20, 1); // 16 fire; A fails (4), B saves (22), C fails (3)
  const r = cast('fireball', { at: [10, 1] });
  assert.deepEqual(r.data, { saves: { Kobold: 'failed', 'Kobold 2': 'saved', 'Kobold 3': 'failed' }, damage: 16 });
  assert.deepEqual([hp(a.char), hp(b.char), hp(c.char), hp(d.char)], [24, 32, 24, 40]);
  assert.equal(slots(3), 1);
  assert.equal(cast('fireball', { at: [33, 1] }).errorKey, 'err.tooFarFor'); // 155 ft
  assert.equal(slots(3), 1);
  cast('fireball', { at: [10, 1], slot: 4 });
  assert.equal(rolls(/Fireball damage/).at(-1)!.expr, '9d6');
  assert.equal(slots(4), 1);
});

test('Lightning Bolt: a 100-ft line from the caster, DEX save for half, behind the caster is safe', () => {
  const { place, cast, hp, q, ch } = setup({ spells: ['Lightning Bolt'] });
  const a = place(6, 1), b = place(20, 1), off = place(6, 4);
  q.push(...Array(8).fill(3), 1, 20); // 24; A fails, B saves
  cast('lightning bolt', { dir: 'right' });
  assert.deepEqual([hp(a.char), hp(b.char), hp(off.char)], [16, 28, 40]);
  assert.equal(ch('wen').sheet.hp.cur, 10);
});

test('Conjure Barrage: a 60-ft cone, DEX save, 3d8 (weapon type), half on a save', () => {
  const { place, cast, hp, q } = setup({ spells: ['Conjure Barrage'] });
  const a = place(6, 1), b = place(8, 2);
  q.push(4, 4, 4, 1, 20); // 12; A fails, B saves
  const r = cast('conjure barrage', { dir: 'right' });
  assert.equal(r.error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char)], [28, 34]);
});

test('Call Lightning: 3d10 on each creature within 5 ft of the point; repeats as an action without a slot', () => {
  const { place, cast, hp, q, slots, entry, ch } = setup({ spells: ['Call Lightning'] });
  const a = place(10, 1), b = place(11, 1), far = place(12, 1);
  q.push(5, 5, 5, 1, 20); // 15; A fails, B saves
  cast('call lightning', { at: [10, 1] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(far.char)], [25, 33, 40]);
  assert.equal(slots(3), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  const e = entry('call lightning')!;
  assert.deepEqual([e.slot, e.cost], [0, 'action']);
  q.push(5, 5, 5, 1);
  cast('call lightning', { at: [12, 1] });
  assert.equal(hp(far.char), 25);
  assert.equal(slots(3), 1);
});

test('Call Lightning upcast: 4d10 at 4th, also on the repeats', () => {
  const { place, cast, rolls } = setup({ spells: ['Call Lightning'] });
  place(10, 1);
  cast('call lightning', { at: [10, 1], slot: 4 });
  cast('call lightning', { at: [10, 1] });
  assert.deepEqual(rolls(/Call Lightning damage/).map(r => r.expr), ['4d10', '4d10']);
});

test('Sleet Storm: DEX save or prone in the area', () => {
  const { place, cast, ch, q } = setup({ spells: ['Sleet Storm'] });
  const a = place(10, 5), b = place(11, 5);
  q.push(1, 20);
  cast('sleet storm', { at: [10, 5] });
  assert.ok(ch(a.char).conditions.includes('prone'));
  assert.ok(!ch(b.char).conditions.includes('prone'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Sleet Storm: a 20-ft radius (a creature 30 ft from the point is outside)', { todo: 'size 40 is used as the radius: creatures up to 40 ft away save' }, () => {
  const { place, cast, ch, q } = setup({ spells: ['Sleet Storm'] });
  const far = place(16, 5);
  q.push(1);
  cast('sleet storm', { at: [10, 5] });
  assert.ok(!ch(far.char).conditions.includes('prone'));
});

test('Sleet Storm: a creature starting its turn in the storm saves again or falls prone; casters inside check concentration', { todo: 'zones act only on the cast: no save at the start of a turn, no concentration check for casters in the storm' }, () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Sleet Storm'] });
  const a = place(10, 5);
  q.push(20);
  cast('sleet storm', { at: [10, 5] });
  q.push(15, 1); // initiative: Zib, the kobold
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  q.push(1);
  table.act(DM, { type: 'nextTurn' });
  assert.ok(ch(a.char).conditions.includes('prone'));
});

/* ----------------------------------------------------- control areas */

test('Fear: WIS save or frightened in a 30-ft cone; ends with concentration', () => {
  const { place, cast, ch, q } = setup({ spells: ['Fear', 'Haste'] });
  const a = place(5, 1), b = place(6, 1);
  q.push(1, 20);
  cast('fear', { dir: 'right' });
  assert.ok(ch(a.char).conditions.includes('frightened'));
  assert.ok(!ch(b.char).conditions.includes('frightened'));
  cast('haste', { targets: ['tw'] }); // a new concentration spell
  assert.ok(!ch(a.char).conditions.includes('frightened'));
});

test('Fear: a frightened creature that ends its turn out of sight of the caster saves again', { todo: 'no repeat save (out of line of sight) and no forced Dash away' }, () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Fear'] });
  const a = place(5, 1);
  q.push(1);
  cast('fear', { dir: 'right' });
  table.act(DM, { type: 'walls', set: ['3,0,3,20'] });
  q.push(15, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  table.act(DM, { type: 'nextTurn' });
  q.push(20);
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(a.char).conditions.includes('frightened'));
});

test('Hypnotic Pattern: WIS save or charmed and incapacitated in a 30-ft cube', () => {
  const { place, cast, ch, q } = setup({ spells: ['Hypnotic Pattern'] });
  const a = place(10, 5), b = place(11, 5), out = place(14, 5);
  q.push(1, 20);
  cast('hypnotic pattern', { at: [10, 5] });
  assert.deepEqual(ch(a.char).conditions.filter(x => x === 'charmed' || x === 'incapacitated').sort(), ['charmed', 'incapacitated']);
  assert.ok(!ch(b.char).conditions.includes('charmed'));
  assert.ok(!ch(out.char).conditions.includes('charmed'));
});

test('Hypnotic Pattern: damage ends the effect on that creature', { todo: 'damage does not end the charm: the creature stays incapacitated' }, () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Hypnotic Pattern'] });
  const a = place(10, 5);
  q.push(1);
  cast('hypnotic pattern', { at: [10, 5] });
  q.push(19, 3); // Wen walks up and hits for 6
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [a.token] });
  assert.ok(ch(a.char).sheet.hp.cur < 40);
  assert.ok(!ch(a.char).conditions.includes('charmed') && !ch(a.char).conditions.includes('incapacitated'));
});

test('Slow: WIS save or slowed (AC -2), a WIS save at the end of each of its turns', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Slow'] });
  const a = place(10, 5);
  q.push(1);
  cast('slow', { at: [10, 5] });
  assert.ok(ch(a.char).conditions.includes('slowed'));
  assert.equal(acOf(ch(a.char)), 10);
  q.push(15, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  table.act(DM, { type: 'nextTurn' }); // the kobold's turn
  q.push(20);
  table.act(DM, { type: 'nextTurn' }); // ends: it saves
  assert.ok(!ch(a.char).conditions.includes('slowed'));
});

test('Slow: only creatures of the caster\'s choice (allies in the cube are spared)', { todo: 'Slow hits every creature in the cube, allies too (no `foes`, no 6-creature cap)' }, () => {
  const { cast, ch, q } = setup({ spells: ['Slow'] });
  q.push(1, 1);
  cast('slow', { at: [1, 3] });
  assert.ok(!ch('wen').conditions.includes('slowed'));
});

test('Slow: speed halved, -2 to DEX saves, no reactions', { todo: 'slowed only lowers AC by 2: speed, DEX saves, reactions, the one-attack and spell-failure limits are not applied' }, () => {
  const { place, cast, ch, q } = setup({ spells: ['Slow'] });
  const a = place(10, 5);
  q.push(1);
  cast('slow', { at: [10, 5] });
  assert.equal(speedOf(ch(a.char)), 15);
});

test('Stinking Cloud: CON save or incapacitated, repeat CON save at the end of its turns', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Stinking Cloud'] });
  const a = place(10, 5);
  q.push(1);
  cast('stinking cloud', { at: [10, 5] });
  assert.ok(ch(a.char).conditions.includes('incapacitated'));
  q.push(15, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  table.act(DM, { type: 'nextTurn' });
  q.push(20);
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(a.char).conditions.includes('incapacitated'));
});

test('Stinking Cloud: the save comes at the start of each turn in the cloud (no save on the cast)', { todo: 'it saves once on the cast and stays incapacitated until a save at its turn end; PHB: a CON save at the start of each turn inside, losing that turn\'s action' }, () => {
  const { place, cast, ch, q } = setup({ spells: ['Stinking Cloud'] });
  const a = place(10, 5);
  q.push(1);
  cast('stinking cloud', { at: [10, 5] });
  assert.ok(!ch(a.char).conditions.includes('incapacitated'));
});

test('Hunger of Hadar: everyone in the 20-ft sphere is blinded', () => {
  const { place, cast, ch } = setup({ spells: ['Hunger of Hadar'] });
  const a = place(10, 5), out = place(15, 5);
  cast('hunger of hadar', { at: [10, 5] });
  assert.ok(ch(a.char).conditions.includes('blinded'));
  assert.ok(!ch(out.char).conditions.includes('blinded'));
});

test('Hunger of Hadar: 2d6 cold at the start of a turn inside, DEX save or 2d6 acid at its end', { todo: 'no damage at all (the data has no dice; zones only act on the cast)' }, () => {
  const { place, cast, hp, q, table } = setup({ spells: ['Hunger of Hadar'] });
  const a = place(10, 5);
  cast('hunger of hadar', { at: [10, 5] });
  q.push(15, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  q.push(3, 3);
  table.act(DM, { type: 'nextTurn' });
  assert.equal(hp(a.char), 34);
});

test('Wind Wall: STR save, 3d8 bludgeoning (half on a save) on creatures in the wall when it appears', { todo: 'narrated: no damage, though the README says damaging walls hit a 10-ft block where aimed' }, () => {
  const { place, cast, hp, q } = setup({ spells: ['Wind Wall'] });
  const a = place(10, 5);
  q.push(4, 4, 4, 1);
  cast('wind wall', { at: [10, 5] });
  assert.equal(hp(a.char), 28);
});

/* ------------------------------------------------------- attacks, heals */

test('Vampiric Touch: melee spell attack 3d6 necrotic, heals half; repeats as an action without a slot; +1d6 a level', () => {
  const { place, cast, hp, q, slots, entry, rolls } = setup({ spells: ['Vampiric Touch'] }, s => void (s.characters.zib.sheet.hp.cur = 10));
  const a = place(3, 1);
  q.push(15, 4, 4, 4); // hit, 12 necrotic
  const r = cast('vampiric touch', { targets: [a.token] });
  assert.equal((r.data as { hit: boolean }).hit, true);
  assert.equal(hp(a.char), 28);
  assert.equal(hp('zib'), 16);
  assert.equal(slots(3), 1);
  assert.deepEqual([entry('vampiric touch')!.slot, entry('vampiric touch')!.cost], [0, 'action']);
  q.push(15, 2, 2, 2);
  cast('vampiric touch', { targets: [a.token] });
  assert.equal(hp(a.char), 22);
  assert.equal(hp('zib'), 19);
  assert.equal(slots(3), 1);
  q.push(1); // a miss heals nothing
  cast('vampiric touch', { targets: [a.token] });
  assert.equal(hp('zib'), 19);
  const up = setup({ spells: ['Vampiric Touch'] });
  const b = up.place(3, 1);
  up.q.push(15);
  up.cast('vampiric touch', { targets: [b.token], slot: 5 });
  assert.equal(up.rolls(/Vampiric Touch damage/)[0].expr, '5d6');
  void rolls;
});

test('Mass Healing Word: bonus action, 1d4 + modifier to up to six creatures within 60 ft; +1d4 a level', () => {
  const { cast, hp, q, entry, place, rolls } = setup({ cls: 'Cleric 17', spells: ['Mass Healing Word'] }, s => void (s.characters.zib.sheet.hp.cur = 10));
  assert.equal(entry('mass healing word')!.cost, 'bonus');
  q.push(2); // 2 + WIS 3 = 5 each
  const r = cast('mass healing word', { targets: ['tw', 'tz'] });
  assert.deepEqual(r.data, { targets: ['Wen', 'Zib'], healed: 5 });
  assert.deepEqual([hp('wen'), hp('zib')], [15, 15]);
  cast('mass healing word', { targets: ['tw'], slot: 5 });
  assert.equal(rolls(/Mass Healing Word/).at(-1)!.expr, '3d4+3');
  void place;
});

test('Mass Healing Word: a bonus action in a fight leaves the action', () => {
  const { cast, place, fight, table } = setup({ cls: 'Cleric 17', spells: ['Mass Healing Word'] });
  const kb = place(20, 10);
  fight(['tz', kb.token], [15, 1]);
  cast('mass healing word', { targets: ['tw'] });
  const eco = table.state.combat!.economy.zib;
  assert.deepEqual([eco.bonus, eco.action], [false, true]);
});

test('Aura of Vitality: the cast sets it up; a bonus action heals 2d6 (no modifier) without a slot', () => {
  const { cast, hp, q, slots, entry, ch } = setup({ cls: 'Paladin 17', spells: ['Aura of Vitality'] });
  const r = cast('aura of vitality');
  assert.equal(r.error, undefined);
  assert.equal(hp('wen'), 10);
  assert.equal(slots(3), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  assert.deepEqual([entry('aura of vitality')!.slot, entry('aura of vitality')!.cost], [0, 'bonus']);
  q.push(3, 4);
  cast('aura of vitality', { targets: ['tw'] });
  assert.equal(hp('wen'), 17);
  assert.equal(slots(3), 1);
});

test('Aura of Vitality: only creatures within the 30-ft aura', () => {
  const { cast, hp, table } = setup({ cls: 'Paladin 17', spells: ['Aura of Vitality'] });
  table.act(DM, { type: 'move', token: 'tw', x: 12, y: 1, free: true });
  cast('aura of vitality');
  const r = cast('aura of vitality', { targets: ['tw'] });
  // out of reach: refused, or the DM's caster walks into range first; never healed from afar
  if (!r.error) assert.ok(Math.abs(table.state.scenes.s1.tokens.tz.x - 12) <= 6);
  else assert.equal(hp('wen'), 10);
});

test('Revivify: a dead creature comes back with 1 HP; a living one is refused', () => {
  const { cast, ch, slots } = setup({ cls: 'Cleric 17', spells: ['Revivify'] }, s => {
    s.characters.wen.conditions = ['dead'];
    s.characters.wen.sheet.hp.cur = 0;
  });
  assert.equal(cast('revivify', { targets: ['tz'] }).errorKey, 'err.notDead');
  assert.equal(slots(3), 0);
  cast('revivify', { targets: ['tw'] });
  assert.deepEqual([ch('wen').sheet.hp.cur, ch('wen').conditions], [1, []]);
  assert.equal(slots(3), 1);
});

test('Revivify: only within a minute of death', { todo: 'no time of death is kept: a creature dead for hours comes back' }, () => {
  const { cast, ch, table } = setup({ cls: 'Cleric 17', spells: ['Revivify'] }, s => {
    s.characters.wen.conditions = ['dead'];
    s.characters.wen.sheet.hp.cur = 0;
  });
  table.act(DM, { type: 'rest', kind: 'long', chars: ['zib'] });
  cast('revivify', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('dead'));
});

/* ---------------------------------------------------------------- buffs */

test('Haste: +2 AC on a creature within 30 ft, concentration; a new concentration spell ends it', () => {
  const { cast, ch, slots } = setup({ spells: ['Haste', 'Fly'] });
  cast('haste', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('hasted'));
  assert.equal(acOf(ch('wen')), 15);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  assert.equal(slots(3), 1);
  cast('fly', { targets: ['tz'] });
  assert.ok(!ch('wen').conditions.includes('hasted'));
  assert.equal(acOf(ch('wen')), 13);
});

test('Haste: speed doubled', { todo: 'hasted does not change speed (speedOf)' }, () => {
  const { cast, ch } = setup({ spells: ['Haste'] });
  cast('haste', { targets: ['tw'] });
  assert.equal(speedOf(ch('wen')), 50);
});

test('Haste: an extra action each turn, advantage on DEX saves, a lost turn when it ends', { todo: 'only the +2 AC is applied: no extra action, no DEX-save advantage, no lethargy when it ends' }, () => {
  const { cast, place, fight, table } = setup({ spells: ['Haste'] });
  cast('haste', { targets: ['tw'] });
  const kb = place(20, 10);
  fight(['tw', kb.token], [15, 1]);
  const eco = table.state.combat!.economy.wen as unknown as Record<string, unknown>;
  assert.ok(eco.extra || eco.hasteAction, 'an extra (limited) action');
});

test('Beacon of Hope: up to six (any number of) creatures within 30 ft get the effect', () => {
  const { cast, ch } = setup({ cls: 'Cleric 17', spells: ['Beacon of Hope'] });
  cast('beacon of hope', { targets: ['tw', 'tz'] });
  assert.ok(ch('wen').conditions.includes('hopeful') && ch('zib').conditions.includes('hopeful'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Beacon of Hope: healing is maximised; advantage on WIS saves and death saves', { todo: 'hopeful does nothing: healing is rolled normally, no advantage' }, () => {
  const { cast, hp, q } = setup({ cls: 'Cleric 17', spells: ['Beacon of Hope', 'Mass Healing Word'] });
  cast('beacon of hope', { targets: ['tw'] });
  q.push(1);
  cast('mass healing word', { targets: ['tw'] });
  assert.equal(hp('wen'), 17); // 4 + 3
});

test('Bestow Curse: touch, WIS save or cursed; Remove Curse ends it', () => {
  const { place, cast, ch, q } = setup({ cls: 'Cleric 17', spells: ['Bestow Curse', 'Remove Curse'] });
  const a = place(3, 1);
  q.push(1);
  cast('bestow curse', { targets: [a.token] });
  assert.ok(ch(a.char).conditions.includes('cursed'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
  cast('remove curse', { targets: [a.token] });
  assert.ok(!ch(a.char).conditions.includes('cursed'));
  const b = place(3, 2);
  q.push(20);
  cast('bestow curse', { targets: [b.token] });
  assert.ok(!ch(b.char).conditions.includes('cursed'));
});

test('Bestow Curse: the curse does something (disadvantage, wasted turns or +1d8 necrotic from the caster)', { todo: 'cursed has no mechanical effect; the 4th+ slot durations (no concentration) are missing too' }, () => {
  const { place, cast, q, table, rolls } = setup({ spells: ['Bestow Curse'], attacks: [{ name: 'Dagger', bonus: 5, damage: '1d4+3 piercing' }] });
  const a = place(3, 1);
  q.push(1);
  cast('bestow curse', { targets: [a.token] });
  q.push(15);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.match(rolls(/Dagger damage/)[0].expr, /1d8/);
});

test('Remove Curse: casts on a creature with no curse without trouble', () => {
  const { cast, slots } = setup({ cls: 'Cleric 17', spells: ['Remove Curse'] });
  assert.equal(cast('remove curse', { targets: ['tw'] }).error, undefined);
  assert.equal(slots(3), 1);
});

test('Blink: self, a minute, no concentration', () => {
  const { cast, ch } = setup({ spells: ['Blink'] });
  cast('blink');
  assert.ok(ch('zib').conditions.includes('blinking'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

test('Blink: at the end of each turn a d20 of 11+ moves you to the Ethereal Plane', { todo: 'blinking has no effect (no roll, no untargetable state)' }, () => {
  const { cast, place, fight, table, q, log } = setup({ spells: ['Blink'] });
  cast('blink');
  const kb = place(20, 10);
  fight(['tz', kb.token], [15, 1]);
  q.push(15);
  table.act(DM, { type: 'nextTurn' });
  assert.match(log(), /Ethereal|blinks away/i);
});

test('Fly: concentration, a willing creature; one more creature a slot level', () => {
  const { cast, ch, slots } = setup({ spells: ['Fly'] });
  cast('fly', { targets: ['tw', 'tz'], slot: 4 });
  assert.ok(ch('wen').conditions.includes('flying') && ch('zib').conditions.includes('flying'));
  assert.equal(slots(4), 1);
  assert.equal(spellCount(SPELLS.fly, 3, 17), 1);
});

test('Fly: a flying speed of 60 ft', { todo: 'flying does not change the creature\'s movement (speedOf stays the walking speed)' }, () => {
  const { cast, ch } = setup({ spells: ['Fly'] });
  cast('fly', { targets: ['tw'] });
  assert.equal(speedOf(ch('wen')), 60);
});

test('Gaseous Form: concentration, the creature becomes gaseous', () => {
  const { cast, ch } = setup({ spells: ['Gaseous Form'] });
  cast('gaseous form', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('gaseous'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Gaseous Form: resistance to nonmagical damage, no attacks or spells, fly 10 ft', { todo: 'gaseous has no effect: the creature still attacks and takes full damage' }, () => {
  const { cast, place, table, hp, q } = setup({ spells: ['Gaseous Form'] });
  cast('gaseous form', { targets: ['tw'] });
  const kb = place(1, 2);
  q.push(15, 4); // 1d4+2 = 6 piercing
  table.act(DM, { type: 'use', char: kb.char, action: 'w:0', targets: ['tw'] });
  assert.equal(hp('wen'), 7);
});

test('Protection from Energy: a touched creature gets the ward, concentration', () => {
  const { cast, ch } = setup({ spells: ['Protection from Energy'] });
  cast('protection from energy', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('energy ward'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Protection from Energy: resistance to the chosen type (fire)', { todo: 'energy ward gives no resistance; no damage type is chosen' }, () => {
  const { cast, place, table, hp, q } = setup({ spells: ['Protection from Energy'] }, s => void (s.library.kob.sheet.attacks = [{ name: 'Firebrand', bonus: 4, damage: '1d4+2 fire' }]));
  cast('protection from energy', { targets: ['tw'] });
  const kb = place(1, 2);
  q.push(15, 4); // 6 fire
  table.act(DM, { type: 'use', char: kb.char, action: 'w:0', targets: ['tw'] });
  assert.equal(hp('wen'), 7);
});

test('Elemental Weapon: the touched creature\'s weapon gets the effect, concentration', () => {
  const { cast, ch } = setup({ cls: 'Paladin 17', spells: ['Elemental Weapon'] });
  cast('elemental weapon', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('elemental weapon'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Elemental Weapon: +1 to attack and +1d4 of the chosen type (more at 5th and 7th)', { todo: 'the condition changes no attack or damage roll' }, () => {
  const { cast, place, table, rolls } = setup({ cls: 'Paladin 17', spells: ['Elemental Weapon'] });
  cast('elemental weapon', { targets: ['tw'] });
  const kb = place(1, 2);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [kb.token] });
  assert.match(rolls(/Shortsword damage/)[0].expr, /1d4/);
});

test('Spirit Guardians: a foe starting its turn within 15 ft saves (WIS) against 3d8 radiant, half on a save', () => {
  const { place, cast, hp, q, table, ch } = setup({ cls: 'Cleric 17', spells: ['Spirit Guardians'] });
  const a = place(3, 1), far = place(10, 1);
  cast('spirit guardians');
  assert.ok(ch('zib').conditions.includes('concentrating'));
  q.push(15, 10, 1); // initiative: Zib, A, far
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token, far.token] });
  q.push(4, 4, 4, 1); // 12, fails
  table.act(DM, { type: 'nextTurn' }); // A's turn starts
  assert.equal(hp(a.char), 28);
  table.act(DM, { type: 'nextTurn' }); // far's turn: outside
  assert.equal(hp(far.char), 40);
  table.act(DM, { type: 'nextTurn' }); // Zib
  q.push(4, 4, 4, 20); // saves: 6
  table.act(DM, { type: 'nextTurn' });
  assert.equal(hp(a.char), 22);
  assert.equal(hp('wen'), 10); // allies are spared
});

test('Spirit Guardians upcast: 4d8 at 4th', () => {
  const { place, cast, q, table, rolls } = setup({ cls: 'Cleric 17', spells: ['Spirit Guardians'] });
  const a = place(3, 1);
  cast('spirit guardians', { slot: 4 });
  q.push(15, 10);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  table.act(DM, { type: 'nextTurn' });
  assert.equal(rolls(/Spirit Guardians damage/)[0].expr, '4d8');
  assert.equal(spellDice(SPELLS['spirit guardians'], 5, 17), '5d8');
});

test('Spirit Guardians: a foe entering the area on its turn saves too; its speed is halved there', { todo: 'only a turn start in the aura triggers it; entering does not, and speed is not halved' }, () => {
  const { place, cast, hp, q, table } = setup({ cls: 'Cleric 17', spells: ['Spirit Guardians'] });
  const a = place(10, 1);
  cast('spirit guardians');
  q.push(15, 10);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token] });
  table.act(DM, { type: 'nextTurn' });
  q.push(4, 4, 4, 1);
  table.act(DM, { type: 'move', token: a.token, x: 3, y: 1 });
  assert.equal(hp(a.char), 28);
});

/* ------------------------------------------------------------ smites, arrows */

test('Blinding Smite: bonus action; the next melee weapon hit adds 3d8 and the spell ends', () => {
  const { place, cast, q, table, hp, ch, entry } = setup({ spells: ['Blinding Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  assert.equal(entry('blinding smite')!.cost, 'bonus');
  const a = place(3, 1);
  cast('blinding smite');
  assert.ok(ch('zib').conditions.some(x => x.startsWith('mark:blinding smite')));
  q.push(15, 4, 4, 4, 4); // hit: 4+3 +12
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.equal(hp(a.char), 21);
  assert.ok(!ch('zib').conditions.some(x => x.startsWith('mark:')));
  assert.equal(ch('zib').effects?.length, 0);
});

test('Blinding Smite: the target makes a CON save or is blinded (repeat save each turn)', { todo: 'the smite never blinds: only the damage is added' }, () => {
  const { place, cast, q, table, ch } = setup({ spells: ['Blinding Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const a = place(3, 1);
  cast('blinding smite');
  q.push(15, 4, 4, 4, 4, 1);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.ok(ch(a.char).conditions.includes('blinded'));
});

test('Blinding Smite: only a melee weapon attack triggers it', { todo: 'a ranged weapon hit triggers the smite too (weaponOnly does not check melee)' }, () => {
  const { place, cast, q, table, ch } = setup({ spells: ['Blinding Smite'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing', range: '150/600' }] });
  const a = place(8, 1);
  cast('blinding smite');
  q.push(15, 4);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.ok(ch('zib').conditions.some(x => x.startsWith('mark:blinding smite')));
});

test('Lightning Arrow: bonus action; the next weapon hit adds 4d8 and the spell ends', () => {
  const { place, cast, q, table, hp, ch, entry } = setup({ cls: 'Ranger 17', spells: ['Lightning Arrow'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing', range: '150/600' }] });
  assert.equal(entry('lightning arrow')!.cost, 'bonus');
  const a = place(8, 1);
  cast('lightning arrow');
  q.push(15, 4, 4, 4, 4, 4);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.equal(hp(a.char), 17); // 4+3 + 16
  assert.equal(ch('zib').effects?.length, 0);
});

test('Lightning Arrow: 4d8 lightning instead of the weapon damage, half on a miss, 2d8 DEX save to creatures within 10 ft', { todo: 'the 4d8 is added to the weapon damage, a miss does nothing, no burst around the target, melee attacks trigger it too' }, () => {
  const { place, cast, q, table, hp } = setup({ cls: 'Ranger 17', spells: ['Lightning Arrow'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing', range: '150/600' }] });
  const a = place(8, 1), b = place(9, 1);
  cast('lightning arrow');
  q.push(15, 4, 4, 4, 4, 4, 4, 1);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [a.token] });
  assert.equal(hp(a.char), 24);
  assert.equal(hp(b.char), 32);
});

/* ------------------------------------------------------- dispel, counter */

test('Dispel Magic: ends spells of 3rd level or lower on a creature', () => {
  const { cast, ch, slots } = setup({ spells: ['Haste', 'Dispel Magic'] });
  cast('haste', { targets: ['tw'] });
  const r = cast('dispel magic', { targets: ['tw'] });
  assert.deepEqual(r.data, { ended: ['Haste'] });
  assert.ok(!ch('wen').conditions.includes('hasted'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
  assert.equal(slots(3), 2);
});

test('Dispel Magic: a higher spell needs a check (DC 10 + its level); a higher slot ends it outright', () => {
  const { cast, ch, q } = setup({ spells: ['Haste', 'Dispel Magic'] });
  cast('haste', { targets: ['tw'], slot: 5 });
  q.push(5); // 5 + INT 3 = 8 < 15
  cast('dispel magic', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('hasted'));
  q.push(12); // 15: ends
  cast('dispel magic', { targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('hasted'));
  cast('haste', { targets: ['tw'], slot: 5 });
  cast('dispel magic', { targets: ['tw'], slot: 5 }); // no check
  assert.ok(!ch('wen').conditions.includes('hasted'));
});

test('Dispel Magic: the bar offers higher slots', { todo: 'no `up` in the data, so the bar never asks for a slot level (the engine honours one when sent)' }, () => {
  const { entry } = setup({ spells: ['Dispel Magic'] });
  assert.ok(entry('dispel magic')!.upcast?.length);
});

test('Counterspell: a reaction off-turn; it spends the reaction and a slot and logs', () => {
  const { cast, place, fight, table, slots, entry } = setup({ spells: ['Counterspell'] });
  assert.equal(entry('counterspell')!.cost, 'reaction');
  const kb = place(10, 1);
  fight(['tz', kb.token], [1, 15]); // the kobold's turn
  const r = cast('counterspell', { targets: [kb.token] });
  assert.equal(r.error, undefined);
  assert.equal(slots(3), 1);
  assert.equal(table.state.combat!.economy.zib.reaction, false);
});

test('Counterspell: interrupts a creature casting a spell within 60 ft (3rd or lower stops; higher needs a check)', { todo: 'Counterspell is only narrated: nothing offers it when a creature casts and no spell is stopped (special: counter is unused)' }, () => {
  const { place, table, ch } = setup({ spells: ['Counterspell'] }, s => {
    s.library.kob.sheet.spells = ['Fireball'];
    s.library.kob.sheet.slots = [0, 0, 1];
    s.library.kob.sheet.spellcasting = { ability: 'int', dc: 13, atk: 5 };
  });
  const kb = place(10, 1);
  table.act(DM, { type: 'use', char: kb.char, action: 'spell:fireball', at: [2, 1] });
  assert.equal(ch('zib').resources?.slot3, 1);
  assert.equal(ch('wen').sheet.hp.cur, 10);
});

test("Crusader's Mantle: allies' weapon hits within 30 ft add 1d4 radiant", { todo: "narrated: concentration is kept, but allies' weapon hits don't add 1d4 radiant" }, () => {
  const { cast, ch, place, table, rolls } = setup({ cls: 'Paladin 17', spells: ["Crusader's Mantle"] });
  cast("crusader's mantle");
  assert.ok(ch('zib').conditions.includes('concentrating'));
  const kb = place(1, 2);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [kb.token] });
  assert.match(rolls(/Shortsword damage/)[0].expr, /1d4/);
});

test("Crusader's Mantle, Wind Wall, Counterspell: they at least cast cleanly and spend the slot", () => {
  for (const k of ["crusader's mantle", 'wind wall', 'counterspell']) {
    const { cast, slots } = setup({ spells: [title(k)] });
    const r = cast(k, { targets: ['tw'], at: [10, 5] });
    assert.equal(r.error, undefined, k);
    assert.equal(slots(3), 1, k);
  }
});

test('concentration spells of the group become concentration effects that a new one ends', () => {
  const conc = ['bestow curse', 'call lightning', 'fear', 'fly', 'gaseous form', 'haste', 'hunger of hadar', 'hypnotic pattern', 'protection from energy', 'sleet storm', 'slow', 'spirit guardians', 'stinking cloud', 'beacon of hope', 'elemental weapon', 'aura of vitality', 'blinding smite', 'lightning arrow', 'vampiric touch'];
  for (const k of conc) {
    const { cast, ch, place, q } = setup({ spells: [title(k), 'Haste'] });
    const kb = place(3, 1);
    const sp = SPELLS[k];
    q.push(15);
    const args = sp.kind === 'area' ? (sp.origin === 'self' ? { dir: 'right' } : { at: [3, 1] }) : sp.kind === 'buff' || sp.kind === 'heal' ? { targets: ['tw'] } : { targets: [kb.token] };
    const r = cast(k, args);
    assert.equal(r.error, undefined, `${k}: ${r.error}`);
    assert.ok(ch('zib').effects?.some(e => e.spell === k && e.conc), `${k}: a concentration effect`);
    if (k !== 'haste') {
      cast('haste', { targets: ['tz'] });
      assert.ok(!ch('zib').effects?.some(e => e.spell === k), `${k}: ended by a new concentration spell`);
    }
  }
});
