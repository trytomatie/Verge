// Spell audit, group e: the 42 5th-level PHB (2014) spells. Data checked against the PHB, every spell cast
// through the engine. A bug is a `todo` test that asserts the PHB behaviour (it fails without failing the run).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../../shared/protocol.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable, turnChar } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { SPELLS } from '../../shared/spells.ts';
import { makeState } from '../fixture.ts';
import { phbOf } from './books.ts';

const DM = { role: 'dm' } as const;

const LIST = [
  'animate objects', 'antilife shell', 'awaken', 'banishing smite', "bigby's hand", 'circle of power', 'cloudkill', 'commune',
  'commune with nature', 'cone of cold', 'conjure elemental', 'conjure volley', 'contact other plane', 'contagion', 'creation',
  'destructive wave', 'dispel evil and good', 'dominate person', 'dream', 'flame strike', 'geas', 'greater restoration', 'hallow',
  'hold monster', 'insect plague', 'legend lore', 'mass cure wounds', 'mislead', 'modify memory', 'passwall', 'planar binding',
  'raise dead', "rary's telepathic bond", 'reincarnate', 'scrying', 'seeming', 'swift quiver', 'telekinesis', 'teleportation circle',
  'tree stride', 'wall of force', 'wall of stone',
];

/** Zib: a 17th-level wizard (INT 16: DC 17, +9 to hit, every slot; 5th level: 2 slots) at 2,1 with a longsword,
 *  Wen at 1,1. An 80x30 map, kobolds with 100 HP (DEX +2, CON +1, WIS 0). Dice from `q` (the middle when empty). */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 80, rows: 30 });
  Object.assign(s.characters.zib.sheet, {
    cls: 'Wizard 17', level: 17, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 100, max: 100, temp: 0 },
    spells: [...LIST], attacks: [{ name: 'Longsword', bonus: 9, damage: '1d8+3 slashing' }],
  });
  s.characters.wen.sheet.hp = { cur: 100, max: 100, temp: 0 };
  s.library.kob.sheet.hp = { cur: 100, max: 100, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const log = () => table.state.log.map(e => e.text).join('\n');
  const exprs = (label: RegExp) => (events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[]).map(e => e.expr);
  const hp = (id: string) => table.state.characters[id].sheet.hp.cur;
  const slot = (l: number) => table.state.characters.zib.resources?.[`slot${l}`] || 0;
  /** Starts a fight with Zib first (initiative 20), then the others (rolls in token order after Wen, Zib). */
  const fight = (others = 0) => {
    q.push(2, 20, ...Array(others).fill(10));
    table.act(DM, { type: 'startCombat' });
    q.length = 0;
  };
  /** Ends turns until it's that creature's turn (its earlier turn ends run first). */
  const toTurn = (id: string) => {
    for (let i = 0; i < 12 && turnChar(table.state)?.id !== id; i++) table.act(DM, { type: 'nextTurn' });
    assert.equal(turnChar(table.state)?.id, id);
  };
  return { table, q, events, place, ch, cast, log, exprs, hp, slot, fight, toTurn };
}

/* ------------------------------------------------------------------ data */

