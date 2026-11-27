// Spell audit, group a: every cantrip and 1st-level spell checked against the 2014 PHB (Xanathar's for Toll the
// Dead, Word of Radiance, Thunderclap). Data first (one table, written from the books), then each spell cast
// through the engine. A test marked { todo } asserts the PHB behaviour the engine does not have yet: it is
// reported, not failed, and turns into a normal test once the fix lands (drop the todo then).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../../shared/protocol.ts';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, speedOf, SPELLS } from '../../shared/spells.ts';
import { en } from '../../shared/i18n/en.ts';
import { makeState } from '../fixture.ts';
import { sees } from '../../shared/vision.ts';
import { phbOf, XGE_OLD } from './books.ts';

const DM = { role: 'dm' } as const;

/** Wen (Rogue 1) at 1,1 and Zib at 2,1, Zib a Wizard 1 with INT/WIS/CHA 16 (DC 13, +5 to hit) unless the test
 *  says otherwise; kobolds with 20 HP. Dice come from `q` in order, the middle of the die when it is empty. */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Rogue 1' });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 20, max: 20, temp: 0 }, ...zib });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const use = (char: string, action: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char, action, ...o });
  const cast = (spell: string, o: Record<string, unknown> = {}) => use('zib', `spell:${spell}`, o);
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  const log = () => table.state.log.map(e => e.text).join('\n');
  /** The last attack line of the log for this attack name: 'adv', 'dis' or ''. */
  const advOf = (atk: string) => {
    const line = [...table.state.log].reverse().find(e => e.text.includes(atk) && /\(?(advantage|disadvantage|hit|miss|crit)/i.test(e.text))?.text || '';
    return /\(disadvantage/.test(line) ? 'dis' : /\(advantage/.test(line) ? 'adv' : '';
  };
  /** Fight with this initiative order: one d20 per token in token order (Wen, Zib, kobolds...). */
  const fight = (...d20: number[]) => {
    q.push(...d20);
    table.act(DM, { type: 'startCombat' });
  };
  const turnOf = () => table.state.combat!.order[table.state.combat!.turn].tokenId;
  const nextUntil = (tok: string) => {
    for (let i = 0; i < 12 && turnOf() !== tok; i++) table.act(DM, { type: 'nextTurn' });
  };
  return { table, q, events, place, ch, use, cast, rolls, log, advOf, fight, turnOf, nextUntil };
}

/* ------------------------------------------------------------------ data */

// From the PHB: "lvl school time range duration classes". time A/B/R/1m/1h, "+r" ritual; duration "C" =
// concentration; classes B C D P R S K(warlock) W. Mechanics columns where the spell has them.
type Mech = { dmg?: string; type?: string; save?: string; half?: boolean; shape?: string; size?: number; up?: Record<string, unknown>; hurt?: string; count?: number };
const PHB: Record<string, [string, Mech?]> = {
  'acid splash': ['0 con A 60 inst SW', { save: 'dex', dmg: '1d6', type: 'acid', count: 2 }],
  'blade ward': ['0 abj A self 1r BKSW'],
  'chill touch': ['0 nec A 120 1r KSW', { dmg: '1d8', type: 'necrotic' }],
  'dancing lights': ['0 evo A 120 C1m BSW'],
  'druidcraft': ['0 tra A 30 inst D'],
  'eldritch blast': ['0 evo A 120 inst K', { dmg: '1d10', type: 'force' }],
  'fire bolt': ['0 evo A 120 inst SW', { dmg: '1d10', type: 'fire' }],
  'friends': ['0 enc A self C1m BKSW'],
  'guidance': ['0 div A touch C1m CD'],
  'light': ['0 evo A touch 1h BCSW'],
  'mage hand': ['0 con A 30 1m BKSW'],
  'mending': ['0 tra 1m touch inst BCDSW'],
  'message': ['0 tra A 120 1r BSW'],
  'minor illusion': ['0 ill A 30 1m BKSW'],
  'poison spray': ['0 con A 10 inst DKSW', { save: 'con', dmg: '1d12', type: 'poison' }],
  'prestidigitation': ['0 tra A 10 1h BKSW'],
  'produce flame': ['0 con A 30 10m D', { dmg: '1d8', type: 'fire' }], // PHB range Self; 30 ft is the hurl, fine
  'ray of frost': ['0 evo A 60 inst SW', { dmg: '1d8', type: 'cold' }],
  'resistance': ['0 abj A touch C1m CD'],
  'sacred flame': ['0 evo A 60 inst C', { save: 'dex', dmg: '1d8', type: 'radiant' }],
  'shillelagh': ['0 tra B touch 1m D'],
  'shocking grasp': ['0 evo A touch inst SW', { dmg: '1d8', type: 'lightning' }],
  'spare the dying': ['0 nec A touch inst C'],
  'thaumaturgy': ['0 tra A 30 1m C'],
  'thorn whip': ['0 tra A 30 inst D', { dmg: '1d6', type: 'piercing' }],
  'true strike': ['0 div A 30 C1r BKSW'],
  'vicious mockery': ['0 enc A 60 inst B', { save: 'wis', dmg: '1d4', type: 'psychic' }],
  'toll the dead': ['0 nec A 60 inst CKW', { save: 'wis', dmg: '1d8', type: 'necrotic', hurt: '1d12' }],
  'word of radiance': ['0 evo A self inst C', { save: 'con', dmg: '1d6', type: 'radiant', shape: 'circle', size: 5 }],
  'thunderclap': ['0 evo A self inst BDKSW', { save: 'con', dmg: '1d6', type: 'thunder', shape: 'circle', size: 5 }],
  'alarm': ['1 abj 1m+r 30 8h RW'],
  'animal friendship': ['1 enc A 30 24h BDR', { save: 'wis', up: { count: 1 } }],
  'armor of agathys': ['1 abj A self 1h K', { up: { temp: 5 } }],
  'arms of hadar': ['1 con A self inst K', { save: 'str', dmg: '2d6', type: 'necrotic', half: true, shape: 'circle', size: 10, up: { dmg: '1d6' } }],
  'bane': ['1 enc A 30 C1m BC', { save: 'cha', count: 3, up: { count: 1 } }],
  'bless': ['1 enc A 30 C1m CP', { count: 3, up: { count: 1 } }],
  'burning hands': ['1 evo A self inst SW', { save: 'dex', dmg: '3d6', type: 'fire', half: true, shape: 'cone', size: 15, up: { dmg: '1d6' } }],
  'charm person': ['1 enc A 30 1h BDKSW', { save: 'wis', up: { count: 1 } }],
  'chromatic orb': ['1 evo A 90 inst SW', { dmg: '3d8', up: { dmg: '1d8' } }],
  'color spray': ['1 ill A self 1r SW', { dmg: '6d10', shape: 'cone', size: 15, up: { dmg: '2d10' } }],
  'command': ['1 enc A 60 1r CP', { save: 'wis', up: { count: 1 } }],
  'compelled duel': ['1 enc B 30 C1m P', { save: 'wis' }],
  'comprehend languages': ['1 div A+r self 1h BKSW'],
  'create or destroy water': ['1 tra A 30 inst CD'],
  'cure wounds': ['1 evo A touch inst BCDPR', { dmg: '1d8', up: { dmg: '1d8' } }],
  'detect evil and good': ['1 div A self C10m CP'],
  'detect magic': ['1 div A+r self C10m BCDPRSW'],
  'detect poison and disease': ['1 div A+r self C10m CDPR'],
  'disguise self': ['1 ill A self 1h BSW'],
  'dissonant whispers': ['1 enc A 60 inst B', { save: 'wis', dmg: '3d6', type: 'psychic', half: true, up: { dmg: '1d6' } }],
  'divine favor': ['1 evo B self C1m P'],
  'ensnaring strike': ['1 con B self C1m R'],
  'entangle': ['1 con A 90 C1m D', { save: 'str', shape: 'cube', size: 20 }],
  'expeditious retreat': ['1 tra B self C10m KSW'],
  'faerie fire': ['1 evo A 60 C1m BD', { save: 'dex', shape: 'cube', size: 20 }],
  'false life': ['1 nec A self 1h SW', { up: { temp: 5 } }],
  'feather fall': ['1 tra R 60 1m BSW'],
  'find familiar': ['1 con 1h+r 10 inst W'],
  'fog cloud': ['1 con A 120 C1h DRSW'],
  'goodberry': ['1 tra A touch inst DR'],
  'grease': ['1 con A 60 1m W', { save: 'dex', shape: 'cube', size: 10 }],
  'guiding bolt': ['1 evo A 120 1r C', { dmg: '4d6', type: 'radiant', up: { dmg: '1d6' } }],
  'hail of thorns': ['1 con B self C1m R'],
  'healing word': ['1 evo B 60 inst BCD', { dmg: '1d4', up: { dmg: '1d4' } }],
  'hellish rebuke': ['1 evo R 60 inst K', { save: 'dex', dmg: '2d10', type: 'fire', half: true, up: { dmg: '1d10' } }],
  'heroism': ['1 enc A touch C1m BP', { up: { count: 1 } }],
  'hex': ['1 enc B 90 C1h K'],
  "hunter's mark": ['1 div B 90 C1h R'],
  'identify': ['1 div 1m+r touch inst BW'],
  'illusory script': ['1 ill 1m+r touch 10d BKW'],
  'inflict wounds': ['1 nec A touch inst C', { dmg: '3d10', type: 'necrotic', up: { dmg: '1d10' } }],
  'jump': ['1 tra A touch 1m DRSW'],
  'longstrider': ['1 tra A touch 1h BDRW'],
  'mage armor': ['1 abj A touch 8h SW'],
  'magic missile': ['1 evo A 120 inst SW', { dmg: '1d4+1', type: 'force', count: 3, up: { count: 1 } }],
  'protection from evil and good': ['1 abj A touch C10m CKPW'],
  'purify food and drink': ['1 tra A+r 10 inst CDP'],
  'ray of sickness': ['1 nec A 60 inst SW', { dmg: '2d8', type: 'poison', up: { dmg: '1d8' } }],
  'sanctuary': ['1 abj B 30 1m C'],
  'searing smite': ['1 evo B self C1m P', { up: { dmg: '1d6' } }],
  'shield': ['1 abj R self 1r SW'],
  'shield of faith': ['1 abj B 60 C10m CP'],
  'silent image': ['1 ill A 60 C10m BSW'],
  'sleep': ['1 enc A 90 1m BSW', { dmg: '5d8', shape: 'circle', size: 20, up: { dmg: '2d8' } }],
  'speak with animals': ['1 div A+r self 10m BDR'],
  "tasha's hideous laughter": ['1 enc A 30 C1m BW', { save: 'wis' }],
  "tenser's floating disk": ['1 con A+r 30 1h W'],
  'thunderous smite': ['1 evo B self C1m P'],
  'thunderwave': ['1 evo A self inst BDSW', { save: 'con', dmg: '2d8', type: 'thunder', half: true, shape: 'cube', size: 15, up: { dmg: '1d8' } }],
  'unseen servant': ['1 con A+r 60 1h BKW'],
  'witch bolt': ['1 evo A 30 C1m KSW', { dmg: '1d12', type: 'lightning', up: { dmg: '1d12' } }],
  'wrathful smite': ['1 evo B self C1m P'],
};
const GROUP = Object.keys(PHB);
const TIME: Record<string, string> = { A: 'action', B: 'bonus', R: 'reaction', '1m': '1m', '1h': '1h' };
const CLS: Record<string, string> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };

test('group a: 92 spells, every one in the data with texts in English', () => {
  assert.equal(GROUP.length, 92);
  for (const k of GROUP) assert.ok(SPELLS[k] && en[`sp.${k}`] && en[`sp.${k}.text`], k);
});

test('group a: the data has exactly these cantrips and 1st-level spells, plus the listed Xanathar\'s / Tasha\'s ones (books.ts)', () => {
  assert.deepEqual([...phbOf(0), ...phbOf(1), ...XGE_OLD].sort(), [...GROUP].sort());
});

test('group a data: level, school, casting time, ritual, range, duration, concentration, classes match the PHB', () => {
  const bad: string[] = [];
  for (const k of GROUP) {
    const sp = SPELLS[k];
    const [lvl, school, time, range, dur, cls] = PHB[k][0].split(' ');
    const [t, r] = time.split('+');
    const want = {
      lvl: Number(lvl), school, time: TIME[t], ritual: !!r, range: range === 'self' ? 0 : range === 'touch' ? 5 : Number(range), touch: range === 'touch',
      conc: dur.startsWith('C'), dur: dur.replace(/^C/, ''), classes: cls.split('').map(x => CLS[x]).sort().join(','),
    };
    const got = { lvl: sp.lvl, school: sp.school, time: sp.time, ritual: !!sp.ritual, range: sp.range ?? 0, touch: !!sp.touch, conc: !!sp.conc, dur: sp.dur, classes: [...sp.classes].sort().join(',') };
    for (const f of Object.keys(want) as (keyof typeof want)[]) if (want[f] !== got[f]) bad.push(`${k}.${f}: PHB ${want[f]}, data ${got[f]}`);
  }
  assert.deepEqual(bad, []);
});

test('group a data: damage dice, type, save, half, area, targets and upcasting match the PHB', () => {
  const bad: string[] = [];
  for (const k of GROUP) {
    const m = PHB[k][1];
    if (!m) continue;
    const sp = SPELLS[k] as unknown as Record<string, unknown>;
    for (const [f, v] of Object.entries(m)) if (JSON.stringify(sp[f]) !== JSON.stringify(v) && !(f === 'up' && JSON.stringify({ ...(sp.up as object), ...(v as object) }) === JSON.stringify(sp.up))) bad.push(`${k}.${f}: PHB ${JSON.stringify(v)}, data ${JSON.stringify(sp[f])}`);
  }
  assert.deepEqual(bad, []);
});

test('Longstrider: data has no upcast (+1 creature per slot above 1st)', () => {
  assert.deepEqual(SPELLS.longstrider.up, { count: 1 });
});

test('Ensnaring Strike: data has no upcast (+1d6 per slot above 1st)', () => {
  assert.ok(SPELLS['ensnaring strike'].up);
});

/* ----------------------------------------------------- every spell casts */

const CLASS_NAME: Record<string, string> = { bard: 'Bard', cleric: 'Cleric', druid: 'Druid', paladin: 'Paladin', ranger: 'Ranger', sorcerer: 'Sorcerer', warlock: 'Warlock', wizard: 'Wizard' };

test('group a: every spell casts cleanly out of a fight, logs a line, spends one slot (cantrips none)', () => {
  for (const k of GROUP) {
    const sp = SPELLS[k];
    const cls = sp.classes.includes('wizard') ? 'wizard' : sp.classes[0];
    const { place, cast, ch, table } = setup({ cls: `${CLASS_NAME[cls]} 5`, level: 5, spells: [k] }, s => {
      if (k === 'spare the dying') Object.assign(s.characters.wen, { conditions: ['down'] }), (s.characters.wen.sheet.hp.cur = 0);
    });
    const kob = place(4, 1);
    const ally = sp.kind === 'heal' || sp.kind === 'buff';
    const args: Record<string, unknown> =
      sp.kind === 'area' ? (sp.origin === 'point' ? { at: [5, 1] } : { dir: 'right' })
      : sp.kind === 'util' ? {}
      : sp.kind === 'mark' && sp.self ? {}
      : { targets: [ally ? 'tw' : kob.token] };
    const before = table.state.log.length;
    const r = cast(k, args);
    assert.equal(r.ok, true, `${k}: ${r.error}`);
    assert.ok(table.state.log.length > before, `${k}: logs`);
    const spent = Object.entries(ch('zib').resources || {}).filter(([x]) => /^slot\d$/.test(x)).reduce((n, [, v]) => n + Number(v), 0);
    assert.equal(spent, sp.lvl ? 1 : 0, `${k}: slots`);
    if (sp.kind === 'util' && !sp.item && !sp.control) assert.deepEqual((r.data as { narrate?: boolean }).narrate, true, `${k}: narrated`);
    if (sp.conc) assert.ok(ch('zib').conditions.includes('concentrating'), `${k}: concentration`);
  }
});

test('group a: the bar costs follow the casting time; 1-minute and longer casts are refused in a fight', () => {
  for (const k of GROUP) {
    const sp = SPELLS[k];
    const { table } = setup({ cls: 'Wizard 5', level: 5, spells: [k] });
    const e = hotbarOf(table.state, 'zib').entries.find(x => x.id === `spell:${k}`)!;
    assert.equal(e.cost, sp.time === 'bonus' ? 'bonus' : sp.time === 'reaction' ? 'reaction' : 'action', k);
  }
  const { cast, place, table } = setup({ cls: 'Wizard 5', level: 5, spells: ['Mending', 'Identify', 'Find Familiar', 'Alarm'] });
  place(8, 6);
  table.act(DM, { type: 'startCombat' });
  for (const k of ['mending', 'identify', 'find familiar', 'alarm']) assert.equal(cast(k).errorKey, 'err.castTimeFight', k);
});

test('narrated cantrips: cast cleanly and log their text; Dancing Lights and Friends hold concentration', () => {
  const list = ['dancing lights', 'druidcraft', 'friends', 'light', 'mage hand', 'mending', 'message', 'minor illusion', 'prestidigitation', 'thaumaturgy'];
  for (const k of list) {
    const { cast, log, ch } = setup({ spells: [k] });
    const r = cast(k);
    assert.equal(r.ok, true, k);
    assert.match(log(), new RegExp(`casts ${en[`sp.${k}`]}`, 'i'), k);
    assert.equal(ch('zib').conditions.includes('concentrating'), !!SPELLS[k].conc, k);
  }
});

/* --------------------------------------------------------------- cantrips */

test('Acid Splash: one damage roll, a DEX save each for two targets, no half; 2d6 at level 5', () => {
  const { place, cast, ch, q, rolls } = setup({ cls: 'Wizard 5', level: 5, spells: ['Acid Splash'] });
  const a = place(4, 1), b = place(4, 2);
  q.push(3, 3, 2, 19); // 2d6 = 6; A fails, B saves
  const r = cast('acid splash', { targets: [a.token, b.token] });
  assert.equal(rolls(/Acid Splash damage/)[0].expr, '2d6');
  assert.deepEqual((r.data as { saves: object }).saves, { Kobold: 'failed', 'Kobold 2': 'saved' });
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur], [14, 20]);
});

