// Spell audit, group d: every PHB (2014) spell of levels 4 and 6, checked against the book (data) and cast
// through the engine (behaviour). Bugs are test.todo (with a body that shows the right behaviour where it is
// cheap to write), so the suite stays green; the findings list is in the audit's findings-d.json.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { SPELLS, speedOf, spellDice } from '../../shared/spells.ts';
import { en } from '../../shared/i18n/en.ts';
import { makeState } from '../fixture.ts';
import { sees } from '../../shared/vision.ts';
import { phbOf } from './books.ts';

const DM = { role: 'dm' } as const;

/** Zib (Wizard 17, INT 16: spell DC 17, three slots of every level 4-6) at 2,1, Wen at 1,1, on a 40x30 map;
 *  kobolds with 200 HP (DEX +2, CON +1, WIS/CHA +0: a d20 of 10, the default die, fails every save). */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 40, rows: 30 });
  Object.assign(s.characters.zib.sheet, {
    cls: 'Wizard 17', level: 17, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 },
    hp: { cur: 60, max: 60, temp: 0 }, slots: [4, 3, 3, 3, 3, 3, 2, 1, 1], spells: LIST, ...zib,
  });
  s.characters.wen.sheet.hp = { cur: 20, max: 20, temp: 0 };
  s.library.kob.sheet.hp = { cur: 200, max: 200, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const hp = (id: string) => table.state.characters[id].sheet.hp.cur;
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const log = () => table.state.log.map(e => e.text).join('\n');
  const used = (l: number) => ch('zib').resources?.[`slot${l}`] || 0;
  const conds = (id: string) => table.state.characters[id].conditions;
  /** Initiative: Zib 17, Wen 7, then the kobolds (3 each); the fight starts on Zib's turn. */
  const fight = () => {
    q.push(5, 15, ...Array(Object.keys(table.state.scenes.s1.tokens).length - 2).fill(1));
    table.act(DM, { type: 'startCombat' });
  };
  const next = () => table.act(DM, { type: 'nextTurn' });
  return { table, q, place, ch, hp, cast, log, used, conds, fight, next };
}

/* --------------------------------------------------------------- the list */

// PHB 2014 rows in the data file's own format: school, cast time (+r ritual), range, components, duration
// (C = concentration), classes (B C D P R S K=warlock W).
const PHB: Record<string, string> = {
  'arcane eye': 'div A 30 VSM C1h W',
  'aura of life': 'abj A self V C10m P',
  'aura of purity': 'abj A self V C10m P',
  'banishment': 'abj A 60 VSM C1m CKPSW',
  'blight': 'nec A 30 VS inst DKSW',
  'compulsion': 'enc A self VS C1m B', // PHB range 30 ft: the data makes it a 30 ft area around the caster
  'confusion': 'enc A 90 VSM C1m BDSW',
  'conjure minor elementals': 'con 1m 90 VS C1h DW',
  'conjure woodland beings': 'con A 60 VSM C1h DR',
  'control water': 'tra A 300 VSM C10m CDW',
  'death ward': 'abj A touch VS 8h CP',
  'dimension door': 'con A 500 V inst BKSW',
  'divination': 'div A+r self VSM inst C',
  'dominate beast': 'enc A 60 VS C1m DS',
  "evard's black tentacles": 'con A 90 VSM C1m W',
  'fabricate': 'tra 10m 120 VSM inst W',
  'fire shield': 'evo A self VSM 10m W',
  'freedom of movement': 'abj A touch VSM 1h BCDR',
  'giant insect': 'tra A 30 VS C10m D',
  'grasping vine': 'con B 30 VS C1m DR',
  'greater invisibility': 'ill A touch VS C1m BSW',
  'guardian of faith': 'con A 30 V 8h C',
  'hallucinatory terrain': 'ill 10m 300 VSM 24h BDKW',
  'ice storm': 'evo A 300 VSM inst DSW',
  "leomund's secret chest": 'con A touch VSM inst W',
  'locate creature': 'div A self VSM C1h BCDPRW',
  "mordenkainen's faithful hound": 'con A 30 VSM 8h W',
  "mordenkainen's private sanctum": 'abj 10m 120 VSM 24h W',
  "otiluke's resilient sphere": 'evo A 30 VSM C1m W',
  'phantasmal killer': 'ill A 120 VS C1m W',
  'polymorph': 'tra A 60 VSM C1h BDSW',
  'staggering smite': 'evo B self V C1m P',
  'stone shape': 'tra A touch VSM inst CDW',
  'stoneskin': 'abj A touch VSM C1h DRSW',
  'wall of fire': 'evo A 120 VSM C1m DSW',
  'arcane gate': 'con A 500 VS C10m KSW',
  'blade barrier': 'evo A 90 VS C10m C',
  'chain lightning': 'evo A 150 VSM inst SW',
  'circle of death': 'nec A 150 VSM inst KSW',
  'conjure fey': 'con 1m 90 VS C1h DK',
  'contingency': 'evo 10m self VSM 10d W',
  'create undead': 'nec 1m 10 VSM inst CKW',
  'disintegrate': 'tra A 60 VSM inst SW',
  "drawmij's instant summons": 'con 1m+r touch VSM perm W',
  'eyebite': 'nec A 60 VS C1m BKSW', // PHB range self, each target within 60 ft: the data's 60 is the same thing
  'find the path': 'div 1m self VSM C24h BCD',
  'flesh to stone': 'tra A 60 VSM C1m KW',
  'forbiddance': 'abj 10m+r touch VSM 24h C',
  'globe of invulnerability': 'abj A self VSM C1m SW',
  'guards and wards': 'abj 10m touch VSM 24h BW',
  'harm': 'nec A 60 VS inst C',
  'heal': 'evo A 60 VS inst CD',
  "heroes' feast": 'con 10m 30 VSM inst CD',
  'magic jar': 'nec 1m self VSM special W',
  'mass suggestion': 'enc A 60 VM 24h BKSW',
  'move earth': 'tra A 120 VSM C2h DSW',
  "otiluke's freezing sphere": 'evo A 300 VSM inst W',
  "otto's irresistible dance": 'enc A 30 V C1m BW',
  'planar ally': 'con 10m 60 VS inst C',
  'programmed illusion': 'ill A 120 VSM perm BW',
  'sunbeam': 'evo A self VSM C1m DSW',
  'transport via plants': 'con A 10 VSM 1r D',
  'true seeing': 'div A touch VSM 1h BCKSW',
  'wall of ice': 'evo A 120 VSM C10m W',
  'wall of thorns': 'con A 120 VSM C10m D',
  'wind walk': 'tra 1m 30 VSM 8h D',
  'word of recall': 'con A 5 V inst C',
};
const LIST = Object.keys(PHB);
const TIME: Record<string, string> = { A: 'action', B: 'bonus', R: 'reaction', '1m': '1m', '10m': '10m', '1h': '1h' };
const CLS: Record<string, string> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };

test('group d: 67 spells of levels 4 and 6, all in the data', () => {
  assert.equal(LIST.length, 67);
  for (const k of LIST) assert.ok(SPELLS[k], k);
  assert.equal(LIST.filter(k => SPELLS[k].lvl === 4).length, 35);
  assert.equal(LIST.filter(k => SPELLS[k].lvl === 6).length, 32);
  assert.deepEqual([...phbOf(4), ...phbOf(6)].sort(), [...LIST].sort(), 'exactly these, plus the listed Xanathar\'s / Tasha\'s ones (books.ts)');
});

test('group d data: school, cast time, ritual, range, components, duration, concentration, classes match the PHB', () => {
  for (const k of LIST) {
    const [school, time, range, comp, dur, cls] = PHB[k].split(' ');
    const [t, r] = time.split('+');
    const sp = SPELLS[k];
    const want = {
      school, time: TIME[t], ritual: !!r, range: range === 'self' ? 0 : range === 'touch' ? 5 : Number(range), touch: range === 'touch',
      comp: comp.split('').join(','), dur: dur.replace(/^C/, ''), conc: dur.startsWith('C'), classes: cls.split('').map(x => CLS[x]).sort(),
    };
    const got = { school: sp.school, time: sp.time, ritual: !!sp.ritual, range: sp.range, touch: !!sp.touch, comp: sp.comp, dur: sp.dur, conc: !!sp.conc, classes: [...sp.classes].sort() };
    assert.deepEqual(got, want, k);
  }
});

test('group d data: saves, damage, half on a save, conditions, areas and upcasting match the PHB', () => {
  const pick = (k: string) => {
    const sp = SPELLS[k];
    return Object.fromEntries(Object.entries({ save: sp.save, dmg: sp.dmg, type: sp.type, half: sp.half, cond: sp.cond, count: sp.count, repeat: sp.repeat, tick: sp.tick, shape: sp.shape, size: sp.size, up: sp.up }).filter(([, v]) => v !== undefined));
  };
  const want: Record<string, object> = {
    banishment: { save: 'cha', cond: 'banished', count: 1, up: { count: 1 } },
    blight: { save: 'con', dmg: '8d8', type: 'necrotic', half: true, up: { dmg: '1d8' } },
    compulsion: { save: 'wis', cond: 'compulsion', repeat: 'wis', shape: 'circle', size: 30 },
    'dominate beast': { save: 'wis', cond: 'charmed' },
    "evard's black tentacles": { save: 'dex', dmg: '3d6', type: 'bludgeoning', cond: 'restrained', shape: 'cube', size: 20 },
    "otiluke's resilient sphere": { save: 'dex', cond: 'sphered' },
    'phantasmal killer': { save: 'wis', cond: 'frightened', repeat: 'wis', tick: '4d10', type: 'psychic', up: { dmg: '1d10' } },
    polymorph: { save: 'wis', cond: 'polymorphed' },
    'staggering smite': { type: 'psychic' },
    'wall of fire': { save: 'dex', dmg: '5d8', type: 'fire', half: true, shape: 'wall', size: 60, up: { dmg: '1d8' } },
    'blade barrier': { save: 'dex', dmg: '6d10', type: 'slashing', half: true, shape: 'wall', size: 100 },
    'chain lightning': { save: 'dex', dmg: '10d8', type: 'lightning', half: true, count: 4, up: { count: 1 } },
    'circle of death': { save: 'con', dmg: '8d6', type: 'necrotic', half: true, shape: 'circle', size: 60, up: { dmg: '2d6' } },
    disintegrate: { save: 'dex', dmg: '10d6+40', type: 'force', up: { dmg: '3d6' } },
    eyebite: { save: 'wis', cond: 'asleep' },
    'flesh to stone': { save: 'con', cond: 'restrained', repeat: 'con' },
    harm: { save: 'con', dmg: '14d6', type: 'necrotic', half: true },
    heal: { dmg: '70', up: { dmg: '10' } },
    'mass suggestion': { save: 'wis', cond: 'charmed', count: 12 },
    "otiluke's freezing sphere": { save: 'con', dmg: '10d6', type: 'cold', half: true, shape: 'circle', size: 60, up: { dmg: '1d6' } },
    "otto's irresistible dance": { cond: 'dancing' }, // its save is the creature's action (escape: 'wis')
    sunbeam: { save: 'con', dmg: '6d8', type: 'radiant', half: true, cond: 'blinded', shape: 'line', size: 60 },
    'wall of ice': { save: 'dex', dmg: '10d6', type: 'cold', half: true, shape: 'wall', size: 100, up: { dmg: '2d6' } },
    'wall of thorns': { save: 'dex', dmg: '7d8', type: 'piercing', half: true, shape: 'wall', size: 60, up: { dmg: '1d8' } },
  };
  for (const [k, w] of Object.entries(want)) assert.deepEqual(pick(k), w, k);
  assert.equal(SPELLS['staggering smite'].dice, '4d6');
  assert.equal(SPELLS.heal.noMod, true);
  assert.deepEqual(SPELLS.heal.cures, ['blinded', 'deafened']);
  assert.equal(SPELLS.harm.noKill, true);
  assert.equal(SPELLS["otto's irresistible dance"].save, undefined, 'no save on the cast');
  assert.equal(spellDice(SPELLS['ice storm'], 5, 17), '3d8+4d6');
  assert.equal(spellDice(SPELLS['circle of death'], 8, 17), '12d6');
  assert.equal(spellDice(SPELLS.disintegrate, 9, 17), '19d6+40');
});

test('confusion data: a higher slot widens the sphere by 5 ft a level (no `up`, size stays 10 ft)', () => {
  assert.ok(SPELLS.confusion.up);
});

test('group d hotbar: every spell costs an action, except the bonus-action Grasping Vine and Staggering Smite', () => {
  const { table } = setup();
  const bar = hotbarOf(table.state, 'zib').entries;
  for (const k of LIST) {
    const e = bar.find(x => x.id === `spell:${k}`);
    assert.ok(e, `${k}: on the bar`);
    assert.equal(e!.cost, k === 'grasping vine' || k === 'staggering smite' ? 'bonus' : 'action', k);
    assert.equal(e!.slot, SPELLS[k].lvl, k);
  }
});

/* ------------------------------------------------------------ narrated ones */

const NARRATED = LIST.filter(k => SPELLS[k].kind === 'util' && !SPELLS[k].control);

test('narrated spells (util): cast cleanly out of a fight, log their text and spend a slot of their level', () => {
  assert.equal(NARRATED.length, 24);
  for (const k of NARRATED) {
    const { cast, used, log, place } = setup();
    const kob = place(4, 1);
    const r = cast(k, { targets: [kob.token] });
    assert.equal(r.error, undefined, `${k}: ${r.error}`);
    assert.equal((r.data as { narrate?: boolean }).narrate, true, k);
    assert.equal(used(SPELLS[k].lvl), 1, `${k}: slot`);
    assert.ok(log().toLowerCase().includes(String(en[`sp.${k}`]).toLowerCase()), `${k}: log line`);
  }
});