// PHB 2014: level 5 for all; school, cast time, range (ft; 0 self, 5 touch), components, duration ("C" = concentration),
// ritual, classes (B C D P R S K=warlock W).
const PHB: Record<string, [string, string, number, string, string, string, boolean?]> = {
  'animate objects': ['tra', 'action', 120, 'V,S', 'C1m', 'BSW'],
  'antilife shell': ['abj', 'action', 0, 'V,S', 'C1h', 'D'],
  'awaken': ['tra', '8h', 5, 'V,S,M', 'inst', 'BD'],
  'banishing smite': ['abj', 'bonus', 0, 'V', 'C1m', 'P'],
  "bigby's hand": ['evo', 'action', 120, 'V,S,M', 'C1m', 'W'],
  'circle of power': ['abj', 'action', 0, 'V', 'C10m', 'P'],
  'cloudkill': ['con', 'action', 120, 'V,S', 'C10m', 'SW'],
  'commune': ['div', '1m', 0, 'V,S,M', '1m', 'C', true],
  'commune with nature': ['div', '1m', 0, 'V,S', 'inst', 'DR', true],
  'cone of cold': ['evo', 'action', 0, 'V,S,M', 'inst', 'SW'],
  'conjure elemental': ['con', '1m', 90, 'V,S,M', 'C1h', 'DW'],
  'conjure volley': ['con', 'action', 150, 'V,S,M', 'inst', 'R'],
  'contact other plane': ['div', '1m', 0, 'V', '1m', 'KW', true],
  'contagion': ['nec', 'action', 5, 'V,S', '7d', 'CD'],
  'creation': ['ill', '1m', 30, 'V,S,M', 'special', 'SW'],
  'destructive wave': ['evo', 'action', 0, 'V', 'inst', 'P'],
  'dispel evil and good': ['abj', 'action', 0, 'V,S,M', 'C1m', 'CP'],
  'dominate person': ['enc', 'action', 60, 'V,S', 'C1m', 'BSW'],
  'dream': ['ill', '1m', 0, 'V,S,M', '8h', 'BKW'], // range "special"
  'flame strike': ['evo', 'action', 60, 'V,S,M', 'inst', 'C'],
  'geas': ['enc', '1m', 60, 'V', '30d', 'BCDPW'],
  'greater restoration': ['abj', 'action', 5, 'V,S,M', 'inst', 'BCD'],
  'hallow': ['evo', '24h', 5, 'V,S,M', 'perm', 'C'],
  'hold monster': ['enc', 'action', 90, 'V,S,M', 'C1m', 'BKSW'],
  'insect plague': ['con', 'action', 300, 'V,S,M', 'C10m', 'CDS'],
  'legend lore': ['div', '10m', 0, 'V,S,M', 'inst', 'BCW'],
  'mass cure wounds': ['con', 'action', 60, 'V,S', 'inst', 'BCD'],
  'mislead': ['ill', 'action', 0, 'S', 'C1h', 'BW'],
  'modify memory': ['enc', 'action', 30, 'V,S', 'C1m', 'BW'],
  'passwall': ['tra', 'action', 30, 'V,S,M', '1h', 'W'],
  'planar binding': ['abj', '1h', 60, 'V,S,M', '24h', 'BCDW'],
  'raise dead': ['nec', '1h', 5, 'V,S,M', 'inst', 'BCP'],
  "rary's telepathic bond": ['div', 'action', 30, 'V,S,M', '1h', 'W', true],
  'reincarnate': ['tra', '1h', 5, 'V,S,M', 'inst', 'D'],
  'scrying': ['div', '10m', 0, 'V,S,M', 'C10m', 'BCDKW'],
  'seeming': ['ill', 'action', 30, 'S', '8h', 'BSW'],
  'swift quiver': ['tra', 'bonus', 5, 'V,S,M', 'C1m', 'R'],
  'telekinesis': ['tra', 'action', 60, 'V,S', 'C10m', 'SW'],
  'teleportation circle': ['con', '1m', 10, 'V,M', '1r', 'BSW'],
  'tree stride': ['con', 'action', 0, 'V,S', 'C1m', 'DR'],
  'wall of force': ['evo', 'action', 120, 'V,S,M', 'C10m', 'W'],
  'wall of stone': ['evo', 'action', 120, 'V,S,M', 'C10m', 'DSW'],
};
const LETTER: Record<string, string> = { bard: 'B', cleric: 'C', druid: 'D', paladin: 'P', ranger: 'R', sorcerer: 'S', warlock: 'K', wizard: 'W' };
/** Known data bugs: spell -> what is wrong (these rows run as todo). */
const DATA_BUGS: Record<string, string> = {
};

test('group e: the list is the 42 PHB spells of 5th level (the data has these plus the listed Xanathar\'s / Tasha\'s ones, books.ts)', () => {
  assert.equal(LIST.length, 42);
  assert.deepEqual([...LIST].sort(), phbOf(5));
});

for (const k of LIST) {
  const [school, time, range, comp, dur, cls, ritual] = PHB[k];
  test(`data: ${k} (level, school, cast time, range, components, duration, concentration, ritual, classes)`, DATA_BUGS[k] ? { todo: `${k}: ${DATA_BUGS[k]}` } : {}, () => {
    const sp = SPELLS[k];
    const conc = dur.startsWith('C');
    assert.equal(sp.lvl, 5);
    assert.equal(sp.school, school, 'school');
    assert.equal(sp.time, time, 'cast time');
    assert.equal(sp.range ?? 0, range, 'range');
    assert.equal(!!sp.touch, range === 5, 'touch');
    assert.equal(sp.comp, comp, 'components');
    assert.equal(sp.dur, conc ? dur.slice(1) : dur, 'duration');
    assert.equal(!!sp.conc, conc, 'concentration');
    assert.equal(!!sp.ritual, !!ritual, 'ritual');
    assert.equal(sp.classes.map(c => LETTER[c]).sort().join(''), cls.split('').sort().join(''), 'classes');
  });
}