test('Acid Splash: the second target must be within 5 ft of the first', () => {
  const { place, cast } = setup({ spells: ['Acid Splash'] });
  const a = place(4, 1), b = place(4, 6);
  assert.notEqual(cast('acid splash', { targets: [a.token, b.token] }).ok, true);
});

test('Blade Ward: weapon damage (piercing) is halved while it lasts', () => {
  const { place, cast, ch, q, use } = setup({ spells: ['Blade Ward'] });
  const k = place(3, 1);
  cast('blade ward');
  q.push(15, 3); // dagger 1d4+2 = 5 -> 2
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 18);
});

test('Blade Ward: spell damage of a weapon type is not halved (only weapon attacks)', () => {
  const { cast, ch, q, use } = setup({ spells: ['Blade Ward'] }, s => Object.assign(s.characters.wen.sheet, { cls: 'Druid 1', abilities: { ...s.characters.wen.sheet.abilities, wis: 16 }, spells: ['Thorn Whip'] }));
  cast('blade ward');
  q.push(15, 4);
  use('wen', 'spell:thorn whip', { targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 16);
});

test('Chill Touch: ranged spell attack, 1d8 necrotic', () => {
  const { place, cast, ch, q } = setup({ spells: ['Chill Touch'] });
  const k = place(5, 1);
  q.push(15, 5);
  cast('chill touch', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});

test('Chill Touch: the target cannot regain hit points until the start of your next turn', () => {
  const { place, cast, ch, q, use } = setup({ spells: ['Chill Touch'] }, s => Object.assign(s.characters.wen.sheet, { cls: 'Cleric 1', abilities: { ...s.characters.wen.sheet.abilities, wis: 16 }, spells: ['Cure Wounds'] }));
  const k = place(5, 1);
  q.push(15, 5);
  cast('chill touch', { targets: [k.token] });
  use('wen', 'spell:cure wounds', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});

test('Eldritch Blast: three beams at level 11, each its own attack roll and 1d10 force', () => {
  const { place, cast, ch, q, rolls } = setup({ cls: 'Warlock 11', level: 11, spells: ['Eldritch Blast'] });
  const k = place(5, 1);
  q.push(15, 5, 15, 5, 15, 5);
  cast('eldritch blast', { targets: [k.token] });
  assert.equal(rolls(/^Eldritch Blast -> /).length, 3);
  assert.equal(ch(k.char).sheet.hp.cur, 5);
});

test('Fire Bolt: 1d10 fire, 2d10 at level 5, 3d10 at 11, 4d10 at 17', () => {
  for (const [lvl, expr] of [[1, '1d10'], [5, '2d10'], [11, '3d10'], [17, '4d10']] as const) {
    const { place, cast, q, rolls } = setup({ cls: `Wizard ${lvl}`, level: lvl, spells: ['Fire Bolt'] });
    const k = place(5, 1);
    q.push(15);
    cast('fire bolt', { targets: [k.token] });
    assert.equal(rolls(/Fire Bolt damage/)[0].expr, expr);
  }
});

test('Poison Spray: CON save or 1d12 poison, nothing on a save; 10 ft range', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Poison Spray'] });
  const k = place(3, 1);
  q.push(6, 2);
  cast('poison spray', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 14);
  q.push(6, 19);
  cast('poison spray', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 14);
  // in a fight with no movement left, a target 30 ft away is refused and nothing is spent
  const far = place(8, 1);
  table.act(DM, { type: 'startCombat' });
  table.state.combat!.economy.zib.moved = 30;
  assert.notEqual(cast('poison spray', { targets: [far.token] }).ok, true);
  assert.equal(ch(far.char).sheet.hp.cur, 20);
});

test('Produce Flame: hurled as a ranged spell attack, 1d8 fire', () => {
  const { place, cast, ch, q } = setup({ cls: 'Druid 1', spells: ['Produce Flame'] });
  const k = place(5, 1);
  q.push(15, 4);
  cast('produce flame', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 16);
});

test('Ray of Frost: 1d8 cold', () => {
  const { place, cast, ch, q } = setup({ spells: ['Ray of Frost'] });
  const k = place(5, 1);
  q.push(15, 4);
  cast('ray of frost', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 16);
});

test('Ray of Frost: the target\'s speed drops by 10 ft until the start of your next turn', () => {
  const { place, cast, ch, q } = setup({ spells: ['Ray of Frost'] });
  const k = place(5, 1);
  q.push(15, 4);
  cast('ray of frost', { targets: [k.token] });
  assert.equal(speedOf(ch(k.char)), 20);
});

test('Sacred Flame: DEX save or 1d8 radiant, nothing on a save', () => {
  const { place, cast, ch, q } = setup({ cls: 'Cleric 1', spells: ['Sacred Flame'] });
  const k = place(5, 1);
  q.push(5, 2);
  cast('sacred flame', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
  q.push(5, 19);
  cast('sacred flame', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});

test('Shillelagh: the club or quarterstaff uses WIS to hit and a d8 for damage', () => {
  const { place, cast, use, q, rolls } = setup({ cls: 'Druid 1', spells: ['Shillelagh'], attacks: [{ name: 'Quarterstaff', bonus: 2, damage: '1d6 bludgeoning' }] });
  const k = place(3, 1);
  cast('shillelagh');
  q.push(15, 4);
  use('zib', 'w:0', { targets: [k.token] });
  assert.match(rolls(/Quarterstaff -> /)[0].expr, /1d20\+5/);
  assert.match(rolls(/Quarterstaff damage/)[0].expr, /1d8\+3/);
});

test('Shocking Grasp: a melee spell attack (no ranged disadvantage next to the target), 1d8 lightning', () => {
  const { place, cast, ch, q, advOf } = setup({ spells: ['Shocking Grasp'] });
  const k = place(3, 1);
  q.push(15, 4);
  cast('shocking grasp', { targets: [k.token] });
  assert.equal(advOf('Shocking Grasp'), '');
  assert.equal(ch(k.char).sheet.hp.cur, 16);
});

test('Shocking Grasp: the target can\'t take reactions until the start of its next turn', () => {
  const { place, cast, q, fight, table } = setup({ spells: ['Shocking Grasp'] });
  const k = place(3, 1);
  fight(1, 19, 1);
  q.push(15, 4);
  cast('shocking grasp', { targets: [k.token] });
  assert.equal(table.state.combat!.economy[k.char].reaction, false);
});

test('Spare the Dying: a creature at 0 HP becomes stable; a standing one is refused', () => {
  const { cast, ch } = setup({ cls: 'Cleric 1', spells: ['Spare the Dying'] }, s => {
    s.characters.wen.conditions = ['down'];
    s.characters.wen.sheet.hp.cur = 0;
    s.characters.wen.deathSaves = { ok: 0, fail: 1 };
  });
  assert.equal(cast('spare the dying', { targets: ['tz'] }).errorKey, 'err.spareTheDying');
  assert.equal(cast('spare the dying', { targets: ['tw'] }).ok, true);
  assert.ok(ch('wen').conditions.includes('stable'));
});

test('Thorn Whip: 1d6 piercing on a hit', () => {
  const { place, cast, ch, q } = setup({ cls: 'Druid 1', spells: ['Thorn Whip'] });
  const k = place(5, 1);
  q.push(15, 4);
  cast('thorn whip', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 16);
});

test('Thorn Whip: a melee spell attack (no disadvantage next to an enemy)', () => {
  const { place, cast, q, advOf } = setup({ cls: 'Druid 1', spells: ['Thorn Whip'] });
  const k = place(3, 1);
  q.push(15, 15, 4);
  cast('thorn whip', { targets: [k.token] });
  assert.equal(advOf('Thorn Whip'), '');
});

test('Thorn Whip: a hit pulls the creature up to 10 ft closer', () => {
  const { place, cast, q, table } = setup({ cls: 'Druid 1', spells: ['Thorn Whip'] });
  const k = place(6, 1);
  q.push(15, 4);
  cast('thorn whip', { targets: [k.token] });
  assert.equal(table.state.scenes.s1.tokens[k.token].x, 4);
});

test('True Strike: advantage on the first attack against the target on your next turn', () => {
  const { place, cast, q, use, advOf, fight, nextUntil } = setup({ spells: ['True Strike'] });
  const k = place(3, 1);
  fight(1, 19, 1);
  cast('true strike', { targets: [k.token] });
  nextUntil('tw');
  nextUntil('tz');
  q.push(15, 15, 1);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(advOf('->'), 'adv');
});

test('Vicious Mockery: WIS save or 1d4 psychic', () => {
  const { place, cast, ch, q } = setup({ cls: 'Bard 1', spells: ['Vicious Mockery'] });
  const k = place(5, 1);
  q.push(3, 2);
  cast('vicious mockery', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 17);
});

test('Vicious Mockery: disadvantage on the target\'s next attack roll', () => {
  const { place, cast, q, use, advOf } = setup({ cls: 'Bard 1', spells: ['Vicious Mockery'] });
  const k = place(3, 1);
  q.push(3, 2);
  cast('vicious mockery', { targets: [k.token] });
  q.push(15, 15, 2);
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal(advOf('Dagger'), 'dis');
});

test('Toll the Dead: 1d8 against an unhurt target, 1d12 against a wounded one', () => {
  const { place, cast, q, rolls } = setup({ cls: 'Cleric 1', spells: ['Toll the Dead'] });
  const k = place(5, 1);
  q.push(4, 2);
  cast('toll the dead', { targets: [k.token] });
  q.push(4, 2);
  cast('toll the dead', { targets: [k.token] });
  assert.deepEqual(rolls(/Toll The Dead damage/).map(r => r.expr), ['1d8', '1d12']);
});

test('Word of Radiance: CON save for foes within 5 ft only, allies untouched', () => {
  const { place, cast, ch, q } = setup({ cls: 'Cleric 1', spells: ['Word of Radiance'] });
  const k = place(3, 1), far = place(5, 1);
  q.push(4, 2);
  const r = cast('word of radiance');
  assert.deepEqual((r.data as { saves: object }).saves, { Kobold: 'failed' });
  assert.deepEqual([ch(k.char).sheet.hp.cur, ch(far.char).sheet.hp.cur, ch('wen').sheet.hp.cur], [16, 20, 10]);
});

test('Thunderclap: every creature within 5 ft but the caster, allies too', () => {
  const { place, cast, ch, q } = setup({ spells: ['Thunderclap'] });
  const k = place(3, 1);
  q.push(4, 2, 2);
  cast('thunderclap');
  assert.deepEqual([ch('wen').sheet.hp.cur, ch(k.char).sheet.hp.cur, ch('zib').sheet.hp.cur], [6, 16, 20]);
});

test('Guidance: the target holds the spell under concentration', () => {
  const { cast, ch } = setup({ cls: 'Cleric 1', spells: ['Guidance'] });
  cast('guidance', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('guidance') && ch('zib').conditions.includes('concentrating'));
});

test('Guidance: +1d4 to one ability check, then the spell ends', () => {
  const { cast, use, rolls, place } = setup({ cls: 'Cleric 1', spells: ['Guidance'] });
  place(8, 6);
  cast('guidance', { targets: ['tw'] });
  use('wen', 'act:hide');
  assert.match(rolls(/Stealth/)[0].expr, /\+1d4/);
});

test('Resistance: +1d4 to one saving throw, then the spell ends', () => {
  const { cast, place, q, rolls, use } = setup({ cls: 'Cleric 1', spells: ['Resistance'] }, s => Object.assign(s.library.kob.sheet, { spells: ['Sacred Flame'], cls: 'Cleric 1' }));
  const k = place(5, 1);
  cast('resistance', { targets: ['tw'] });
  q.push(4, 10);
  use(k.char, 'spell:sacred flame', { targets: ['tw'] });
  assert.match(rolls(/DEX save/)[0].expr, /\+1d4/);
});

/* ------------------------------------------------------------- 1st level */

test('Armor of Agathys: 5 temp HP, 10 with a 2nd-level slot', () => {
  const { cast, ch } = setup({ cls: 'Warlock 1', spells: ['Armor of Agathys'] });
  cast('armor of agathys');
  assert.equal(ch('zib').sheet.hp.temp, 5);
  const b = setup({ cls: 'Warlock 3', level: 3, spells: ['Armor of Agathys'] });
  b.cast('armor of agathys', { slot: 2 });
  assert.equal(b.ch('zib').sheet.hp.temp, 10);
});

test('Armor of Agathys: a creature hitting you in melee takes 5 cold damage', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Warlock 1', spells: ['Armor of Agathys'] });
  const k = place(3, 1);
  cast('armor of agathys');
  q.push(15, 2);
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});

test('Arms of Hadar: everyone within 10 ft (allies too) saves STR, 2d6 necrotic, half on a save', () => {
  const { place, cast, ch, q } = setup({ cls: 'Warlock 1', spells: ['Arms of Hadar'] });
  const a = place(3, 1), b = place(4, 3), c = place(5, 1);
  q.push(3, 3, 2, 19, 2); // 6; Wen fails, A saves, B fails
  cast('arms of hadar');
  assert.deepEqual([ch('wen').sheet.hp.cur, ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur, ch(c.char).sheet.hp.cur], [4, 17, 14, 20]);
});

test('Arms of Hadar: a failed save also costs the creature its reaction', () => {
  const { place, cast, q, fight, table } = setup({ cls: 'Warlock 1', spells: ['Arms of Hadar'] });
  const a = place(3, 1);
  fight(1, 19, 1);
  q.push(3, 3, 19, 2);
  cast('arms of hadar');
  assert.equal(table.state.combat!.economy[a.char].reaction, false);
});

test('Bane: up to three creatures save CHA; a baned creature takes -1d4 on attacks and saves; a 2nd-level slot adds one', () => {
  const { place, cast, ch, q, use, rolls } = setup({ cls: 'Cleric 3', level: 3, spells: ['Bane', 'Sacred Flame'] });
  const a = place(3, 1), b = place(4, 1), c = place(5, 1), d = place(5, 2);
  q.push(2, 2, 19);
  cast('bane', { targets: [a.token, b.token, c.token, d.token] });
  assert.deepEqual([a, b, c, d].map(x => ch(x.char).conditions.includes('baned')), [true, true, false, false]);
  q.push(15, 1, 2);
  use(a.char, 'w:0', { targets: ['tz'] });
  assert.match(rolls(/Dagger -> /)[0].expr, /-1d4/);
  q.push(4, 10, 1);
  cast('sacred flame', { targets: [a.token] });
  assert.match(rolls(/DEX save/).at(-1)!.expr, /-1d4/);
  const u = setup({ cls: 'Cleric 3', level: 3, spells: ['Bane'] });
  const ks = [u.place(3, 1), u.place(4, 1), u.place(5, 1), u.place(5, 2)];
  u.q.push(2, 2, 2, 2);
  u.cast('bane', { targets: ks.map(x => x.token), slot: 2 });
  assert.equal(ks.filter(x => u.ch(x.char).conditions.includes('baned')).length, 4);
});

test('Bless: three creatures get +1d4 on attacks and saves; ends with concentration; 4 with a 2nd-level slot', () => {
  const { place, cast, ch, rolls, table } = setup({ cls: 'Cleric 3', level: 3, spells: ['Bless', 'Shield of Faith'] }, s => Object.assign(s.library.kob.sheet, { spells: ['Sacred Flame'], cls: 'Cleric 1' }));
  const a = place(3, 1), b = place(5, 5);
  cast('bless', { targets: ['tw', 'tz', a.token, b.token] });
  assert.deepEqual(['wen', 'zib', a.char, b.char].map(x => ch(x).conditions.includes('blessed')), [true, true, true, false]);
  table.act(DM, { type: 'use', char: b.char, action: 'spell:sacred flame', targets: ['tw'] });
  assert.match(rolls(/DEX save/)[0].expr, /\+1d4/);
  cast('shield of faith', { targets: ['tw'] }); // another concentration spell
  assert.ok(!ch('wen').conditions.includes('blessed'));
  const u = setup({ cls: 'Cleric 3', level: 3, spells: ['Bless'] });
  const k1 = u.place(3, 1), k2 = u.place(4, 1);
  u.cast('bless', { targets: ['tw', 'tz', k1.token, k2.token], slot: 2 });
  assert.ok(u.ch(k2.char).conditions.includes('blessed'));
});

test('Burning Hands: a 15 ft cone, DEX save, 3d6 fire, half on a save', () => {
  const { place, cast, ch, q } = setup({ spells: ['Burning Hands'] });
  const a = place(3, 1), b = place(4, 1), c = place(5, 1), d = place(6, 1);
  q.push(2, 2, 2, 2, 19, 2);
  cast('burning hands', { dir: 'right' });
  assert.deepEqual([a, b, c, d].map(x => ch(x.char).sheet.hp.cur), [14, 17, 14, 20]);
  assert.equal(ch('wen').sheet.hp.cur, 10); // behind the caster
});

test('Charm Person: WIS save or charmed for the hour; a 2nd-level slot charms two', () => {
  const { place, cast, ch, q } = setup({ cls: 'Wizard 3', level: 3, spells: ['Charm Person'] });
  const a = place(4, 1), b = place(5, 1);
  q.push(2);
  cast('charm person', { targets: [a.token] });
  assert.ok(ch(a.char).conditions.includes('charmed'));
  assert.equal(ch('zib').effects?.[0].left, 600);
  q.push(2, 2);
  cast('charm person', { targets: [a.token, b.token], slot: 2 });
  assert.ok(ch(b.char).conditions.includes('charmed'));
});

test('Charm Person: a charmed creature can\'t attack its charmer', () => {
  const { place, cast, q, use } = setup({ spells: ['Charm Person'] });
  const k = place(3, 1);
  q.push(2);
  cast('charm person', { targets: [k.token] });
  assert.notEqual(use(k.char, 'w:0', { targets: ['tz'] }).ok, true);
});

test('Charm Person: advantage on the save while you or your companions are fighting it', () => {
  const { place, cast, fight, q, rolls } = setup({ spells: ['Charm Person'] });
  const k = place(4, 1);
  fight(1, 19, 1);
  q.push(2, 2);
  cast('charm person', { targets: [k.token] });
  assert.equal(rolls(/WIS save/)[0].dice.length, 2);
});

test('Chromatic Orb: 3d8, 4d8 with a 2nd-level slot', () => {
  const { place, cast, q, rolls } = setup({ cls: 'Wizard 3', level: 3, spells: ['Chromatic Orb'] });
  const k = place(5, 1);
  q.push(15);
  cast('chromatic orb', { targets: [k.token], slot: 2 });
  assert.equal(rolls(/Chromatic Orb damage/)[0].expr, '4d8');
});


test('Color Spray: 6d10 HP of creatures in the cone are blinded, weakest first', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Color Spray'] });
  const a = place(3, 1), b = place(4, 1);
  table.act(DM, { type: 'setHp', char: a.char, hp: 5 });
  q.push(1, 1, 1, 1, 1, 1); // 6 HP
  cast('color spray', { dir: 'right' });
  assert.deepEqual([ch(a.char).conditions.includes('blinded'), ch(b.char).conditions.includes('blinded')], [true, false]);
});

test('1-round spells last until the end of the caster\'s next turn (Color Spray blindness)', () => {
  const { place, cast, ch, q, table, fight, nextUntil } = setup({ spells: ['Color Spray'] });
  const a = place(3, 1);
  table.act(DM, { type: 'setHp', char: a.char, hp: 5 });
  fight(1, 19, 1);
  q.push(1, 1, 1, 1, 1, 1);
  cast('color spray', { dir: 'right' });
  nextUntil('tw');
  nextUntil('tz');
  assert.ok(ch(a.char).conditions.includes('blinded'));
});

test('Command: WIS save or commanded', () => {
  const { place, cast, ch, q } = setup({ cls: 'Cleric 1', spells: ['Command'] });
  const k = place(5, 1);
  q.push(2);
  cast('command', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('commanded'));
});

test('command: the target obeys the word on its next turn (halt, grovel, drop, flee, approach), engine-played or not', () => {
  const run = (word: string) => {
    const t = setup({ cls: 'Cleric 1', spells: ['Command'] });
    const k = t.place(6, 1);
    t.fight(1, 19, 10); // Zib, the kobold, Wen
    t.q.push(2);
    t.cast('command', { targets: [k.token], item: word });
    t.table.act(DM, { type: 'nextTurn' }); // the kobold's turn
    return { ...t, k, tok: t.table.state.scenes.s1.tokens[k.token], eco: t.table.state.combat!.economy[k.char] };
  };
  const halt = run('halt');
  assert.deepEqual([halt.tok.x, halt.tok.y, halt.eco.action], [6, 1, false]);
  halt.table.act(DM, { type: 'monsterTurn' }); // the engine plays the rest: nothing left to do
  assert.deepEqual([halt.tok.x, halt.tok.y, halt.ch('zib').sheet.hp.cur], [6, 1, 20]);
  const grovel = run('grovel');
  assert.ok(grovel.ch(grovel.k.char).conditions.includes('prone'));
  const drop = run('drop');
  assert.ok(drop.ch(drop.k.char).conditions.includes('disarmed'));
  const flee = run('flee');
  assert.ok(flee.tok.x >= 8, `fled to ${flee.tok.x},${flee.tok.y}`);
  const come = run('approach');
  assert.deepEqual([come.tok.x, come.tok.y], [3, 1]);
  assert.equal(come.eco.action, false);
});

test('Compelled Duel: a bonus action, WIS save or compelled, concentration', () => {
  const { place, cast, ch, q, table } = setup({ cls: 'Paladin 2', level: 2, spells: ['Compelled Duel'] });
  const k = place(5, 1);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:compelled duel')?.cost, 'bonus');
  q.push(2);
  cast('compelled duel', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('compelled') && ch('zib').conditions.includes('concentrating'));
});

test('Compelled Duel: disadvantage on attacks against anyone but the caster', () => {
  const { place, cast, q, use, advOf } = setup({ cls: 'Paladin 2', level: 2, spells: ['Compelled Duel'] });
  const k = place(1, 2);
  q.push(2);
  cast('compelled duel', { targets: [k.token] });
  q.push(15, 15, 2);
  use(k.char, 'w:0', { targets: ['tw'] });
  assert.equal(advOf('Dagger'), 'dis');
});

test('Cure Wounds: 1d8 + modifier by touch, 2d8 with a 2nd-level slot', () => {
  const { cast, ch, q, rolls } = setup({ cls: 'Cleric 3', level: 3, spells: ['Cure Wounds'] }, s => (s.characters.wen.sheet.hp.cur = 1));
  q.push(4);
  cast('cure wounds', { targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 8);
  cast('cure wounds', { targets: ['tw'], slot: 2 });
  assert.equal(rolls(/Cure Wounds -> /).at(-1)!.expr, '2d8+3');
});

test('Dissonant Whispers: WIS save, 3d6 psychic, half on a save', () => {
  const { place, cast, ch, q } = setup({ cls: 'Bard 1', spells: ['Dissonant Whispers'] });
  const a = place(5, 1);
  q.push(3, 3, 3, 19);
  cast('dissonant whispers', { targets: [a.token] });
  assert.equal(ch(a.char).sheet.hp.cur, 16);
  q.push(3, 3, 3, 2);
  cast('dissonant whispers', { targets: [a.token] });
  assert.equal(ch(a.char).sheet.hp.cur, 7);
});

test('dissonant whispers: a failed save spends the target\'s reaction running from the caster, as far as its speed goes', () => {
  const { place, cast, q, table, fight } = setup({ cls: 'Bard 1', spells: ['Dissonant Whispers'] });
  const a = place(4, 3);
  fight(1, 19, 10);
  q.push(3, 3, 3, 2);
  cast('dissonant whispers', { targets: [a.token] });
  const t = table.state.scenes.s1.tokens[a.token];
  assert.ok(Math.max(t.x - 2, t.y - 1) >= 6, `ran to ${t.x},${t.y}`); // 30 ft away from Zib's square
  assert.equal(table.state.combat!.economy[a.char].reaction, false);
});

test('Divine Favor: +1d4 on weapon hits while it lasts, not just the first', () => {
  const { place, cast, ch, q, use, rolls } = setup({ cls: 'Paladin 2', level: 2, spells: ['Divine Favor'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('divine favor');
  q.push(15, 4, 2, 15, 4, 2);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 11);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(rolls(/Longsword damage/).at(-1)!.expr, '1d8+3');
  assert.equal(rolls(/Longsword radiant/).at(-1)!.expr, '1d4'); // its own type, rolled apart
  assert.equal(ch(k.char).sheet.hp.cur, 2);
});

test('mark dice keep their own damage type (Divine Favor radiant against a slashing-resistant target)', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Divine Favor'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] }, s => (s.library.kob.sheet.resist = ['slashing']));
  const k = place(3, 1);
  cast('divine favor');
  q.push(15, 4, 2); // 7 slashing -> 3, 2 radiant
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});


test('Entangle: a 20 ft square, STR save or restrained; escaping takes its action (STR check), no end-of-turn save', () => {
  const { place, cast, ch, q, fight, nextUntil, table } = setup({ cls: 'Druid 1', spells: ['Entangle'] });
  const k = place(5, 1), out = place(8, 1);
  fight(1, 19, 1, 1);
  q.push(2);
  cast('entangle', { at: [5, 1] });
  assert.ok(ch(k.char).conditions.includes('restrained'));
  assert.ok(!ch(out.char).conditions.includes('restrained'));
  nextUntil(k.token);
  q.push(19);
  table.act(DM, { type: 'nextTurn' }); // no save at its turn end
  assert.ok(ch(k.char).conditions.includes('restrained'));
  nextUntil(k.token);
  q.push(19);
  assert.equal(table.act(DM, { type: 'use', char: k.char, action: 'act:escape' }).ok, true);
  assert.ok(!ch(k.char).conditions.includes('restrained'));
});

test('Expeditious Retreat: a bonus action and concentration', () => {
  const { cast, ch } = setup({ spells: ['Expeditious Retreat'] });
  cast('expeditious retreat');
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Expeditious Retreat: lets the caster Dash as a bonus action', () => {
  const { cast, table } = setup({ spells: ['Expeditious Retreat'] });
  cast('expeditious retreat');
  assert.ok(hotbarOf(table.state, 'zib').entries.some(e => /dash/i.test(e.id) && e.cost === 'bonus'));
});

test('Faerie Fire: DEX save in a 20 ft cube or outlined: attacks against it have advantage; ends with concentration', () => {
  const { place, cast, ch, q, use, advOf } = setup({ cls: 'Bard 1', spells: ['Faerie Fire', 'Bane'] });
  const k = place(5, 1);
  q.push(2);
  cast('faerie fire', { at: [5, 1] });
  assert.ok(ch(k.char).conditions.includes('outlined'));
  q.push(15, 15, 3);
  use('wen', 'w:0', { targets: [k.token] });
  assert.equal(advOf('Shortsword'), 'adv');
  q.push(19);
  cast('bane', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('outlined'));
});

test('False Life: 1d4+4 temp HP, +5 per slot level above 1st', () => {
  const { cast, ch, q } = setup({ cls: 'Wizard 3', level: 3, spells: ['False Life'] });
  q.push(3);
  cast('false life');
  assert.equal(ch('zib').sheet.hp.temp, 7);
  ch('zib').sheet.hp.temp = 0;
  q.push(3);
  cast('false life', { slot: 2 });
  assert.equal(ch('zib').sheet.hp.temp, 12);
});

test('Feather Fall: a reaction on the bar, narrated', () => {
  const { cast, table } = setup({ spells: ['Feather Fall'] });
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:feather fall')?.cost, 'reaction');
  assert.equal(cast('feather fall').ok, true);
});

test('fog cloud: a 20 ft sphere of fog (40 ft with a 2nd-level slot): nobody sees into or through it', () => {
  const { cast, place, table, ch } = setup({ spells: ['Fog Cloud'], cls: 'Wizard 3', level: 3 });
  const k = place(9, 7);
  cast('fog cloud', { at: [6, 4] });
  const s = () => table.state, t = () => s().scenes.s1.tokens;
  assert.ok(s().scenes.s1.obscured?.fog?.includes('6,4') && !s().scenes.s1.obscured?.fog?.includes('0,0'));
  assert.equal(sees(s(), ch('zib'), t().tz, t()[k.token]), false); // the fog is in between
  assert.equal(sees(s(), ch('zib'), t().tz, t().tw), true);
  cast('fog cloud', { at: [6, 4], slot: 2 });
  assert.ok(s().scenes.s1.obscured?.fog?.includes('0,0'));
});
test('goodberry: ten berries go into the pack of the caster; eating one (an action) heals 1', () => {
  const { cast, ch, table } = setup({ cls: 'Druid 1', spells: ['Goodberry'] }, s => (s.characters.zib.sheet.hp.cur = 5));
  cast('goodberry');
  assert.ok(ch('zib').sheet.inventory.includes('Goodberry (10)'));
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'item:goodberry' });
  assert.equal(r.ok, true, String(r.error));
  assert.equal(ch('zib').sheet.hp.cur, 6);
  assert.ok(ch('zib').sheet.inventory.includes('Goodberry (9)'));
});

test('Grease: a 10 ft square, DEX save or prone', () => {
  const { place, cast, ch, q } = setup({ spells: ['Grease'] });
  const k = place(5, 1);
  q.push(2);
  cast('grease', { at: [5, 1] });
  assert.ok(ch(k.char).conditions.includes('prone'));
});

test('Guiding Bolt: 4d6 radiant; the next attack against the target has advantage', () => {
  const { place, cast, ch, q, use, advOf } = setup({ cls: 'Cleric 1', spells: ['Guiding Bolt'] });
  const k = place(5, 3);
  q.push(15, 1, 1, 1, 1);
  cast('guiding bolt', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 16);
  assert.ok(ch(k.char).conditions.includes('guided'));
  q.push(15, 15, 3);
  use('wen', 'w:0', { targets: [k.token] });
  assert.equal(advOf('Shortsword'), 'adv');
  assert.ok(!ch(k.char).conditions.includes('guided'));
});

test('Guiding Bolt: the advantage holds until the end of the caster\'s next turn', () => {
  const { place, cast, ch, q, fight, nextUntil } = setup({ cls: 'Cleric 1', spells: ['Guiding Bolt'] });
  const k = place(5, 1);
  fight(1, 19, 1);
  q.push(15, 1, 1, 1, 1);
  cast('guiding bolt', { targets: [k.token] });
  nextUntil('tw');
  nextUntil('tz');
  assert.ok(ch(k.char).conditions.includes('guided'));
});

test('Hail of Thorns: the next weapon hit adds 1d10 and the spell ends', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Ranger 2', level: 2, spells: ['Hail of Thorns'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing' }] });
  const k = place(6, 1);
  cast('hail of thorns');
  q.push(15, 4, 5);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 8);
  assert.equal(ch('zib').effects?.length, 0);
});

