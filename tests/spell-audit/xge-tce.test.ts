// Spell audit, the Xanathar's / Tasha's spells (shared/spells/xge-tce.ts) against their book rows in books.ts: the
// data, the texts, the artificer list resolving, and every one cast once through the engine. Their mechanics are
// tested in tests/spells-xge.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { classSpells, SPELLS } from '../../shared/spells.ts';
import { ARTIFICER_SPELLS } from '../../shared/spells/artificer.ts';
import { XGE_TCE as DATA } from '../../shared/spells/xge-tce.ts';
import { artificer } from '../../shared/classes/artificer.ts';
import { en } from '../../shared/i18n/en.ts';
import { de } from '../../shared/i18n/de.ts';
import { makeState } from '../fixture.ts';
import { XGE_TCE } from './books.ts';

const DM = { role: 'dm' } as const;
const LIST = Object.keys(XGE_TCE);
const TIME: Record<string, string> = { A: 'action', B: 'bonus', R: 'reaction', '1m': '1m' };
const CLS: Record<string, string> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };

test('xge-tce: the 22 spells the artificer list named are in the data (and only they, in their own file)', () => {
  assert.equal(LIST.length, 22);
  assert.deepEqual(Object.keys(DATA).sort(), [...LIST].sort());
  for (const k of LIST) assert.ok(SPELLS[k], k);
});

test('xge-tce data: level, school, cast time, ritual, range, components, duration, concentration, classes match the books', () => {
  const bad: string[] = [];
  for (const k of LIST) {
    const sp = SPELLS[k];
    const [lvl, school, time, range, comp, dur, cls] = XGE_TCE[k][0].split(' ');
    const [t, r] = time.split('+');
    const want = {
      lvl: Number(lvl), school, time: TIME[t], ritual: !!r, range: range === 'self' ? 0 : range === 'touch' ? 5 : Number(range), touch: range === 'touch',
      comp: comp.split('').join(','), conc: dur.startsWith('C'), dur: dur.replace(/^C/, ''), classes: cls.split('').map(x => CLS[x]).sort().join(','),
    };
    const got = { lvl: sp.lvl, school: sp.school, time: sp.time, ritual: !!sp.ritual, range: sp.range ?? 0, touch: !!sp.touch, comp: sp.comp, conc: !!sp.conc, dur: sp.dur, classes: [...sp.classes].sort().join(',') };
    for (const f of Object.keys(want) as (keyof typeof want)[]) if (want[f] !== got[f]) bad.push(`${k}.${f}: book ${want[f]}, data ${got[f]}`);
  }
  assert.deepEqual(bad, []);
});

test('xge-tce data: damage, save, area, targets and upcasting match the books', () => {
  const bad: string[] = [];
  for (const k of LIST) {
    const sp = SPELLS[k] as unknown as Record<string, unknown>;
    for (const [f, v] of Object.entries(XGE_TCE[k][1] || {})) if (JSON.stringify(sp[f]) !== JSON.stringify(v)) bad.push(`${k}.${f}: book ${JSON.stringify(v)}, data ${JSON.stringify(sp[f])}`);
  }
  assert.deepEqual(bad, []);
});

test('xge-tce: names and descriptions in English and German, and the conditions they bring', () => {
  for (const k of LIST) {
    assert.ok(en[`sp.${k}`] && en[`sp.${k}.text`] && de[`sp.${k}`] && de[`sp.${k}.text`], `${k}: texts`);
    for (const c of SPELLS[k].cond?.split(',') || []) assert.ok(en[`cond.${c}`] && de[`cond.${c}`], `${k}: condition ${c}`);
    for (const p of SPELLS[k].picks || []) assert.ok(en[`pick.${p}`] && de[`pick.${p}`], `${k}: pick ${p}`);
  }
  for (const c of ['booming', 'buffeted', 'absorbing']) assert.ok(en[`cond.${c}`] && de[`cond.${c}`], c);
});

test('the artificer list resolves: every spell on it (and the Battle Smith\'s) is in the data', () => {
  assert.deepEqual(ARTIFICER_SPELLS.filter(k => !SPELLS[k]), []);
  assert.equal(classSpells('artificer').length, ARTIFICER_SPELLS.length);
  for (const s of artificer.subclasses) for (const list of Object.values(s.spells || {})) for (const k of list) assert.ok(SPELLS[k], `${s.id}: ${k}`);
  assert.ok(classSpells('wizard').includes('booming blade') && classSpells('druid').includes('create bonfire') && !classSpells('cleric').includes('frostbite'));
});

/** Zib a Wizard 9 (INT 16, DC 14, every slot) with a dagger at 2,1; Wen at 1,1; kobolds with 30 HP. */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.zib.sheet, {
    cls: 'Wizard 9', level: 9, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 },
    attacks: [{ name: 'Dagger', bonus: 5, damage: '1d4+2 piercing' }], ...zib,
  });
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  return { table, place };
}

test('xge-tce: every spell casts cleanly out of a fight, logs a line, spends one slot (cantrips none); the bar costs follow the casting time', () => {
  for (const k of LIST) {
    const sp = SPELLS[k];
    const { table, place } = setup({ spells: [k] });
    const kob = place(3, 1);
    place(3, 2); // a second creature next to the first (Green-Flame Blade)
    const e = hotbarOf(table.state, 'zib').entries.find(x => x.id === `spell:${k}`)!;
    assert.equal(e.cost, sp.time === 'bonus' ? 'bonus' : sp.time === 'reaction' ? 'reaction' : 'action', `${k}: bar cost`);
    const second = Object.values(table.state.scenes.s1.tokens).find(t => t.x === 3 && t.y === 2)!.id;
    const args: Record<string, unknown> =
      sp.control === 'summon' ? { at: [2, 2] }
      : sp.kind === 'area' ? (sp.origin === 'point' ? { at: sp.touch ? [2, 2] : [5, 1] } : { dir: 'right' })
      : sp.kind === 'util' || (sp.kind === 'mark' && sp.self) ? {}
      : sp.kind === 'buff' ? (sp.range ? { targets: ['tw'] } : {})
      : sp.blade ? { targets: [kob.token, second] }
      : { targets: [kob.token] };
    if (sp.picks) args.item = sp.picks[0];
    const before = table.state.log.length;
    const r = table.act(DM, { type: 'use', char: 'zib', action: `spell:${k}`, ...args });
    assert.equal(r.ok, true, `${k}: ${r.error}`);
    assert.ok(table.state.log.length > before, `${k}: logs`);
    const spent = Object.entries(table.state.characters.zib.resources || {}).filter(([x]) => /^slot\d$/.test(x)).reduce((n, [, v]) => n + Number(v), 0);
    assert.equal(spent, sp.lvl ? 1 : 0, `${k}: slots`);
    if (sp.kind === 'util' && !sp.control) assert.equal((r.data as { narrate?: boolean }).narrate, true, `${k}: narrated`);
    if (sp.conc) assert.ok(table.state.characters.zib.conditions.includes('concentrating'), `${k}: concentration`);
  }
});