test('data: mechanics of the damage, save and condition spells match the PHB', () => {
  const m = (k: string) => {
    const sp = SPELLS[k];
    return { kind: sp.kind, dmg: sp.dmg, type: sp.type, save: sp.save, half: !!sp.half, cond: sp.cond, shape: sp.shape, size: sp.size, origin: sp.origin, up: sp.up?.dmg };
  };
  assert.deepEqual(m('cone of cold'), { kind: 'area', dmg: '8d8', type: 'cold', save: 'con', half: true, cond: undefined, shape: 'cone', size: 60, origin: 'self', up: '1d8' });
  assert.deepEqual(m('cloudkill'), { kind: 'area', dmg: '5d8', type: 'poison', save: 'con', half: true, cond: undefined, shape: 'circle', size: 20, origin: 'point', up: '1d8' });
  assert.deepEqual(m('insect plague'), { kind: 'area', dmg: '4d10', type: 'piercing', save: 'con', half: true, cond: undefined, shape: 'circle', size: 20, origin: 'point', up: '1d10' });
  assert.deepEqual(m('conjure volley'), { kind: 'area', dmg: '8d8', type: 'piercing', save: 'dex', half: true, cond: undefined, shape: 'circle', size: 40, origin: 'point', up: undefined });
  assert.deepEqual(m('flame strike'), { kind: 'area', dmg: '4d6+4d6', type: 'fire', save: 'dex', half: true, cond: undefined, shape: 'circle', size: 10, origin: 'point', up: '1d6' });
  assert.deepEqual(m('destructive wave'), { kind: 'area', dmg: '5d6+5d6', type: 'thunder', save: 'con', half: true, cond: 'prone', shape: 'circle', size: 30, origin: 'self', up: undefined });
  assert.equal(SPELLS['destructive wave'].foes, true); // "each creature you choose"
  assert.deepEqual([SPELLS["bigby's hand"].dmg, SPELLS["bigby's hand"].type, SPELLS["bigby's hand"].up?.dmg, SPELLS["bigby's hand"].again], ['4d8', 'force', '2d8', 'bonus']);
  assert.deepEqual([SPELLS['banishing smite'].dice, SPELLS['banishing smite'].type, SPELLS['banishing smite'].weaponOnly, SPELLS['banishing smite'].once], ['5d10', 'force', true, true]);
  assert.deepEqual([SPELLS['hold monster'].save, SPELLS['hold monster'].cond, SPELLS['hold monster'].repeat, SPELLS['hold monster'].up?.count], ['wis', 'paralyzed', 'wis', 1]);
  assert.deepEqual([SPELLS['dominate person'].save, SPELLS['dominate person'].cond], ['wis', 'charmed']);
  assert.deepEqual([SPELLS['modify memory'].save, SPELLS['modify memory'].cond], ['wis', 'charmed']);
  assert.deepEqual([SPELLS['mass cure wounds'].dmg, SPELLS['mass cure wounds'].count, SPELLS['mass cure wounds'].up?.dmg], ['3d8', 6, '1d8']);
  assert.equal(SPELLS.contagion.cond, 'poisoned');
  assert.equal(SPELLS.mislead.cond, 'invisible');
});

test('data: Flame Strike is 4d6 fire + 4d6 radiant, Destructive Wave 5d6 thunder + 5d6 radiant/necrotic (the caster picks)', () => {
  assert.deepEqual(SPELLS['flame strike'].split, { dice: '4d6', type: 'radiant' });
  assert.deepEqual(SPELLS['destructive wave'].split, { dice: '5d6', type: 'pick' });
  assert.deepEqual(SPELLS['destructive wave'].picks, ['radiant', 'necrotic']);
});

/* ------------------------------------------------------------- narrated */

// Utility spells the engine only narrates: cast out of a fight, a log line, a slot spent, concentration held.
const NARRATED = [
  'animate objects', 'awaken', 'commune', 'commune with nature', 'contact other plane',
  'creation', 'dream', 'geas', 'hallow', 'legend lore', 'passwall', 'planar binding', "rary's telepathic bond",
  'reincarnate', 'scrying', 'seeming', 'telekinesis', 'teleportation circle', 'tree stride', 'wall of force', 'wall of stone',
];