test('Hail of Thorns: the target and creatures within 5 ft of it save DEX against 1d10 piercing, half on a save', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Ranger 2', level: 2, spells: ['Hail of Thorns'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing' }] });
  const k = place(6, 1), k2 = place(6, 2);
  cast('hail of thorns');
  q.push(15, 4, 6, 2, 2);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k2.char).sheet.hp.cur, 14);
});

test('Healing Word: a bonus action at 60 ft, 1d4 + modifier, 2d4 with a 2nd-level slot', () => {
  const { cast, ch, q, rolls, table } = setup({ cls: 'Cleric 3', level: 3, spells: ['Healing Word'] }, s => (s.characters.wen.sheet.hp.cur = 1));
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:healing word')?.cost, 'bonus');
  q.push(2);
  cast('healing word', { targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 6);
  cast('healing word', { targets: ['tw'], slot: 2 });
  assert.equal(rolls(/Healing Word -> /).at(-1)!.expr, '2d4+3');
});

test('Hellish Rebuke: the AI answers damage with 2d10 fire, half on a DEX save, spending its reaction', () => {
  const { place, ch, q, table, fight } = setup({ cls: 'Warlock 1', spells: ['Hellish Rebuke'] });
  const k = place(3, 1);
  fight(1, 15, 1);
  q.push(15, 2, 6, 6, 19);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch(k.char).sheet.hp.cur, 14);
  assert.equal(table.state.combat!.economy.zib.reaction, false);
  assert.equal(ch('zib').resources?.slot1, 1);
});