test('ritual spells of group d (Divination, Drawmij\'s Instant Summons, Forbiddance) cast as rituals without a slot', () => {
  for (const k of ['divination', "drawmij's instant summons", 'forbiddance']) {
    const { cast, used } = setup();
    const r = cast(k, { ritual: true });
    assert.equal(r.error, undefined, `${k}: ${r.error}`);
    assert.equal(used(SPELLS[k].lvl), 0, k);
  }
});

test('spells that take a minute or longer to cast are refused in a fight', () => {
  const { cast, fight, used } = setup();
  fight();
  for (const k of ['conjure minor elementals', 'fabricate', 'conjure fey', 'create undead', "heroes' feast", 'wind walk']) {
    assert.equal(cast(k).errorKey, 'err.castTimeFight', k);
  }
  assert.equal(used(4) + used(6), 0);
});

test('Guardian of Faith: foes entering or starting their turn within 10 ft save (DEX) against 20 radiant, half on a save; gone after 60', () => {
  const { place, cast, hp, q, table, fight, ch } = setup();
  const a = place(12, 1);
  assert.equal(cast('guardian of faith', { at: [6, 1] }).ok, true);
  assert.equal(hp('wen'), 20); // allies are safe
  fight();
  table.act(DM, { type: 'nextTurn' }); // Wen
  q.push(1);
  table.act(DM, { type: 'nextTurn' }); // the kobold's turn
  table.act(DM, { type: 'move', token: a.token, x: 8, y: 1 }); // enters: fails, 20
  assert.equal(hp(a.char), 180);
  for (let i = 0; i < 3; i++) table.act(DM, { type: 'nextTurn' }); // its next turn start: 20 more (40 dealt)
  assert.equal(hp(a.char), 160);
  for (let i = 0; i < 3; i++) table.act(DM, { type: 'nextTurn' }); // 60 dealt: the guardian vanishes
  assert.equal(hp(a.char), 140);
  assert.equal(ch('zib').effects?.some(e => e.spell === 'guardian of faith'), false);
});
test('globe of invulnerability: spells of 5th level or lower from outside never reach those inside (one level more a slot above 6th); a 6th-level one does; spells from inside go out', () => {
  const { cast, place, table, hp, q } = setup({}, s => Object.assign(s.library.kob.sheet, { spells: ['Fire Bolt', 'Harm', 'Blight'], slots: [3, 3, 3, 3, 3, 3] }));
  const k = place(8, 1);
  cast('globe of invulnerability'); // around Zib (2,1), Wen (1,1) inside
  assert.equal(table.act(DM, { type: 'use', char: k.char, action: 'spell:fire bolt', targets: ['tw'] }).errorKey, 'err.globe');
  table.act(DM, { type: 'use', char: k.char, action: 'spell:blight', targets: ['tz'] }); // 4th level: stopped
  assert.equal(hp('zib'), 60);
  q.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
  table.act(DM, { type: 'use', char: k.char, action: 'spell:harm', targets: ['tz'] }); // 6th level: through
  assert.ok(hp('zib') < 60);
  q.push(...Array(8).fill(1));
  cast('blight', { targets: [k.token] });
  assert.ok(hp(k.char) < 200);
  cast('globe of invulnerability', { slot: 7 }); // now 6th-level spells stop too
  const before = hp('zib');
  table.act(DM, { type: 'use', char: k.char, action: 'spell:harm', targets: ['tz'] });
  assert.equal(hp('zib'), before);
});
test('grasping vine: the vine grows on its own square (a marker), reaches 30 ft from there and pulls toward itself; it goes when the spell ends', () => {
  const { place, cast, q, table, ch } = setup();
  const a = place(14, 1);
  q.push(2);
  cast('grasping vine', { targets: [a.token], at: [8, 1] }); // vine 30 ft from Zib, the kobold 30 ft from the vine
  const e = ch('zib').effects!.find(x => x.spell === 'grasping vine')!;
  const sc = () => table.state.scenes.s1;
  const vine = sc().tokens[e.marker!];
  assert.deepEqual([vine.x, vine.y], [8, 1]);
  assert.deepEqual([sc().tokens[a.token].x, sc().tokens[a.token].y], [10, 1]); // 20 ft toward the vine, not toward Zib
  const far = place(16, 8);
  assert.equal(cast('grasping vine', { targets: [far.token] }).errorKey, 'err.tooFarFromIt');
  cast('wall of fire', { at: [20, 20] }); // concentration on something else: the vine is gone
  assert.equal(table.state.scenes.s1.tokens[e.marker!], undefined);
});

/* ---------------------------------------------------------------- level 4 */

test('Banishment: CHA save or banished (concentration); upcast to 5th takes two creatures', () => {
  const { place, cast, conds, used, ch, q } = setup();
  const a = place(5, 1), b = place(5, 3);
  q.push(20); // a saves
  cast('banishment', { targets: [a.token] });
  assert.ok(!conds(a.char).includes('banished'));
  assert.equal(used(4), 1);
  cast('banishment', { targets: [a.token, b.token], slot: 5 });
  assert.ok(conds(a.char).includes('banished') && conds(b.char).includes('banished'));
  assert.equal(used(5), 1);
  assert.ok(ch('zib').effects?.some(e => e.spell === 'banishment' && e.conc));
  cast('wall of fire', { at: [10, 10] }); // a new concentration spell brings them back
  assert.ok(!conds(a.char).includes('banished'));
});

test('banishment: the token leaves the map and comes back where it was; a native of another plane held for the whole minute stays gone', () => {
  const { place, cast, table, fight, next, ch } = setup({}, s => (s.library.imp = { ...structuredClone(s.library.kob), id: 'imp', type: 'fiend' }));
  const a = place(4, 1);
  const sc = () => table.state.scenes.s1;
  cast('banishment', { targets: [a.token] });
  assert.equal(sc().tokens[a.token], undefined);
  assert.equal(cast('blight', { targets: [a.token] }).ok, false); // nothing there to hit
  table.act(DM, { type: 'move', token: 'tw', x: 9, y: 9 });
  cast('wall of fire', { at: [20, 20] }); // concentration on something else: it returns
  assert.deepEqual([sc().tokens[a.token].x, sc().tokens[a.token].y], [4, 1]);
  const imp = table.act(DM, { type: 'placeToken', libraryId: 'imp', x: 6, y: 6 }).data as { token: string; char: string };
  fight();
  cast('banishment', { targets: [imp.token] });
  for (let i = 0; i < 60 && ch('zib').effects?.some(e => e.spell === 'banishment'); i++) next(); // the full minute
  assert.equal(sc().tokens[imp.token], undefined);
  assert.ok(!ch(imp.char).conditions.includes('banished'));
});