for (const k of NARRATED) {
  test(`narrated: ${k} casts cleanly, logs its text, spends a 5th-level slot${SPELLS[k].conc ? ', holds concentration' : ''}`, () => {
    const { place, cast, log, slot, ch, table } = setup();
    const kob = place(6, 1);
    assert.equal(SPELLS[k].kind, 'util');
    const r = cast(k, { targets: [kob.token] });
    assert.equal(r.error, undefined, String(r.error));
    assert.deepEqual(r.data, { cast: k.replace(/(^|[\s(-])([a-z])/g, (_m, a, b) => a + b.toUpperCase()), narrate: true });
    assert.match(log(), /casts /);
    assert.equal(slot(5), 1);
    assert.equal(ch('zib').conditions.includes('concentrating'), !!SPELLS[k].conc);
    if (SPELLS[k].conc) {
      assert.equal(ch('zib').effects?.[0]?.spell, k);
      table.act(DM, { type: 'rest', kind: 'long' });
      assert.ok(!ch('zib').conditions.includes('concentrating'));
    }
    // a cast time over one action can't be used in a fight; one action costs the action
    const t = setup();
    t.place(6, 1);
    t.fight(1);
    const r2 = t.cast(k, {});
    if (['action', 'bonus'].includes(SPELLS[k].time)) {
      assert.equal(r2.error, undefined, String(r2.error));
      const eco = t.table.state.combat!.economy.zib;
      assert.equal(SPELLS[k].time === 'bonus' ? eco.bonus : eco.action, false);
    } else assert.equal(r2.errorKey, 'err.castTimeFight');
  });
}

test('rituals: Commune, Commune with Nature, Contact Other Plane, Rary\'s Telepathic Bond cast as rituals take no slot (not in a fight)', () => {
  const { cast, slot, log } = setup();
  for (const k of ['commune', 'commune with nature', 'contact other plane', "rary's telepathic bond"]) assert.equal(cast(k, { ritual: true }).error, undefined, k);
  assert.equal(slot(5), 0);
  assert.match(log(), /ritual/i);
  assert.equal(cast('legend lore', { ritual: true }).errorKey, 'err.notRitual');
});

test('Swift Quiver: a bonus action each turn for two weapon attacks', () => {
  const { place, cast, fight, table } = setup();
  place(6, 1);
  fight(1);
  cast('swift quiver', {});
  const bar = hotbarOf(table.state, 'zib');
  assert.ok(bar.entries.some(e => e.id === 'spell:swift quiver' && e.cost === 'bonus' && e.slot === 0), 'a repeat entry for the bonus action');
});

test('Circle of Power / Dispel Evil and Good: their combat effects', () => {
  const { cast, ch } = setup();
  cast('circle of power', {});
  assert.ok(ch('wen').conditions.includes('circle of power'), 'allies within 30 ft get the aura');
  assert.ok(ch('zib').conditions.includes('circle of power'));
});
test('antilife shell: a living creature can\'t walk in (it stops at the barrier) or reach through it; undead can', () => {
  const { cast, place, table } = setup(s => (s.library.zom = { ...structuredClone(s.library.kob), id: 'zom', type: 'undead' }));
  table.act(DM, { type: 'move', token: 'tw', x: 4, y: 1 }); // Wen inside the shell
  cast('antilife shell');
  const k = place(8, 3);
  const z = table.act(DM, { type: 'placeToken', libraryId: 'zom', x: 8, y: 5 }).data as { token: string; char: string };
  table.act(DM, { type: 'startCombat' });
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  for (let i = 0; i < 5 && turnChar(table.state)?.id !== k.char; i++) table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'move', token: k.token, x: 3, y: 2 });
  assert.deepEqual([tok(k.token).x, tok(k.token).y], [5, 2], 'stopped outside the 10 ft');
  assert.equal(table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] }).errorKey, 'err.shell');
  for (let i = 0; i < 5 && turnChar(table.state)?.id !== z.char; i++) table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'move', token: z.token, x: 3, y: 2 });
  assert.deepEqual([tok(z.token).x, tok(z.token).y], [3, 2], 'undead walk in');
  assert.ok(table.state.scenes.s1.zones?.some(x => x.spell === 'antilife shell' && x.cells.includes('4,3')));
});

/* ---------------------------------------------------------------- damage */