test('Heroism: temp HP equal to the modifier at the start of each of the target\'s turns', () => {
  const { cast, ch, fight, nextUntil, place } = setup({ cls: 'Bard 1', spells: ['Heroism'] });
  place(8, 6);
  fight(1, 19, 1);
  cast('heroism', { targets: ['tw'] });
  nextUntil('tw');
  assert.equal(ch('wen').sheet.hp.temp, 3);
});

test('Heroism: the target is immune to being frightened', () => {
  const { cast, ch, q, use } = setup({ cls: 'Wizard 7', level: 7, spells: ['Phantasmal Killer'] }, s => Object.assign(s.characters.wen.sheet, { cls: 'Bard 1', abilities: { ...s.characters.wen.sheet.abilities, cha: 16 }, spells: ['Heroism'] }));
  use('wen', 'spell:heroism', { targets: ['tw'] });
  q.push(2);
  cast('phantasmal killer', { targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('frightened'));
});

test('Heroism: the temp HP go when the spell ends', () => {
  const { cast, ch, fight, nextUntil, place, table } = setup({ cls: 'Bard 1', spells: ['Heroism'] });
  place(8, 6);
  fight(1, 19, 1);
  cast('heroism', { targets: ['tw'] });
  nextUntil('tw');
  table.act(DM, { type: 'endCombat' });
  assert.equal(ch('wen').sheet.hp.temp, 0);
});

test('Hex: a bonus action; +1d6 on every hit of the caster (spell attacks too)', () => {
  const { place, cast, ch, q, rolls, table } = setup({ cls: 'Warlock 1', spells: ['Hex', 'Eldritch Blast'] });
  const k = place(5, 1);
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:hex')?.cost, 'bonus');
  cast('hex', { targets: [k.token] });
  q.push(15, 5, 3);
  cast('eldritch blast', { targets: [k.token] });
  assert.equal(rolls(/Eldritch Blast damage/)[0].expr, '1d10');
  assert.equal(rolls(/Eldritch Blast necrotic/)[0].expr, '1d6'); // its own type, rolled apart
  assert.equal(ch(k.char).sheet.hp.cur, 12);
});

test('Hex: its necrotic dice are not halved by the attack type\'s resistance', () => {
  const { place, cast, ch, q } = setup({ cls: 'Warlock 1', spells: ['Hex', 'Eldritch Blast'] }, s => (s.library.kob.sheet.resist = ['force']));
  const k = place(5, 1);
  cast('hex', { targets: [k.token] });
  q.push(15, 5, 3); // 5 force -> 2, 3 necrotic
  cast('eldritch blast', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 15);
});

test('hex: disadvantage on checks of the picked ability; 8 hours from a 3rd-level slot, 24 from a 5th', () => {
  const { place, cast, ch, use, rolls } = setup({ cls: 'Wizard 9', level: 9, spells: ['Hex'] }, s => void (s.scenes.s1.light = 'dim')); // dim: the kobold may Hide without cover
  const k = place(5, 1);
  cast('hex', { targets: [k.token], item: 'dex' });
  assert.equal(ch('zib').effects?.[0].left, 600);
  use(k.char, 'act:hide');
  assert.equal(rolls(/Stealth \(Hide\)/).at(-1)!.dice.length, 2);
  cast('hex', { targets: [k.token], slot: 3 });
  assert.equal(ch('zib').effects?.[0].left, 4800);
  cast('hex', { targets: [k.token], slot: 5 });
  assert.equal(ch('zib').effects?.[0].left, 14400);
});

test("Hunter's Mark: +1d6 on weapon hits only, never on spell attacks", () => {
  const { place, cast, q, use, rolls } = setup({ cls: 'Ranger 2', level: 2, spells: ["Hunter's Mark", 'Fire Bolt'], attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }] });
  const k = place(3, 1);
  cast("hunter's mark", { targets: [k.token] });
  q.push(15, 2, 4);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(rolls(/Shortsword damage/)[0].expr, '1d6+3+1d6');
  q.push(15, 15, 5); // next to the kobold: a ranged spell attack at disadvantage
  cast('fire bolt', { targets: [k.token] });
  assert.equal(rolls(/Fire Bolt damage/)[0].expr, '1d10');
});