test('Blight: CON save, 8d8 necrotic, half on a save, +1d8 a slot level, 30 ft range', () => {
  const { place, cast, hp, q } = setup();
  const a = place(4, 1), b = place(4, 3), far1 = place(12, 1), far2 = place(12, 3);
  q.push(...Array(8).fill(8)); // 64, fails
  cast('blight', { targets: [a.token] });
  assert.equal(hp(a.char), 136);
  q.push(...Array(8).fill(8), 20); // saves: 32
  cast('blight', { targets: [b.token] });
  assert.equal(hp(b.char), 168);
  q.push(...Array(9).fill(1)); // 5th level: 9d8
  cast('blight', { targets: [a.token], slot: 5 });
  assert.equal(hp(a.char), 127);
  assert.equal(cast('blight', { targets: [far1.token, far2.token] }).errorKey, 'err.tooFarTo'); // 50 ft
});

test('Compulsion (narrated control): foes within 30 ft save (WIS) or are under it, allies and far foes are not', () => {
  const { place, cast, conds, ch } = setup();
  const near = place(5, 1), far = place(9, 1); // 15 ft, 35 ft
  cast('compulsion');
  assert.ok(conds(near.char).includes('compulsion'));
  assert.ok(!conds(far.char).includes('compulsion') && !conds('wen').includes('compulsion'));
  const e = ch('zib').effects?.find(x => x.spell === 'compulsion');
  assert.equal(e?.save?.ab, 'wis');
});

test('Confusion: a 10 ft sphere within 90 ft, WIS save or confused, saving again at each turn end', () => {
  const { place, cast, conds, q, fight, next } = setup();
  const a = place(10, 5), b = place(12, 5), c = place(13, 5);
  cast('confusion', { at: [10, 5] });
  assert.ok(conds(a.char).includes('confused') && conds(b.char).includes('confused'));
  assert.ok(!conds(c.char).includes('confused'), '15 ft from the centre');
  fight();
  next(); // Wen
  next(); // the first kobold
  q.push(20); // a's turn ends: saves
  next();
  assert.ok(!conds(a.char).includes('confused'));
  assert.equal(cast('confusion', { at: [39, 29] }).errorKey, 'err.tooFarFor');
});

test('confusion: a d10 at the start of each turn decides (1 wanders, 2-6 nothing, 7-8 attacks a creature in reach, 9-10 acts normally); no reactions', () => {
  const { place, cast, q, fight, next, table, log } = setup();
  const a = place(10, 5), b = place(11, 5);
  cast('confusion', { at: [10, 5] });
  fight(); // Zib, Wen, a, b
  next(); // Wen
  q.push(4);
  next(); // a: nothing this turn
  const eco = () => table.state.combat!.economy;
  assert.deepEqual([eco()[a.char].action, eco()[a.char].reaction, table.state.scenes.s1.tokens[a.token].x], [false, false, 10]);
  q.push(1, 7); // a's end-of-turn save fails; b rolls 7: lashes out at a, the only creature in reach
  next();
  assert.match(log(), /lashes out at Kobold/);
  assert.equal(eco()[b.char].action, false);
  q.push(1); // b's save fails
  next();
  next();
  q.push(10); // a rolls 10: acts normally
  next();
  assert.equal(eco()[a.char].action, true);
  q.push(1, 1, 3); // a's save fails; b rolls 1 and wanders (d8 = 3: east)
  next();
  assert.ok(table.state.scenes.s1.tokens[b.token].x > 11);
});
test('confusion: a 5th-level slot widens it to 15 ft', () => {
  const { place, cast, conds } = setup();
  const c = place(13, 5);
  cast('confusion', { at: [10, 5], slot: 5 });
  assert.ok(conds(c.char).includes('confused'));
});

test('Death Ward: the first drop to 0 HP stops at 1, then the ward is gone', () => {
  const { place, cast, conds, hp, q, table } = setup({}, s => (s.characters.wen.sheet.hp = { cur: 5, max: 20, temp: 0 }));
  const k = place(1, 2);
  cast('death ward', { targets: ['tw'] });
  assert.ok(conds('wen').includes('death ward'));
  q.push(15, 4);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(hp('wen'), 1);
  assert.ok(!conds('wen').includes('death ward'));
});

test('Dimension Door: a teleport up to 500 ft to a free square, a 4th-level slot', () => {
  const { place, cast, table, used } = setup();
  place(20, 10);
  assert.equal(cast('dimension door', { at: [20, 10] }).errorKey, 'err.squareTaken');
  assert.equal(cast('dimension door', { at: [30, 20] }).ok, true);
  assert.deepEqual([table.state.scenes.s1.tokens.tz.x, table.state.scenes.s1.tokens.tz.y], [30, 20]);
  assert.equal(used(4), 1);
});

test('dimension door: one willing creature within 5 ft comes along (the bar\'s pick); a foe or a far one does not', () => {
  const { place, cast, table } = setup();
  const sc = () => table.state.scenes.s1;
  const picks = hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:dimension door')!.picks!;
  assert.deepEqual(picks.map(p => p.id), ['alone', 'wen']);
  assert.equal(cast('dimension door', { at: [30, 20], item: 'wen' }).ok, true);
  assert.deepEqual([sc().tokens.tz.x, sc().tokens.tz.y], [30, 20]);
  assert.ok(Math.max(Math.abs(sc().tokens.tw.x - 30), Math.abs(sc().tokens.tw.y - 20)) === 1, `Wen at ${sc().tokens.tw.x},${sc().tokens.tw.y}`);
  const k = place(31, 21);
  assert.equal(cast('dimension door', { at: [5, 5], targets: [k.token] }).errorKey, 'err.passengerHostile');
  table.act(DM, { type: 'move', token: 'tw', x: 25, y: 25 });
  assert.equal(cast('dimension door', { at: [5, 5], item: 'wen' }).errorKey, 'err.passengerFar');
});

test('Dominate Beast: WIS save or charmed (concentration)', () => {
  const { place, cast, conds, q } = setup({}, s => (s.library.kob.type = 'beast'));
  const a = place(5, 1), b = place(5, 3);
  q.push(20);
  cast('dominate beast', { targets: [a.token] });
  assert.ok(!conds(a.char).includes('charmed'));
  cast('dominate beast', { targets: [b.token] });
  assert.ok(conds(b.char).includes('charmed'));
});