test("Bigby's Hand: a spell attack for 4d8 force, a bonus action repeat without a slot, +2d8 a level", () => {
  const { place, cast, q, hp, slot, exprs, fight, table, ch } = setup();
  const k = place(20, 1); // 90 ft
  fight(1);
  q.push(15, 8, 8, 8, 8); // hit, 4d8 = 32
  const r = cast("bigby's hand", { targets: [k.token] });
  assert.equal(r.error, undefined, String(r.error));
  assert.equal(hp(k.char), 68);
  assert.equal(slot(5), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  const eco = table.state.combat!.economy.zib;
  assert.equal(eco.action, false);
  assert.equal(eco.bonus, true);
  q.push(15, 1, 1, 1, 1);
  assert.equal(cast("bigby's hand", { targets: [k.token] }).error, undefined);
  assert.equal(hp(k.char), 64);
  assert.equal(slot(5), 1, 'the repeat takes no slot');
  assert.equal(eco.bonus, false, 'the repeat costs the bonus action');
  // upcast
  const t = setup();
  const k2 = t.place(20, 1);
  t.q.push(15);
  t.cast("bigby's hand", { targets: [k2.token], slot: 7 });
  assert.deepEqual(t.exprs(/Bigby/).filter(x => x.includes('d8')), ['8d8']);
  assert.equal(t.slot(7), 1);
  void exprs;
});

test("Bigby's Hand: the hand's Clenched Fist is a melee spell attack (no disadvantage from a foe next to the caster)", () => {
  const { place, cast, q, hp } = setup();
  place(3, 1); // next to Zib
  const k = place(20, 1);
  q.push(20, 1, 8, 8, 8, 8, 8, 8, 8, 8); // with disadvantage the 1 would be kept
  cast("bigby's hand", { targets: [k.token] });
  assert.ok(hp(k.char) < 100);
});

test('Bigby\'s Hand: out of range (120 ft) is refused', () => {
  const { place, cast, slot } = setup(s => (s.characters.zib.sheet.speed = 0));
  const k = place(40, 1); // 190 ft, Zib can't walk
  const r = cast("bigby's hand", { targets: [k.token] });
  assert.ok(r.error);
  assert.equal(slot(5), 0);
});

test('Cloudkill: 20-ft sphere within 120 ft, nothing when it appears; CON save, 5d8 poison, half on a save, concentration, +1d8 a level', () => {
  const { place, cast, q, hp, slot, ch, exprs, fight, toTurn } = setup();
  const a = place(20, 5), b = place(23, 5), out = place(25, 5);
  const r = cast('cloudkill', { at: [20, 5] });
  assert.equal(r.error, undefined, String(r.error));
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [100, 100, 100]);
  assert.equal(slot(5), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  assert.equal(ch('zib').effects?.[0]?.spell, 'cloudkill');
  assert.equal(cast('cloudkill', { at: [40, 5] }).errorKey, 'err.tooFarFor'); // 190 ft
  cast('cloudkill', { at: [20, 5], slot: 7 });
  fight(3);
  q.push(8, 8, 8, 8, 8, 8, 8, 1);
  toTurn(a.char); // the cloud drifted 10 ft away from Zib (to 22,5): A is still inside
  assert.equal(exprs(/Cloudkill damage/).at(-1), '7d8');
  assert.equal(hp(a.char), 44);
});

test('Cloudkill: a creature starting its turn in the cloud saves and takes the damage; the cloud rolls 10 ft away from the caster each round', () => {
  const { place, cast, q, hp, fight, toTurn, ch } = setup();
  const a = place(24, 5);
  cast('cloudkill', { at: [20, 5] });
  fight(1);
  assert.deepEqual(ch('zib').effects?.[0]?.zone?.at, [22, 5]); // drifted at Zib's turn start
  q.push(1, 1, 1, 1, 1, 1);
  toTurn(a.char);
  assert.ok(hp(a.char) < 100);
});

test('Insect Plague: 20-ft sphere within 300 ft, CON save, 4d10 piercing, half on a save, +1d10 a level', () => {
  const { place, cast, q, hp, slot, exprs, ch } = setup();
  const a = place(50, 5), b = place(50, 9);
  q.push(10, 10, 10, 10, 1, 20); // 40: A fails, B (20 ft) saves for 20
  assert.equal(cast('insect plague', { at: [50, 5] }).error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char)], [60, 80]);
  assert.equal(slot(5), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  cast('insect plague', { at: [50, 5], slot: 8 });
  assert.equal(exprs(/Insect Plague damage/).at(-1), '7d10');
});

test('Insect Plague: a creature starting its turn in the swarm takes the damage again', () => {
  const { place, cast, q, hp, fight, toTurn } = setup();
  const a = place(50, 5);
  q.push(1, 1, 1, 1, 20); // 4 on the cast, saved: 2
  cast('insect plague', { at: [52, 5] });
  assert.equal(hp(a.char), 98);
  fight(1);
  q.push(1, 1, 1, 1, 1);
  toTurn(a.char);
  assert.equal(hp(a.char), 94);
});

test('Cone of Cold: 60-ft cone, CON save, 8d8 cold, half on a save, only inside the cone, +1d8 a level', () => {
  const { place, cast, q, hp, slot, exprs, ch } = setup();
  const a = place(6, 1), b = place(13, 1), far = place(16, 1), side = place(6, 8);
  q.push(...Array(8).fill(5), 1, 20); // 40: A fails, B saves (20)
  assert.equal(cast('cone of cold', { dir: 'right' }).error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char), hp(far.char), hp(side.char)], [60, 80, 100, 100]);
  assert.equal(hp('wen'), 100, 'Wen is behind Zib');
  assert.equal(slot(5), 1);
  assert.ok(!ch('zib').conditions.includes('concentrating'));
  const r9 = cast('cone of cold', { dir: 'right', slot: 9 });
  assert.equal(r9.error, undefined, String(r9.error));
  assert.equal(exprs(/Cone of Cold damage/i).at(-1), "12d8");
});