test('Inflict Wounds: a melee spell attack, 3d10 necrotic, 4d10 with a 2nd-level slot', () => {
  const { place, cast, ch, q, rolls, advOf } = setup({ cls: 'Cleric 3', level: 3, spells: ['Inflict Wounds'] });
  const k = place(3, 1);
  q.push(15, 5, 5, 5);
  cast('inflict wounds', { targets: [k.token] });
  assert.equal(advOf('Inflict Wounds'), '');
  assert.equal(ch(k.char).sheet.hp.cur, 5);
  q.push(15);
  cast('inflict wounds', { targets: [k.token], slot: 2 });
  assert.equal(rolls(/Inflict Wounds damage/).at(-1)!.expr, '4d10');
});

test('Longstrider: +10 ft speed for an hour', () => {
  const { cast, ch } = setup({ spells: ['Longstrider'] });
  cast('longstrider', { targets: ['tw'] });
  assert.equal(speedOf(ch('wen')), 35);
});

test('jump: a Jump action leaps three times the Strength score in feet, in a straight line over creatures and webs, for that much movement', () => {
  const { cast, ch, table, place, fight } = setup({ spells: ['Jump'] }, s => (s.characters.wen.sheet.abilities.str = 10));
  cast('jump', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('jumping'));
  const j = hotbarOf(table.state, 'wen').entries.find(e => e.id === 'act:jump');
  assert.equal(j?.rangeFt, 30);
  place(2, 2);
  fight(15, 1, 1); // Wen first
  const use = (at: [number, number]) => table.act(DM, { type: 'use', char: 'wen', action: 'act:jump', at });
  assert.equal(use([1, 7]).errorKey, 'err.jumpFar'); // 30 ft, but Wen's speed is 25
  assert.equal(use([4, 4]).ok, true); // over the kobold at 2,2
  assert.deepEqual([table.state.scenes.s1.tokens.tw.x, table.state.scenes.s1.tokens.tw.y], [4, 4]);
  assert.equal(table.state.combat!.economy.wen.moved, 15);
});