test('dominate beast: only beasts (a kobold is refused); the beast joins the caster\'s side, its player commands it, it saves again when damaged; higher slots last longer', () => {
  const { place, cast, ch, q, table } = setup({}, s => {
    s.library.wolf = { ...structuredClone(s.library.kob), id: 'wolf', type: 'beast' };
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    s.characters.zib.player = 'p1';
  });
  const a = place(5, 1);
  assert.equal(cast('dominate beast', { targets: [a.token] }).errorKey, 'err.notBeastTarget');
  const w = table.act(DM, { type: 'placeToken', libraryId: 'wolf', x: 5, y: 3 }).data as { token: string; char: string };
  cast('dominate beast', { targets: [w.token] });
  assert.deepEqual([ch(w.char).side, ch(w.char).owner], ['party', 'zib']);
  const P1 = { role: 'player', id: 'p1' } as const;
  q.push(15, 2);
  assert.equal(table.act(P1, { type: 'use', char: w.char, action: 'w:0', targets: [a.token] }).ok, true); // Zib's player commands it
  q.push(15, 2, 20); // hit by the kobold: a new save, 20 frees it
  table.act(DM, { type: 'use', char: a.char, action: 'w:0', targets: [w.token] });
  assert.deepEqual([ch(w.char).side, ch(w.char).owner], ['enemy', undefined]);
  for (const [slot, left] of [[5, 100], [6, 600], [7, 4800]]) {
    q.push(1);
    cast('dominate beast', { targets: [w.token], slot });
    assert.equal(ch('zib').effects?.find(e => e.spell === 'dominate beast')?.left, left);
  }
});
test('dominate person: humanoids only; an NPC caster\'s thrall fights for it under the engine', () => {
  const { place, cast, ch, q, table, fight, next } = setup({}, s => {
    s.library.wolf = { ...structuredClone(s.library.kob), id: 'wolf', type: 'beast' };
    Object.assign(s.library.kob.sheet, { spells: ['Dominate Person'], slots: [3, 3, 3, 3, 3] });
  });
  const w = table.act(DM, { type: 'placeToken', libraryId: 'wolf', x: 5, y: 3 }).data as { token: string; char: string };
  cast('dominate person', { targets: [w.token] });
  assert.equal(ch(w.char).owner, undefined);
  const k = place(1, 3); // a kobold mage dominates Wen
  q.push(1);
  table.act(DM, { type: 'use', char: k.char, action: 'spell:dominate person', targets: ['tw'] });
  assert.deepEqual([ch('wen').side, ch('wen').owner], ['enemy', k.char]);
  fight();
  next(); // Wen's turn: played by the engine for the kobold, it goes for Zib
  q.push(15, 3);
  table.act(DM, { type: 'monsterTurn' });
  assert.ok(ch('zib').sheet.hp.cur < 60);
});

test("Evard's Black Tentacles: a 20 ft square, DEX save or 3d6 bludgeoning and restrained, nothing on a save", () => {
  const { place, cast, conds, hp, q, ch } = setup();
  const a = place(10, 5), b = place(11, 6), out = place(14, 5);
  q.push(6, 6, 6, 1, 20);
  cast("evard's black tentacles", { at: [10, 5] });
  assert.equal(hp(a.char), 182);
  assert.ok(conds(a.char).includes('restrained'));
  assert.equal(hp(b.char), 200);
  assert.ok(!conds(b.char).includes('restrained'));
  assert.equal(hp(out.char), 200);
  assert.equal(ch('zib').effects?.find(e => e.spell === "evard's black tentacles")?.save, undefined); // escape is an action
});

test("Evard's Black Tentacles: a restrained creature takes 3d6 at its turn start (no save); one entering saves or is caught; escape is an action (STR or DEX check)", () => {
  const { place, cast, conds, hp, q, table, fight } = setup();
  const a = place(10, 5), b = place(16, 5);
  q.push(6, 6, 6, 1);
  cast("evard's black tentacles", { at: [10, 5] }); // a: 18, restrained
  fight();
  table.act(DM, { type: 'nextTurn' }); // Wen
  q.push(2, 2, 2);
  table.act(DM, { type: 'nextTurn' }); // a starts its turn held: 6
  assert.equal(hp(a.char), 176);
  q.push(20);
  table.act(DM, { type: 'use', char: a.char, action: 'act:escape' }); // DEX +2 (acrobatics) beats STR
  assert.ok(!conds(a.char).includes('restrained'));
  table.act(DM, { type: 'nextTurn' }); // b
  q.push(3, 3, 3, 1);
  table.act(DM, { type: 'move', token: b.token, x: 12, y: 5 }); // the square covers 9..12
  assert.equal(hp(b.char), 191);
  assert.ok(conds(b.char).includes('restrained'));
});

test('Fire Shield: a 10-minute buff on the caster (no concentration)', () => {
  const { cast, conds, ch } = setup();
  assert.equal(cast('fire shield').ok, true);
  assert.ok(conds('zib').includes('fire shield'));
  const e = ch('zib').effects?.find(x => x.spell === 'fire shield');
  assert.ok(e && !e.conc && e.left === 100);
});

test('fire shield: no 2d8 fire/cold to a creature that hits the caster in melee, no cold/fire resistance', () => {
  const { place, cast, hp, q, table } = setup();
  const k = place(3, 1);
  cast('fire shield');
  q.push(15, 4);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.ok(hp(k.char) < 200);
});

test('Freedom of Movement: ends restrained / grappled / paralyzed, speed stays while restrained', () => {
  const { cast, conds } = setup({}, s => s.characters.wen.conditions.push('restrained', 'grappled'));
  cast('freedom of movement', { targets: ['tw'] });
  assert.ok(conds('wen').includes('free moving'));
  assert.ok(!conds('wen').includes('restrained') && !conds('wen').includes('grappled'));
});

test('freedom of movement: magic can still paralyze or restrain the creature afterwards (Hold Person lands)', () => {
  const { cast, conds } = setup({ spells: ['freedom of movement', 'hold person'] });
  cast('freedom of movement', { targets: ['tw'] });
  cast('hold person', { targets: ['tw'] });
  assert.ok(!conds('wen').includes('paralyzed'));
});

test('Greater Invisibility: invisible (concentration), attacks with advantage', () => {
  const { place, cast, conds, q, table, log } = setup();
  const k = place(1, 2);
  cast('greater invisibility', { targets: ['tw'] });
  assert.ok(conds('wen').includes('invisible'));
  q.push(2, 15, 3); // advantage: two d20s, the 15 hits
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.match(log(), /advantage/i);
});