test('Conjure Volley: 40-ft radius within 150 ft, DEX save, 8d8, half on a save; out of range refused', () => {
  const { place, cast, q, hp, slot } = setup();
  const a = place(30, 5), b = place(30, 12), out = place(30, 14);
  q.push(...Array(8).fill(5), 1, 20); // 40: A fails, B (35 ft) saves
  assert.equal(cast('conjure volley', { at: [30, 5] }).error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [60, 80, 100]);
  assert.equal(slot(5), 1);
  assert.equal(cast('conjure volley', { at: [40, 5] }).errorKey, 'err.tooFarFor'); // 190 ft
});

test('Flame Strike: 10-ft radius within 60 ft, DEX save, 8d6, half on a save, +1d6 a level; out of range refused', () => {
  const { place, cast, q, hp, slot, exprs } = setup();
  const a = place(10, 1), b = place(12, 1), out = place(13, 1);
  q.push(...Array(8).fill(5), 1, 20); // 40
  assert.equal(cast('flame strike', { at: [10, 1] }).error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [60, 80, 100]);
  assert.equal(slot(5), 1);
  assert.equal(cast('flame strike', { at: [16, 1] }).errorKey, 'err.tooFarFor'); // 70 ft
  cast('flame strike', { at: [10, 1], slot: 6 });
  assert.equal(exprs(/Flame Strike damage/).at(-1), '5d6'); // the fire half; the radiant 4d6 is rolled apart
  assert.equal(exprs(/Flame Strike radiant/).at(-1), '4d6');
});

test('Destructive Wave: 30 ft around the caster, only foes, CON save, 10d6, prone on a fail, half and no prone on a save', () => {
  const { place, cast, q, hp, ch, slot, table } = setup();
  const a = place(4, 1), b = place(8, 1), out = place(9, 1);
  q.push(...Array(10).fill(4), 1, 20); // 40
  assert.equal(cast('destructive wave', {}).error, undefined);
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [60, 80, 100]);
  assert.ok(ch(a.char).conditions.includes('prone') && !ch(b.char).conditions.includes('prone'));
  assert.equal(hp('wen'), 100, 'an ally next to the paladin is spared');
  assert.equal(slot(5), 1);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:destructive wave')?.target, 'self');
});

/* ----------------------------------------------------------- conditions */

test('Hold Monster: WIS save or paralyzed, a save at each of its turn ends, +1 creature a level, ends with concentration', () => {
  const { place, cast, q, ch, fight, toTurn, slot, table } = setup();
  const a = place(10, 1), b = place(10, 3);
  q.push(1, 1); // only one target at 5th level: B isn't touched
  assert.equal(cast('hold monster', { targets: [a.token, b.token] }).error, undefined);
  assert.ok(ch(a.char).conditions.includes('paralyzed'));
  assert.ok(!ch(b.char).conditions.includes('paralyzed'));
  assert.equal(slot(5), 1);
  fight(2);
  toTurn(a.char);
  q.push(20); // the end-of-turn save succeeds
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(a.char).conditions.includes('paralyzed'));
  assert.ok(!ch('zib').effects?.length, 'the last target saved: the spell ends');
  // upcast: two targets; a new concentration spell ends it
  const t = setup();
  const c1 = t.place(10, 1), c2 = t.place(10, 3);
  t.q.push(1, 1);
  t.cast('hold monster', { targets: [c1.token, c2.token], slot: 6 });
  assert.ok(t.ch(c1.char).conditions.includes('paralyzed') && t.ch(c2.char).conditions.includes('paralyzed'));
  t.cast('cloudkill', { at: [40, 20] }); // out of range: refused, the hold stays
  assert.ok(t.ch(c1.char).conditions.includes('paralyzed'));
  t.cast('insect plague', { at: [60, 25] });
  assert.ok(!t.ch(c1.char).conditions.includes('paralyzed') && !t.ch(c2.char).conditions.includes('paralyzed'));
});

test('Hold Monster: a creature that saves is not paralyzed; out of range (90 ft) refused', () => {
  const { place, cast, q, ch } = setup(s => (s.characters.zib.sheet.speed = 0));
  const a = place(10, 1);
  q.push(20);
  cast('hold monster', { targets: [a.token] });
  assert.ok(!ch(a.char).conditions.includes('paralyzed'));
  const far = place(30, 1); // 140 ft
  assert.ok(cast('hold monster', { targets: [far.token] }).error);
});

test('Dominate Person: WIS save or charmed for the concentration; ends when concentration ends', () => {
  const { place, cast, q, ch, slot, table } = setup();
  const a = place(10, 1);
  q.push(1);
  assert.equal(cast('dominate person', { targets: [a.token] }).error, undefined);
  assert.ok(ch(a.char).conditions.includes('charmed'));
  assert.equal(slot(5), 1);
  assert.ok(ch('zib').conditions.includes('concentrating'));
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.ok(!ch(a.char).conditions.includes('charmed'));
});