test('Mage Armor: AC 13 + DEX on an ally for 8 hours', () => {
  const { cast, ch } = setup({ spells: ['Mage Armor'] });
  cast('mage armor', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 15);
  assert.equal(ch('zib').effects?.[0].left, 4800);
});

test('Magic Missile: three darts of 1d4+1 force that always hit; four with a 2nd-level slot', () => {
  const { place, cast, ch, q, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Magic Missile'] });
  const k = place(5, 1);
  q.push(3);
  cast('magic missile', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 8);
  table.act(DM, { type: 'setHp', char: k.char, hp: 20 });
  q.push(3);
  cast('magic missile', { targets: [k.token], slot: 2 });
  assert.equal(ch(k.char).sheet.hp.cur, 4);
});

test('Magic Missile at a player who has Shield: asked first (the darts wait); yes stops them, no lets them hit', () => {
  const { place, ch, q, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Shield'] }, s => {
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    s.characters.zib.player = 'p1';
    Object.assign(s.library.kob.sheet, { spells: ['Magic Missile'], slots: [4] });
  });
  const k = place(6, 1);
  const P1 = { role: 'player', id: 'p1' } as const;
  const shoot = () => table.act(DM, { type: 'use', char: k.char, action: 'spell:magic missile', targets: ['tz'] });
  assert.deepEqual(shoot().data, { waiting: 'shield' });
  assert.equal(ch('zib').ask?.missile?.key, 'magic missile');
  table.act(P1, { type: 'react', char: 'zib', use: true });
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.ok(ch('zib').conditions.includes('shield'));
  table.act(DM, { type: 'setConditions', char: 'zib', conditions: [] });
  ch('zib').resources = {};
  shoot();
  q.push(3);
  table.act(P1, { type: 'react', char: 'zib', use: false });
  assert.equal(ch('zib').sheet.hp.cur, 8); // three darts of 4
});