test('greater invisibility: attacking ends it like plain Invisibility (the attack drops "invisible")', () => {
  const { place, cast, conds, q, table } = setup();
  const k = place(1, 2);
  cast('greater invisibility', { targets: ['tw'] });
  q.push(2, 15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.ok(conds('wen').includes('invisible'));
});

test('Ice Storm: a 20 ft radius within 300 ft, DEX save, 2d8+4d6, half on a save, +1d8 a slot level', () => {
  const { place, cast, hp, q } = setup();
  const a = place(10, 5), b = place(14, 5), out = place(15, 5);
  q.push(8, 8, 6, 6, 6, 6, 1, 20);
  cast('ice storm', { at: [10, 5] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [160, 180, 200]);
  q.push(1, 1, 1, 1, 1, 1, 1); // 5th: 3d8+4d6
  cast('ice storm', { at: [10, 5], slot: 5 });
  assert.equal(hp(a.char), 153);
});

test('ice storm: all its damage is cold; the 2d8 (and upcast d8s) should be bludgeoning', () => {
  const { place, cast, hp, q } = setup({}, s => (s.library.kob.sheet.resist = ['cold']));
  const a = place(10, 5);
  q.push(8, 8, 6, 6, 6, 6); // 16 bludgeoning + 24 cold (halved: 12)
  cast('ice storm', { at: [10, 5] });
  assert.equal(hp(a.char), 172);
});

test("Otiluke's Resilient Sphere: DEX save or enclosed (concentration)", () => {
  const { place, cast, conds } = setup();
  const a = place(5, 1);
  cast("otiluke's resilient sphere", { targets: [a.token] });
  assert.ok(conds(a.char).includes('sphered'));
});

test("otiluke's resilient sphere: nothing gets in or out (no damage, no attacks either way), it rolls at half speed, Disintegrate breaks it", () => {
  const { place, cast, hp, table, ch, conds } = setup();
  const a = place(5, 1);
  cast("otiluke's resilient sphere", { targets: [a.token] });
  cast('blight', { targets: [a.token, a.token] }); // 15 ft
  assert.equal(hp(a.char), 200);
  assert.equal(table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [a.token] }).errorKey, 'err.inSphere');
  table.act(DM, { type: 'move', token: 'tw', x: 4, y: 1 });
  assert.equal(table.act(DM, { type: 'use', char: a.char, action: 'w:0', targets: ['tw'] }).errorKey, 'err.inSphere');
  assert.equal(speedOf(ch(a.char)), 15);
  cast('disintegrate', { targets: [a.token] });
  assert.ok(!conds(a.char).includes('sphered'));
  assert.equal(hp(a.char), 200); // the sphere takes the blow
});

test('Phantasmal Killer: frightened on a failed WIS save, 4d10 psychic (+1d10 a level) on each failed save at its turn end', () => {
  const { place, cast, conds, hp, q, fight, next } = setup();
  const k = place(5, 1);
  fight();
  cast('phantasmal killer', { targets: [k.token], slot: 5 });
  assert.ok(conds(k.char).includes('frightened'));
  next();
  next();
  q.push(1, 2, 2, 2, 2, 2); // fails: 5d10 = 10
  next();
  assert.equal(hp(k.char), 190);
});

test('Polymorph: WIS save or polymorphed (concentration, an hour)', () => {
  const { place, cast, conds, ch } = setup();
  const a = place(5, 1);
  cast('polymorph', { targets: [a.token] });
  assert.ok(conds(a.char).includes('polymorphed'));
  assert.equal(ch('zib').effects?.find(e => e.spell === 'polymorph')?.left, 600);
});

test('polymorph: the beast\'s stat block replaces the target\'s (CR up to its level or CR); its HP buffer drops at 0 and it reverts; an ally takes it willingly', () => {
  const { place, cast, ch, q, table, log } = setup({ spells: [...LIST, 'magic missile'] });
  const wis = () => (log().match(/WIS save/g) || []).length;
  const a = place(5, 1);
  cast('polymorph', { targets: [a.token], item: 'cat' });
  assert.equal(ch(a.char).form?.id, 'cat');
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(a.char).sheet.attacks[0].name, ch(a.char).sheet.abilities.int], [2, 'Claws', 3]);
  q.push(4); // three darts of 5: 2 drop the cat, 13 carry over
  cast('magic missile', { targets: [a.token] });
  assert.equal(ch(a.char).form, undefined);
  assert.equal(ch(a.char).sheet.hp.cur, 187);
  assert.ok(!ch(a.char).conditions.includes('polymorphed'));
  const n = wis();
  cast('polymorph', { targets: ['tw'], item: 'dire wolf' }); // willing: no save; CR 1 for a level 1 PC
  assert.equal(wis(), n);
  assert.equal(ch('wen').form?.id, 'dire-wolf');
  assert.equal(table.state.scenes.s1.tokens.tw.size, 2); // Large
  assert.equal(cast('polymorph', { targets: ['tw'], item: 'elephant' }).ok, true); // too big for Wen: the strongest allowed instead
  assert.equal(ch('wen').form?.id, 'dire-wolf');
  cast('wall of fire', { at: [20, 20] }); // concentration ends: back to Wen
  assert.deepEqual([ch('wen').form, table.state.scenes.s1.tokens.tw.size], [undefined, 1]);
});