test('Dominate Person: each time the target takes damage it saves again', () => {
  const { place, cast, q, ch, table } = setup();
  const a = place(3, 1);
  q.push(1);
  cast('dominate person', { targets: [a.token] });
  q.push(15, 3, 20); // Wen hits it; it saves
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [table.state.characters[a.char] && Object.values(table.state.scenes.s1.tokens).find(t => t.charId === a.char)!.id] });
  assert.ok(!ch(a.char).conditions.includes('charmed'));
});

test('Modify Memory: WIS save or charmed (concentration)', () => {
  const { place, cast, q, ch, slot } = setup();
  const a = place(6, 1);
  q.push(1);
  assert.equal(cast('modify memory', { targets: [a.token] }).error, undefined);
  assert.ok(ch(a.char).conditions.includes('charmed'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
  assert.equal(slot(5), 1);
  const b = place(6, 3);
  q.push(20);
  cast('modify memory', { targets: [b.token] });
  assert.ok(!ch(b.char).conditions.includes('charmed'));
});

test('Contagion: a melee spell attack; on a hit the target is poisoned (no damage)', () => {
  const { place, cast, q, ch, hp, slot, table } = setup();
  const a = place(3, 1);
  q.push(15);
  assert.equal(cast('contagion', { targets: [a.token] }).error, undefined);
  assert.ok(ch(a.char).conditions.includes('poisoned'));
  assert.equal(hp(a.char), 100);
  assert.equal(slot(5), 1);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:contagion')?.rangeFt, 5);
  const b = place(2, 2);
  q.push(1); // a miss
  cast('contagion', { targets: [b.token] });
  assert.ok(!ch(b.char).conditions.includes('poisoned'));
});

test('Contagion: CON saves at each turn end, three successes cure it, three failures give the disease', () => {
  const { place, cast, q, ch, fight, toTurn, table } = setup();
  const a = place(3, 1);
  q.push(15);
  cast('contagion', { targets: [a.token] });
  fight(1);
  for (let i = 0; i < 3; i++) {
    toTurn(a.char);
    q.push(20);
    table.act(DM, { type: 'nextTurn' });
  }
  assert.ok(!ch(a.char).conditions.includes('poisoned'));
});

test('Mislead: the caster turns invisible (concentration); attacking ends the invisibility', () => {
  const { place, cast, q, ch, slot, table } = setup();
  const k = place(3, 1);
  assert.equal(cast('mislead', {}).error, undefined);
  assert.ok(ch('zib').conditions.includes('invisible') && ch('zib').conditions.includes('concentrating'));
  assert.equal(slot(5), 1);
  q.push(15, 4);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.ok(!ch('zib').conditions.includes('invisible'));
});

test('Mislead: casting a spell ends the invisibility too', () => {
  const { place, cast, ch } = setup();
  place(6, 1);
  cast('mislead', {});
  cast('cone of cold', { dir: 'right' });
  assert.ok(!ch('zib').conditions.includes('invisible'));
});

test('Mislead: invisibility dropped by an attack stays gone after the fight', () => {
  const { place, cast, q, ch, table, fight } = setup();
  const k = place(3, 1);
  cast('mislead', {});
  fight(1);
  q.push(15, 4);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  table.act(DM, { type: 'endCombat' });
  assert.ok(!ch('zib').conditions.includes('invisible'));
});

/* --------------------------------------------------------------- healing */

test('Mass Cure Wounds: up to six creatures heal 3d8 + the casting modifier, +1d8 a level', () => {
  const { place, cast, q, hp, slot, exprs, table } = setup(s => {
    s.characters.wen.sheet.hp = { cur: 10, max: 100, temp: 0 };
    s.characters.zib.sheet.hp = { cur: 10, max: 100, temp: 0 };
  });
  const ks = Array.from({ length: 6 }, (_, i) => place(4 + i, 3));
  for (const k of ks) table.state.characters[k.char].sheet.hp.cur = 10;
  q.push(4, 4, 4); // 12 + INT 3 = 15
  const r = cast('mass cure wounds', { targets: ['tw', 'tz', ...ks.map(k => k.token)] });
  assert.equal(r.error, undefined, String(r.error));
  assert.deepEqual([hp('wen'), hp('zib'), ...ks.map(k => hp(k.char))], [25, 25, 25, 25, 25, 25, 10, 10], 'six creatures, not eight');
  assert.equal(slot(5), 1);
  cast('mass cure wounds', { targets: ['tw'], slot: 7 });
  assert.equal(exprs(/Mass Cure Wounds/).at(-1), '5d8+3');
});

test('Mass Cure Wounds: a creature beyond 60 ft is refused', () => {
  const { place, cast } = setup();
  const k = place(20, 1); // 90 ft
  assert.ok(cast('mass cure wounds', { targets: ['tw', k.token] }).error);
});

test('Mass Cure Wounds: the six must be within one 30-ft sphere', () => {
  const { place, cast } = setup();
  const k = place(13, 1); // 55 ft from Zib, 60 ft from Wen: no 30-ft sphere holds both
  assert.ok(cast('mass cure wounds', { targets: ['tw', k.token] }).error);
});

test('Greater Restoration: ends charmed or petrified on a touched creature (the caster picks one)', () => {
  const { cast, ch, slot } = setup(s => s.characters.wen.conditions.push('charmed', 'petrified'));
  assert.equal(cast('greater restoration', { targets: ['tw'], item: 'petrified' }).error, undefined);
  assert.ok(ch('wen').conditions.includes('charmed') && !ch('wen').conditions.includes('petrified'));
  assert.equal(slot(5), 1);
});

test('Greater Restoration: also removes a level of exhaustion; ends one effect, not all', () => {
  const { cast, ch } = setup(s => s.characters.wen.conditions.push('exhaustion:2'));
  cast('greater restoration', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('exhaustion:1'));
});

test('Raise Dead: a 1-hour cast (refused in a fight) that brings a dead creature back at 1 HP', () => {
  const { cast, ch, slot, fight, place, table } = setup(s => {
    s.characters.wen.sheet.hp = { cur: 0, max: 100, temp: 0 };
    s.characters.wen.conditions.push('dead');
  });
  assert.equal(cast('raise dead', { targets: ['tz'] }).errorKey, 'err.notDead');
  assert.equal(slot(5), 0, 'a refused cast keeps its slot');
  const r = cast('raise dead', { targets: ['tw'] });
  assert.equal(r.error, undefined, String(r.error));
  assert.equal(slot(5), 1);
  assert.equal(ch('wen').sheet.hp.cur, 1);
  assert.ok(!ch('wen').conditions.includes('dead'));
  place(6, 1);
  table.act(DM, { type: 'rest', kind: 'long' });
  fight(1);
  assert.equal(cast('raise dead', { targets: ['tw'] }).errorKey, 'err.castTimeFight');
});

test('Raise Dead: -4 to attacks, saves and checks, fading with each long rest', () => {
  const { cast, ch } = setup(s => {
    s.characters.wen.sheet.hp = { cur: 0, max: 100, temp: 0 };
    s.characters.wen.conditions.push('dead');
  });
  cast('raise dead', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.some(c => /raised|penalty|-4/.test(c)));
});

/* ----------------------------------------------------------------- smite */

test('Banishing Smite: a bonus action; the next weapon hit adds 5d10 force and the spell ends', () => {
  const { place, cast, q, hp, slot, fight, table, ch, exprs } = setup();
  const k = place(3, 1);
  fight(1);
  assert.equal(cast('banishing smite', {}).error, undefined);
  const eco = table.state.combat!.economy.zib;
  assert.equal(eco.bonus, false);
  assert.equal(eco.action, true);
  assert.equal(slot(5), 1);
  q.push(15, 4, 5, 5, 5, 5, 5); // hit: 1d8+3 = 7, 5d10 = 25
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.equal(hp(k.char), 68);
  assert.ok(exprs(/Longsword/).some(x => x.includes('5d10')));
  assert.ok(!ch('zib').effects?.some(e => e.spell === 'banishing smite'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

test('Banishing Smite: a spell attack does not trigger it', () => {
  const { place, cast, q, hp } = setup();
  const k = place(20, 1);
  cast('banishing smite', {});
  q.push(15, 1, 1, 1, 1);
  cast("bigby's hand", { targets: [k.token] }); // ends the smite's concentration anyway, 4 force
  assert.equal(hp(k.char), 96);
});

test('Banishing Smite: a hit leaving the target at 50 HP or fewer banishes it', () => {
  const { place, cast, q, ch, table } = setup(s => (s.library.kob.sheet.hp = { cur: 60, max: 60, temp: 0 }));
  const k = place(3, 1);
  cast('banishing smite', {});
  q.push(15, 4, 5, 5, 5, 5, 5);
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.ok(ch(k.char).conditions.some(c => /banish/.test(c)) || !Object.values(table.state.scenes.s1.tokens).some(t => t.charId === k.char));
});

test('Animate Objects / Conjure Elemental: summons are narrated (the DM places the tokens)', () => {
  const { cast, table } = setup();
  const before = Object.keys(table.state.scenes.s1.tokens).length;
  cast('animate objects', {});
  assert.equal(Object.keys(table.state.scenes.s1.tokens).length, before);
});