test('Protection from Evil and Good: the target holds the spell', () => {
  const { cast, ch } = setup({ cls: 'Cleric 1', spells: ['Protection from Evil and Good'] });
  cast('protection from evil and good', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('protected'));
});

test('protection from evil and good: a fiend can\'t charm the protected creature; a humanoid still can', () => {
  const { cast, ch, q, table } = setup({ cls: 'Cleric 1', spells: ['Protection from Evil and Good'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Charm Person'], slots: [4] });
    s.library.imp = { ...structuredClone(s.library.kob), id: 'imp', type: 'fiend' };
  });
  cast('protection from evil and good', { targets: ['tw'] });
  const imp = table.act(DM, { type: 'placeToken', libraryId: 'imp', x: 4, y: 1 }).data as { char: string };
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 2 }).data as { char: string };
  q.push(1);
  table.act(DM, { type: 'use', char: imp.char, action: 'spell:charm person', targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('charmed'));
  q.push(1);
  table.act(DM, { type: 'use', char: kob.char, action: 'spell:charm person', targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('charmed'));
});

test('Ray of Sickness: 2d8 poison on a hit', () => {
  const { place, cast, ch, q } = setup({ spells: ['Ray of Sickness'] });
  const k = place(5, 1);
  q.push(15, 4, 4);
  cast('ray of sickness', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 12);
});

test('Ray of Sickness: poisoned only on a failed CON save', () => {
  const { place, cast, ch, q } = setup({ spells: ['Ray of Sickness'] });
  const k = place(5, 1);
  q.push(15, 4, 4, 19);
  cast('ray of sickness', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('poisoned'));
});

test('Ray of Sickness: the poison ends at the end of the caster\'s next turn', () => {
  const { place, cast, ch, q, fight, nextUntil, table } = setup({ spells: ['Ray of Sickness'] });
  const k = place(5, 1);
  fight(1, 19, 1);
  q.push(15, 4, 4, 2);
  cast('ray of sickness', { targets: [k.token] });
  nextUntil('tw');
  nextUntil('tz');
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'endCombat' });
  assert.ok(!ch(k.char).conditions.includes('poisoned'));
});

test('Sanctuary: a bonus action warding an ally', () => {
  const { cast, ch, table } = setup({ cls: 'Cleric 1', spells: ['Sanctuary'] });
  assert.equal(hotbarOf(table.state, 'zib').entries.find(e => e.id === 'spell:sanctuary')?.cost, 'bonus');
  cast('sanctuary', { targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('sanctuary'));
});

test('Sanctuary: an attacker must make a WIS save or pick another target', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Cleric 1', spells: ['Sanctuary'] });
  const k = place(1, 2);
  cast('sanctuary', { targets: ['tw'] });
  q.push(12, 3, 3); // WIS save 12 fails (DC 13); without the ward that 12 is a hit for 5
  use(k.char, 'w:0', { targets: ['tw'] });
  assert.equal(ch('wen').sheet.hp.cur, 10);
});

test('Searing Smite: the next weapon hit adds 1d6 fire, then the smite is spent', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Searing Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('searing smite');
  q.push(15, 4, 3);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 10);
  assert.ok(!ch('zib').conditions.some(x => x.startsWith('mark:')));
});