test('Staggering Smite: a bonus action; the next melee weapon hit adds 4d6 psychic and the smite ends', () => {
  const { place, cast, hp, q, table, ch } = setup({ attacks: [{ name: 'Longsword', bonus: 20, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('staggering smite');
  assert.equal(ch('zib').resources?.slot4, 1);
  q.push(15); // hits; 1d8 = 4, 4d6 = 12, +3
  table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.equal(hp(k.char), 181);
  assert.equal(ch('zib').effects?.length, 0);
});


test('Stoneskin: a buff on the touched creature (concentration)', () => {
  const { cast, conds, ch } = setup();
  cast('stoneskin', { targets: ['tw'] });
  assert.ok(conds('wen').includes('stoneskin'));
  assert.ok(ch('zib').effects?.some(e => e.spell === 'stoneskin' && e.conc));
});

test('stoneskin: no resistance to nonmagical bludgeoning, piercing and slashing damage', () => {
  const { place, cast, hp, q, table } = setup();
  const k = place(1, 2);
  cast('stoneskin', { targets: ['tw'] });
  q.push(15, 4); // 6 piercing
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(hp('wen'), 17);
});

test('Wall of Fire: a 60 ft wall across the aim; DEX save, 5d8 fire, half on a save, +1d8 a slot level, within 120 ft', () => {
  const { place, cast, hp, q } = setup();
  const a = place(6, 1), b = place(6, 6), off = place(8, 1);
  q.push(...Array(5).fill(4), 1, 1); // 20: a and b fail
  cast('wall of fire', { at: [6, 1] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(off.char)], [180, 180, 200]);
  q.push(...Array(6).fill(4), 20, 20); // 5th: 6d8 = 24, both save: 12
  cast('wall of fire', { at: [6, 1], slot: 5 });
  assert.deepEqual([hp(a.char), hp(b.char)], [168, 168]);
  assert.equal(cast('wall of fire', { at: [39, 29] }).errorKey, 'err.tooFarFor');
});
test('Wall of Fire: a creature ending its turn within 10 ft of the wall takes 5d8 fire (no save)', () => {
  const { place, cast, hp, q, table, fight } = setup();
  const a = place(8, 1);
  cast('wall of fire', { at: [6, 1] });
  assert.equal(hp(a.char), 200); // not in the wall when it appeared
  fight();
  table.act(DM, { type: 'nextTurn' }); // Wen
  table.act(DM, { type: 'nextTurn' }); // the kobold
  q.push(...Array(5).fill(2));
  table.act(DM, { type: 'nextTurn' }); // its turn ends 10 ft from the wall
  assert.equal(hp(a.char), 190);
});
test('Wall of Thorns: moving into the wall hurts (7d8 slashing, DEX half)', () => {
  const { place, cast, hp, q, table, fight } = setup();
  const a = place(9, 1);
  cast('wall of thorns', { at: [6, 1] });
  fight();
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // the kobold
  q.push(...Array(7).fill(2), 1);
  table.act(DM, { type: 'move', token: a.token, x: 6, y: 1 });
  assert.equal(hp(a.char), 186);
});

/* ---------------------------------------------------------------- level 6 */

test('Blade Barrier: a 100 ft wall, nothing when it appears; entering or starting a turn in it: DEX save, 6d10 slashing, half on a save', () => {
  const { place, cast, hp, q, table, fight } = setup();
  const a = place(6, 1), b = place(9, 4);
  cast('blade barrier', { at: [6, 1] });
  assert.equal(hp(a.char), 200);
  fight();
  table.act(DM, { type: 'nextTurn' }); // Wen
  table.act(DM, { type: 'nextTurn' }); // a starts its turn in the wall: 30, fails
  assert.equal(hp(a.char), 170);
  table.act(DM, { type: 'nextTurn' }); // b
  q.push(...Array(6).fill(5), 20); // saves: 15
  table.act(DM, { type: 'move', token: b.token, x: 6, y: 4 });
  assert.equal(hp(b.char), 185);
  assert.equal(SPELLS['blade barrier'].up, undefined);
});

test('Chain Lightning: 10d8 lightning to four targets (DEX half), one more a slot level', () => {
  const { place, cast, hp, used } = setup();
  const ks = [5, 6, 7, 8, 9].map(x => place(x, 3));
  cast('chain lightning', { targets: ks.map(k => k.token) }); // 10d8 = 40 each
  assert.deepEqual(ks.map(k => hp(k.char)), [160, 160, 160, 160, 200]);
  cast('chain lightning', { targets: ks.map(k => k.token), slot: 7 });
  assert.deepEqual(ks.map(k => hp(k.char)), [120, 120, 120, 120, 160]);
  assert.deepEqual([used(6), used(7)], [1, 1]);
});

test('chain lightning: the extra bolts can hit creatures far from the first target (PHB: within 30 ft of it)', () => {
  const { place, cast, hp } = setup();
  const a = place(5, 3), far = place(20, 3); // 75 ft apart
  cast('chain lightning', { targets: [a.token, far.token] });
  assert.equal(hp(far.char), 200);
});

test('Circle of Death: a 60 ft sphere within 150 ft, CON save, 8d6 necrotic, half on a save, +2d6 a slot level', () => {
  const { place, cast, hp, q } = setup();
  const a = place(14, 14), b = place(24, 14), out = place(27, 14);
  q.push(...Array(8).fill(3), 20); // 24, a saves (12), b fails
  cast('circle of death', { at: [14, 14] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [188, 176, 200]);
  assert.equal(hp('zib'), 60);
  cast('circle of death', { at: [14, 14], slot: 7 }); // 10d6 = 30, both fail
  assert.deepEqual([hp(a.char), hp(b.char)], [158, 146]);
  assert.equal(cast('circle of death', { at: [39, 29] }).errorKey, 'err.tooFarFor');
});

test('Disintegrate: DEX save, 10d6+40 force, nothing on a save, +3d6 a slot level', () => {
  const { place, cast, hp, q } = setup();
  const a = place(5, 1), b = place(5, 3);
  q.push(...Array(10).fill(1)); // 50, fails
  cast('disintegrate', { targets: [a.token] });
  assert.equal(hp(a.char), 150);
  q.push(...Array(10).fill(6), 20);
  cast('disintegrate', { targets: [b.token] });
  assert.equal(hp(b.char), 200);
  q.push(...Array(13).fill(1)); // 7th: 13d6+40
  cast('disintegrate', { targets: [a.token], slot: 7 });
  assert.equal(hp(a.char), 97);
});

test('disintegrate: a creature brought to 0 HP is disintegrated (dead, a PC too), not just down', () => {
  const { cast, conds, q } = setup({}, s => (s.characters.wen.sheet.hp = { cur: 30, max: 100, temp: 0 }));
  q.push(...Array(10).fill(1)); // 50
  cast('disintegrate', { targets: ['tw'] });
  assert.ok(conds('wen').includes('dead'));
});

test('Eyebite: WIS save or asleep; the action repeat takes no slot; damage wakes it', () => {
  const { place, cast, conds, used, q } = setup();
  const a = place(5, 1), b = place(5, 3);
  cast('eyebite', { targets: [a.token] });
  cast('eyebite', { targets: [b.token] });
  assert.equal(used(6), 1);
  assert.ok(conds(a.char).includes('asleep') && conds(b.char).includes('asleep'));
  q.push(...Array(8).fill(1));
  cast('blight', { targets: [a.token] });
  assert.ok(!conds(a.char).includes('asleep'));
});

test('eyebite: Panicked makes the creature Dash away from the caster on its turns; Sickened saves again (WIS) at each of its turn ends', () => {
  const { place, cast, conds, fight, next, q, table } = setup();
  const a = place(6, 1), b = place(6, 3);
  fight(); // Zib, Wen, a, b
  cast('eyebite', { targets: [a.token], item: 'panicked' });
  cast('eyebite', { targets: [b.token], item: 'sickened' });
  assert.ok(conds(a.char).includes('frightened') && conds(b.char).includes('sickened'));
  next(); // Wen
  next(); // a: runs (a Dash: 60 ft)
  assert.ok(table.state.scenes.s1.tokens[a.token].x >= 16, `ran to ${table.state.scenes.s1.tokens[a.token].x}`);
  assert.equal(table.state.combat!.economy[a.char].action, false);
  next(); // b's turn
  q.push(20);
  next(); // b's turn ends: WIS 20 ends the sickness
  assert.ok(!conds(b.char).includes('sickened'));
  assert.ok(conds(a.char).includes('frightened'));
});

test('Flesh to Stone: CON save or restrained, saving again at each turn end', () => {
  const { place, cast, conds, fight, next, q } = setup();
  const a = place(5, 1);
  fight();
  cast('flesh to stone', { targets: [a.token] });
  assert.ok(conds(a.char).includes('restrained'));
  next();
  next();
  q.push(1); // fails once
  next();
  assert.ok(conds(a.char).includes('restrained'));
});

test('flesh to stone: one successful save ends it (PHB: three successes end it, three failures petrify)', () => {
  const { place, cast, conds, fight, next, q } = setup();
  const a = place(5, 1);
  fight();
  cast('flesh to stone', { targets: [a.token] });
  next();
  next();
  q.push(20);
  next();
  assert.ok(conds(a.char).includes('restrained'));
});

test('Harm: CON save, 14d6 necrotic, half on a save, never below 1 HP', () => {
  const { place, cast, hp, q } = setup();
  const a = place(5, 1), b = place(5, 3);
  cast('harm', { targets: [a.token] }); // 42
  assert.equal(hp(a.char), 158);
  q.push(...Array(14).fill(3), 20); // 21
  cast('harm', { targets: [b.token] });
  assert.equal(hp(b.char), 179);
  const c = place(5, 5);
  q.push(...Array(14).fill(6));
  cast('harm', { targets: [c.token] }, );
  assert.equal(hp(c.char), 116); // 84 of 200
});

test('harm: the target\'s hit point maximum does not drop by the damage (PHB: for 1 hour)', () => {
  const { place, cast, ch } = setup();
  const a = place(5, 1);
  cast('harm', { targets: [a.token] });
  assert.equal(ch(a.char).sheet.hp.max, 158);
});

test('Heal: 70 HP (+10 a slot level), ends blinded and deafened, 60 ft range', () => {
  const { place, cast, hp, conds } = setup({}, s => {
    s.characters.wen.sheet.hp = { cur: 1, max: 300, temp: 0 };
    s.characters.wen.conditions.push('blinded', 'deafened');
  });
  cast('heal', { targets: ['tw'] });
  assert.equal(hp('wen'), 71);
  assert.ok(!conds('wen').includes('blinded') && !conds('wen').includes('deafened'));
  cast('heal', { targets: ['tw'], slot: 7 });
  assert.equal(hp('wen'), 151);
  const f1 = place(20, 1), f2 = place(20, 3);
  assert.equal(cast('heal', { targets: [f1.token, f2.token] }).errorKey, 'err.tooFarTo');
});

test('Mass Suggestion: up to twelve creatures, WIS save or charmed, 24 hours, no concentration', () => {
  const { place, cast, conds, ch, q } = setup();
  const ks = [5, 6, 7].map(x => place(x, 3));
  q.push(10, 20, 10);
  cast('mass suggestion', { targets: ks.map(k => k.token) });
  assert.deepEqual(ks.map(k => conds(k.char).includes('charmed')), [true, false, true]);
  const e = ch('zib').effects?.find(x => x.spell === 'mass suggestion');
  assert.ok(e && !e.conc && e.left === 14400);
  assert.ok(!conds('zib').includes('concentrating'));
});

test("Otiluke's Freezing Sphere: a 60 ft sphere within 300 ft, CON save, 10d6 cold, half on a save, +1d6 a slot level", () => {
  const { place, cast, hp, q } = setup();
  const a = place(14, 14), b = place(24, 14), out = place(27, 14);
  q.push(...Array(10).fill(3), 1, 20); // 30: a fails, b saves (15)
  cast("otiluke's freezing sphere", { at: [14, 14] });
  assert.deepEqual([hp(a.char), hp(b.char), hp(out.char)], [170, 185, 200]);
  cast("otiluke's freezing sphere", { at: [14, 14], slot: 7 }); // 11d6 = 33
  assert.equal(hp(a.char), 137);
});

test("Otto's Irresistible Dance: no save on the cast; the dancer's action goes on a WIS save, none comes free at its turn end", () => {
  const { place, cast, conds, fight, next, q, table } = setup();
  const k = place(4, 1);
  fight();
  cast("otto's irresistible dance", { targets: [k.token] });
  assert.ok(conds(k.char).includes('dancing'));
  next();
  next(); // the kobold's turn
  q.push(20);
  next(); // its turn ends: no free save
  assert.ok(conds(k.char).includes('dancing'));
  next();
  next(); // its next turn: the action
  q.push(20);
  table.act(DM, { type: 'use', char: k.char, action: 'act:escape' });
  assert.ok(!conds(k.char).includes('dancing'));
});

test("otto's irresistible dance: an engine-played dancer spends its action on the save", () => {
  const { place, cast, conds, fight, next, q, table } = setup();
  const k = place(4, 1);
  fight();
  cast("otto's irresistible dance", { targets: [k.token] });
  next();
  next(); // the kobold's turn
  q.push(20);
  table.act(DM, { type: 'monsterTurn' });
  assert.ok(!conds(k.char).includes('dancing'));
});

test('Sunbeam: a 60 ft line, CON save, 6d8 radiant and blinded, half on a save; the repeat takes no slot', () => {
  const { place, cast, conds, hp, q, used } = setup();
  const a = place(4, 1), b = place(8, 1), off = place(8, 3);
  q.push(...Array(6).fill(8), 1, 20); // 48: a fails, b saves (24)
  cast('sunbeam', { dir: 'right' });
  assert.deepEqual([hp(a.char), hp(b.char), hp(off.char)], [152, 176, 200]);
  assert.ok(conds(a.char).includes('blinded') && !conds(b.char).includes('blinded'));
  cast('sunbeam', { dir: 'right' }); // 24 each, both fail
  assert.equal(used(6), 1);
  assert.deepEqual([hp(a.char), hp(b.char)], [128, 152]);
});

test('sunbeam: blinded lasts the whole minute; PHB: only until the caster\'s next turn', () => {
  const { place, cast, conds, fight, next } = setup();
  const a = place(4, 1);
  fight();
  cast('sunbeam', { dir: 'right' });
  next();
  next();
  next(); // Zib's next turn
  assert.ok(!conds(a.char).includes('blinded'));
});

test('True Seeing: an hour-long buff on the touched creature (no concentration)', () => {
  const { cast, conds, ch } = setup();
  cast('true seeing', { targets: ['tw'] });
  assert.ok(conds('wen').includes('true seeing'));
  const e = ch('zib').effects?.find(x => x.spell === 'true seeing');
  assert.ok(e && !e.conc && e.left === 600);
});

test('true seeing: sees into magical darkness and through illusions (Mirror Image, Blur)', () => {
  const { cast, place, table, ch, q, log } = setup({ spells: [...LIST, 'darkness', 'mirror image'] });
  const k = place(6, 4);
  cast('darkness', { at: [6, 4] });
  const s = () => table.state, t = () => s().scenes.s1.tokens;
  assert.equal(sees(s(), ch('wen'), t().tw, t()[k.token]), false);
  cast('true seeing', { targets: ['tw'] });
  assert.equal(sees(s(), ch('wen'), t().tw, t()[k.token]), true);
  table.act(DM, { type: 'setConditions', char: k.char, conditions: ['mirror image', 'blurred'] });
  table.act(DM, { type: 'move', token: 'tw', x: 5, y: 4 });
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.doesNotMatch(log(), /duplicate/);
});

test('Wall of Ice: DEX save, 10d6 cold, half on a save, +2d6 a slot level', () => {
  const { place, cast, hp, q } = setup();
  const a = place(6, 1);
  cast('wall of ice', { at: [6, 1] }); // 30
  assert.equal(hp(a.char), 170);
  q.push(...Array(12).fill(3), 20); // 7th: 36, saves: 18
  cast('wall of ice', { at: [6, 1], slot: 7 });
  assert.equal(hp(a.char), 152);
});

test('Wall of Thorns: DEX save, 7d8 piercing, half on a save, +1d8 a slot level', () => {
  const { place, cast, hp, q } = setup();
  const a = place(6, 1);
  cast('wall of thorns', { at: [6, 1] }); // 28
  assert.equal(hp(a.char), 172);
  q.push(...Array(8).fill(4), 20); // 7th: 32, saves: 16
  cast('wall of thorns', { at: [6, 1], slot: 7 });
  assert.equal(hp(a.char), 156);
});