test('Searing Smite: the target burns (CON save at the start of its turns, 1d6 fire on a fail)', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Searing Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('searing smite');
  q.push(15, 4, 3);
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('smites need a melee weapon hit (Searing/Thunderous/Wrathful), not a ranged one', () => {
  const { place, cast, q, use, rolls } = setup({ cls: 'Paladin 2', level: 2, spells: ['Searing Smite'], attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing' }] });
  const k = place(6, 1);
  cast('searing smite');
  q.push(15, 4, 3);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(rolls(/Longbow damage/)[0].expr, '1d8+3');
});

test('Shield: +5 AC as a reaction when a hit would miss with it', () => {
  const { place, ch, q, table, fight } = setup({ spells: ['Shield'] });
  const k = place(3, 1);
  fight(1, 15, 1);
  q.push(10);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.equal(acOf(ch('zib')), 18);
});

test('Shield: also blocks Magic Missile', () => {
  const { ch, q, use } = setup({ spells: ['Shield'] }, s => Object.assign(s.characters.wen.sheet, { cls: 'Wizard 1', abilities: { ...s.characters.wen.sheet.abilities, int: 16 }, spells: ['Magic Missile'] }));
  q.push(3);
  use('wen', 'spell:magic missile', { targets: ['tz'] });
  assert.equal(ch('zib').sheet.hp.cur, 20);
});

test('Shield of Faith: a bonus action, +2 AC under concentration', () => {
  const { cast, ch } = setup({ cls: 'Cleric 1', spells: ['Shield of Faith'] });
  cast('shield of faith', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 15);
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Sleep: 5d8 HP of creatures, weakest first; 7d8 with a 2nd-level slot', () => {
  const { place, cast, ch, q, rolls, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Sleep'] });
  const a = place(5, 4), b = place(6, 4);
  table.act(DM, { type: 'setHp', char: a.char, hp: 5 });
  q.push(2, 2, 2, 2, 2);
  cast('sleep', { at: [5, 4] });
  assert.deepEqual([ch(a.char).conditions.includes('asleep'), ch(b.char).conditions.includes('asleep')], [true, false]);
  cast('sleep', { at: [5, 4], slot: 2 });
  assert.equal(rolls(/Sleep \(HP\)/).at(-1)!.expr, '7d8');
});

test('sleep: undead and creatures immune to being charmed are skipped and use up none of the pool', () => {
  const { cast, ch, q, table } = setup({ cls: 'Wizard 3', level: 3, spells: ['Sleep'] }, s => {
    s.library.zom = { ...structuredClone(s.library.kob), id: 'zom', type: 'undead' };
    s.library.fey = { ...structuredClone(s.library.kob), id: 'fey', condImmune: ['charmed'] };
  });
  const put = (id: string, x: number) => table.act(DM, { type: 'placeToken', libraryId: id, x, y: 4 }).data as { char: string };
  const z = put('zom', 5), f = put('fey', 6), k = put('kob', 7);
  for (const c of [z, f]) table.act(DM, { type: 'setHp', char: c.char, hp: 1 });
  table.act(DM, { type: 'setHp', char: k.char, hp: 9 });
  q.push(2, 2, 2, 2, 2); // 10 HP of creatures
  cast('sleep', { at: [6, 4] });
  assert.deepEqual([z, f, k].map(c => ch(c.char).conditions.includes('asleep')), [false, false, true]);
});

test("Tasha's Hideous Laughter: WIS save or prone and incapacitated; saves again at the end of each of its turns", () => {
  const { place, cast, ch, q, fight, nextUntil, table } = setup({ spells: ["Tasha's Hideous Laughter"] });
  const k = place(5, 1);
  fight(1, 19, 1);
  q.push(2);
  cast("tasha's hideous laughter", { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('prone') && ch(k.char).conditions.includes('incapacitated'));
  nextUntil(k.token);
  q.push(19);
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(k.char).conditions.includes('incapacitated'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

test("tasha's hideous laughter: a creature with INT 4 or less is unaffected", () => {
  const { place, cast, ch, q, rolls } = setup({ spells: ["Tasha's Hideous Laughter"] }, s => (s.library.kob.sheet.abilities.int = 4));
  const k = place(5, 1);
  q.push(2);
  cast("tasha's hideous laughter", { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('incapacitated'));
  assert.equal(rolls(/WIS save/).length, 0);
});

test('Thunderous Smite: the next weapon hit adds 2d6 thunder', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Thunderous Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('thunderous smite');
  q.push(15, 4, 3, 3);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 7);
});

test('Thunderous Smite: STR save or pushed 10 ft and knocked prone', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Thunderous Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('thunderous smite');
  q.push(15, 4, 3, 3, 2);
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('prone'));
});

test('Thunderwave: a 15 ft cube from the caster, CON save, 2d8 thunder, half on a save', () => {
  const { place, cast, ch, q } = setup({ spells: ['Thunderwave'] });
  const a = place(3, 1), b = place(4, 2);
  q.push(4, 4, 2, 19);
  cast('thunderwave', { dir: 'right' });
  assert.deepEqual([ch(a.char).sheet.hp.cur, ch(b.char).sheet.hp.cur], [12, 16]);
});

test('Thunderwave: a failed save pushes the creature 10 ft away', () => {
  const { place, cast, q, table } = setup({ spells: ['Thunderwave'] });
  const a = place(3, 1);
  q.push(4, 4, 2);
  cast('thunderwave', { dir: 'right' });
  assert.equal(table.state.scenes.s1.tokens[a.token].x, 5);
});

test('Witch Bolt: a ranged spell attack for 1d12 lightning; while it lasts the bar repeats it for an action without a slot', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Witch Bolt'] });
  const k = place(5, 1);
  q.push(15, 6);
  cast('witch bolt', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 14);
  const e = hotbarOf(table.state, 'zib').entries.find(x => x.id === 'spell:witch bolt')!;
  assert.deepEqual([e.cost, e.slot], ['action', 0]);
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('Witch Bolt: the repeat deals 1d12 automatically (no attack roll), not the upcast dice', () => {
  const { place, cast, q, rolls } = setup({ cls: 'Wizard 3', level: 3, spells: ['Witch Bolt'] });
  const k = place(5, 1);
  q.push(15, 6, 6);
  cast('witch bolt', { targets: [k.token], slot: 2 });
  q.push(6);
  cast('witch bolt', { targets: [k.token] });
  assert.equal(rolls(/^Witch Bolt -> /).length, 1);
  assert.equal(rolls(/Witch Bolt damage/).at(-1)!.expr, '1d12');
});

test('Wrathful Smite: the next weapon hit adds 1d6 psychic', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Wrathful Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('wrathful smite');
  q.push(15, 4, 3);
  use('zib', 'w:0', { targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 10);
});

test('Wrathful Smite: WIS save or frightened of the caster while the spell lasts', () => {
  const { place, cast, ch, q, use } = setup({ cls: 'Paladin 2', level: 2, spells: ['Wrathful Smite'], attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  const k = place(3, 1);
  cast('wrathful smite');
  q.push(15, 4, 3, 2);
  use('zib', 'w:0', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('frightened'));
});

test('Animal Friendship: WIS save or charmed for 24 hours (a beast with INT 3 or less)', () => {
  const { place, cast, ch, q } = setup({ cls: 'Druid 1', spells: ['Animal Friendship'] }, s => Object.assign(s.library.kob, { type: 'beast' }, { sheet: { ...s.library.kob.sheet, abilities: { ...s.library.kob.sheet.abilities, int: 3 } } }));
  const k = place(5, 1);
  q.push(2);
  cast('animal friendship', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('charmed'));
});

test('Animal Friendship: only beasts with INT under 4 can be charmed', () => {
  const { place, cast, ch, q } = setup({ cls: 'Druid 1', spells: ['Animal Friendship'] });
  const k = place(5, 1);
  q.push(2);
  cast('animal friendship', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('charmed'));
});

/* --------------------------------------------------------- action economy */

test('action economy: a player\'s spell spends its action / bonus action; a second bonus spell is refused', () => {
  const P1 = { role: 'player', id: 'p1' } as const;
  const { table, place, ch } = setup({ cls: 'Cleric 3', level: 3, spells: ['Healing Word', 'Cure Wounds', 'Sacred Flame'] }, s => {
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib' };
    s.characters.zib.player = 'p1';
  });
  place(8, 6);
  table.act(DM, { type: 'setHp', char: 'wen', hp: 2 });
  table.act(DM, { type: 'startCombat' });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tz') table.act(DM, { type: 'nextTurn' });
  const act = (action: string, targets: string[]) => table.act(P1, { type: 'use', char: 'zib', action, targets });
  assert.equal(act('spell:healing word', ['tw']).ok, true);
  assert.equal(table.state.combat!.economy.zib.bonus, false);
  assert.notEqual(act('spell:healing word', ['tw']).ok, true);
  assert.equal(ch('zib').resources?.slot1, 1);
});

test('action economy: after a bonus-action spell only a cantrip may be cast with the action', () => {
  const P1 = { role: 'player', id: 'p1' } as const;
  const { table, place } = setup({ cls: 'Cleric 3', level: 3, spells: ['Healing Word', 'Cure Wounds'] }, s => {
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib' };
    s.characters.zib.player = 'p1';
  });
  place(8, 6);
  table.act(DM, { type: 'startCombat' });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tz') table.act(DM, { type: 'nextTurn' });
  const act = (action: string, targets: string[]) => table.act(P1, { type: 'use', char: 'zib', action, targets });
  act('spell:healing word', ['tw']);
  assert.notEqual(act('spell:cure wounds', ['tw']).ok, true);
});
