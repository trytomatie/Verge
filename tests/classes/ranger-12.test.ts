// Ranger, PHB levels 4-12: Extra Attack, the second Favored Enemy and Natural Explorer terrains, Land's Stride,
// Hide in Plain Sight, Hunter (Defensive Tactics, Multiattack: Volley / Whirlwind Attack), Beast Master
// (Exceptional Training, Bestial Fury), and a level 1 -> 12 level-up through the normal path for each archetype.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable, type Ctx } from '../../server/table.ts';
import { attack, attacked, cast, casting, roll, rolled } from '../../server/rules/classes/ranger.ts';
import type { AttackedInfo, AttackInfo, CastingInfo, RolledInfo, RollInfo } from '../../server/rules/classes.ts';
import { levelOffer, spellCounts, type CreateInput } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Attack, Character } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Ev = { type: string; label?: string; expr?: string };
const rolls = (events: Ev[], re: RegExp) => events.filter(e => e.type === 'roll' && re.test(e.label || ''));
const BOW: Attack = { name: 'Longbow', bonus: 7, damage: '1d8+3 piercing', range: '150/600 ft' };
const SWORD: Attack = { name: 'Shortsword', bonus: 7, damage: '1d6+3 piercing' };
const err = (r: unknown) => (r as { error?: string }).error;
const ok = (r: unknown) => assert.equal(err(r), undefined, String(err(r)));

/** A level-1 Hill Dwarf Ranger (Soldier), standard array. */
const ranger = (): CreateInput => ({
  name: 'Vela', race: 'dwarf', subrace: 'hill-dwarf', raceChoices: { 'dwarf-tool': ['smiths-tools'] },
  cls: 'ranger', choices: { 'favored-enemy': 'undead', 'natural-explorer': 'forest' }, skills: ['perception', 'stealth', 'survival'], equipment: [0, 0, 0, 0],
  background: 'soldier', bgTools: ['dice-set'], bgLanguages: [],
  method: 'array', base: { str: 12, dex: 15, con: 13, int: 8, wis: 14, cha: 10 },
});

/** Creates the ranger and levels it 1 -> 12 with `levelUp` as the player (first options unless `want` says). */
function levelTo12(sub: string, want: Record<string, string> = {}) {
  const table = createTable(makeState(), { rng: () => 4 });
  const made = table.act(DM, { type: 'createCharacter', input: ranger() });
  ok(made);
  const id = (made.data as { char: string }).char;
  table.act(DM, { type: 'assign', player: 'p1', char: id });
  ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }));
  const c = () => table.state.characters[id];
  for (let l = 2; l <= 12; l++) {
    const sh = c().sheet;
    const picks: Record<string, string | string[]> = {};
    // twice: a pick may unlock a feature (Volley after the Multiattack pick)
    for (let i = 0; i < 2; i++)
      for (const f of levelOffer(sh, sub, picks)!.features) {
        if (!f.choices || picks[f.id]) continue;
        const free = f.choices.options.filter(o => !Object.values(sh.choices || {}).flat().includes(o));
        picks[f.id] = want[f.id] ?? (f.choices.count === 1 ? free[0] : free.slice(0, f.choices.count));
      }
    const o = levelOffer(sh, sub, picks)!;
    const have = sh.spells.map(s => s.toLowerCase());
    const spells = o.plan ? o.plan.spellList.filter(k => !have.includes(k)).slice(0, spellCounts(o.plan, o.before, o.features).known) : [];
    const asi = o.asi ? (sh.abilities.dex <= 18 ? { dex: 2 } : { wis: 2 }) : undefined;
    const r = table.act(P1, { type: 'levelUp', char: id, input: { hp: 'avg', subclass: l === 3 ? sub : undefined, choices: picks, spells, asi } });
    assert.equal(err(r), undefined, `${sub} level ${l}: ${err(r)}`);
    assert.equal(c().sheet.level, l);
  }
  return { table, c: c() };
}

test('ranger 4-12: level 1 -> 12 through levelUp for each archetype, features, slots, spells and bar', () => {
  for (const [sub, want] of [['hunter', { 'hunter-multiattack': 'volley' }], ['hunter', { 'hunter-multiattack': 'whirlwind-attack', 'defensive-tactics': 'steel-will' }], ['beast-master', {}]] as const) {
    const { table, c } = levelTo12(sub, want);
    const st = statsOf(c);
    assert.equal(st.level, 12);
    assert.deepEqual(st.slotsMax, [4, 3, 3]);
    assert.equal(c.sheet.spells.length, 7); // the known table at 11
    assert.equal(c.sheet.cls, `Ranger 12 (${sub === 'hunter' ? 'Hunter' : 'Beast Master'})`);
    for (const line of ['Extra Attack', "Land's Stride", 'Hide in Plain Sight']) assert.ok(c.sheet.features.includes(line), `${line} in ${c.sheet.features.join(', ')}`);
    assert.ok(c.sheet.features.some(f => f.startsWith('Favored Enemy (2nd): ')));
    assert.ok(c.sheet.features.some(f => f.startsWith('Natural Explorer (3rd terrain): ')));
    assert.notEqual(c.sheet.choices!['natural-explorer-2'], 'forest'); // a terrain not picked before
    const bar = hotbarOf(table.state, c.id).entries.map(e => e.id);
    assert.ok(bar.includes('feat:hide-in-plain-sight'));
    if (sub === 'hunter') {
      assert.ok(c.sheet.features.some(f => f.startsWith('Defensive Tactics: ')));
      assert.equal(bar.includes('feat:volley'), want['hunter-multiattack'] === 'volley');
      assert.equal(bar.includes('feat:whirlwind-attack'), want['hunter-multiattack'] === 'whirlwind-attack');
    } else {
      for (const id of ['training-dash', 'training-disengage', 'training-dodge', 'training-help']) assert.ok(bar.includes(`feat:${id}`), id);
      assert.ok(c.sheet.features.includes('Bestial Fury'));
    }
  }
});

test('ranger 4-12: Extra Attack at 5, two weapon attacks for one action', () => {
  const { use, q, foe } = fight('ranger', 5, { attacks: [SWORD] });
  q.push(15, 3, 15, 3);
  ok(use('w:0', [foe.token]));
  ok(use('w:0', [foe.token]));
  assert.ok(err(use('w:0', [foe.token]))); // the action is spent
  const four = fight('ranger', 4, { attacks: [SWORD] });
  four.q.push(15, 3);
  ok(four.use('w:0', [four.foe.token]));
  assert.ok(err(four.use('w:0', [four.foe.token])));
});

const rollCtx = (c: Character, state: unknown, o: Partial<RollInfo>) => {
  let n = 0;
  const x = { ctx: { state } as Ctx, c, kind: 'check', key: 'stealth', ability: 'dex', adv: (d: number) => void (n += d), bonus: '', ...o } as RollInfo;
  roll(x);
  return { adv: n, bonus: x.bonus };
};

test('ranger 4-12: the second Favored Enemy (6) counts too', () => {
  const { table, hero } = fight('ranger', 6, { choices: { 'favored-enemy': 'undead', 'favored-enemy-2': 'humanoids' }, noFight: true });
  assert.equal(rollCtx(hero(), table.state, { key: 'survival', ability: 'wis' }).adv, 1); // the kobold
  hero().sheet.level = 5;
  assert.equal(rollCtx(hero(), table.state, { key: 'survival', ability: 'wis' }).adv, 0);
});

test('ranger 4-12: Hide in Plain Sight gives +10 Stealth until the ranger moves or attacks; not in a fight', () => {
  const { use, table, hero, q, foe } = fight('ranger', 10, { noFight: true, attacks: [SWORD] });
  ok(use('feat:hide-in-plain-sight'));
  assert.ok(hero().conditions.includes('camouflaged'));
  assert.equal(rollCtx(hero(), table.state, {}).bonus, '+10');
  assert.equal(rollCtx(hero(), table.state, { key: 'perception', ability: 'wis' }).bonus, '');
  table.state.scenes.s1.tokens.th.x = 0;
  assert.equal(rollCtx(hero(), table.state, {}).bonus, '');
  assert.ok(!hero().conditions.includes('camouflaged'));
  ok(use('feat:hide-in-plain-sight'));
  q.push(15, 3);
  use('w:0', [foe.token]);
  assert.ok(!hero().conditions.includes('camouflaged'));
  const f = fight('ranger', 10);
  assert.ok(err(f.use('feat:hide-in-plain-sight')));
  assert.ok(err(fight('ranger', 9, { noFight: true }).use('feat:hide-in-plain-sight'))); // comes at 10
});

test("ranger 4-12: Land's Stride, advantage on saves against a plant spell being cast", () => {
  const { table, hero } = fight('ranger', 8, { noFight: true });
  const ctx = { state: table.state } as Ctx;
  const save = () => {
    let n = 0;
    roll({ ctx, c: hero(), kind: 'save', key: 'str', ability: 'str', adv: d => void (n += d), bonus: '' });
    return n;
  };
  casting({ ctx, c: table.state.characters.zib, key: 'entangle' } as CastingInfo);
  assert.equal(save(), 1);
  cast();
  assert.equal(save(), 0);
  casting({ ctx, c: table.state.characters.zib, key: 'web' } as CastingInfo);
  assert.equal(save(), 0);
  // a lasting Entangle that holds the ranger: its repeat saves too
  table.state.characters.zib.effects = [{ spell: 'entangle', targets: [hero().id], save: { ab: 'str' } }] as unknown as Character['effects'];
  assert.equal(save(), 1);
  table.state.characters.zib.effects = [];
  hero().sheet.level = 7;
  casting({ ctx, c: table.state.characters.zib, key: 'entangle' } as CastingInfo);
  assert.equal(save(), 0);
});

test('ranger 4-12: Hunter Defensive Tactics (7): Steel Will, Escape the Horde, Multiattack Defense', () => {
  // Steel Will: saves against being frightened
  const sw = fight('ranger', 7, { subclass: 'hunter', choices: { 'defensive-tactics': 'steel-will' }, noFight: true });
  const fear = (against?: string[]) => rollCtx(sw.hero(), sw.table.state, { kind: 'save', key: 'wis', ability: 'wis', ...(against ? { against } : {}) } as Partial<RollInfo>).adv;
  assert.equal(fear(['frightened']), 1);
  assert.equal(fear(['charmed']), 0);
  assert.equal(fear(), 0);
  // Escape the Horde: opportunity attacks against the ranger have disadvantage
  const eh = fight('ranger', 7, { subclass: 'hunter', choices: { 'defensive-tactics': 'escape-the-horde' } });
  const kob = eh.ch(eh.foe.char);
  const oa = (opportunity: boolean) => {
    let n = 0;
    attack({ ctx: { state: eh.table.state } as Ctx, att: kob, tgt: eh.hero(), a: { name: 'Dagger', melee: true }, opportunity, adv: (d: number) => void (n += d), bonus: '', atok: { size: 1 } } as unknown as AttackInfo);
    return n;
  };
  assert.equal(oa(true), -1);
  assert.equal(oa(false), 0);
  // Multiattack Defense: +4 AC against a creature that hit this turn
  const md = fight('ranger', 7, { subclass: 'hunter', choices: { 'defensive-tactics': 'multiattack-defense' } });
  const k = md.ch(md.foe.char), z = md.ch('zib');
  const ctx = { state: md.table.state, log: () => {} } as unknown as Ctx;
  const ac = (att: Character) => {
    const x = { ctx, att, tgt: md.hero(), ac: 15 } as RolledInfo;
    rolled(x);
    return x.ac;
  };
  assert.equal(ac(k), 15);
  attacked({ ctx, att: k, tgt: md.hero(), hit: false } as AttackedInfo);
  assert.equal(ac(k), 15); // a miss: nothing
  attacked({ ctx, att: k, tgt: md.hero(), hit: true } as AttackedInfo);
  assert.equal(ac(k), 19);
  assert.equal(ac(z), 15); // another creature
  md.table.act(DM, { type: 'nextTurn' });
  assert.equal(ac(k), 15); // only this turn
});

test('ranger 4-12: Hunter Volley and Whirlwind Attack hit every foe, one roll each, allies spared', () => {
  const v = fight('ranger', 11, { subclass: 'hunter', choices: { 'hunter-multiattack': 'volley' }, attacks: [BOW, SWORD] });
  v.table.act(DM, { type: 'move', token: v.foe.token, x: 6, y: 1 });
  v.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 7, y: 2 });
  v.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }); // too far from the point
  const r = v.use('feat:volley', [], { at: [6, 2] }) as { data?: { attacks: unknown[]; weapon: string } };
  ok(r);
  assert.equal(r.data!.attacks.length, 2);
  assert.equal(r.data!.weapon, 'Longbow');
  assert.equal(rolls(v.events, /^Longbow -> /).length, 2);
  assert.ok(err(v.use('feat:whirlwind-attack'))); // not picked
  const w = fight('ranger', 11, { subclass: 'hunter', choices: { 'hunter-multiattack': 'whirlwind-attack' }, attacks: [BOW, SWORD] });
  w.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 0, y: 0 });
  const r2 = w.use('feat:whirlwind-attack') as { data?: { attacks: unknown[] } };
  ok(r2);
  assert.equal(r2.data!.attacks.length, 2); // both kobolds, not Zib
  assert.equal(rolls(w.events, /^Shortsword -> Zib/).length, 0);
  assert.equal(w.table.state.combat!.economy.hero.action, false);
});

test('ranger 4-12: Beast Master Bestial Fury (two attacks) and Exceptional Training (bonus action, no attack)', () => {
  const setup = (level: number) => {
    const f = fight('ranger', level, { subclass: 'beast-master', choices: { 'rangers-companion': 'wolf' }, attacks: [SWORD], noFight: true, mut: s => void Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 }) });
    const id = (f.use('feat:rangers-companion') as { data: { companion: string } }).data.companion;
    const wt = Object.values(f.table.state.scenes.s1.tokens).find(t => t.charId === id)!;
    f.q.push(20, 1, 5, 3);
    f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token, wt.id] });
    return { ...f, id };
  };
  const seven = setup(7);
  seven.q.push(5, 5);
  ok(seven.use('feat:command-attack', [seven.foe.token]));
  assert.equal(rolls(seven.events, /^Bite -> Kobold/).length, 1);
  assert.ok(err(seven.use('feat:training-dodge'))); // it attacked this turn
  // next round: a bonus-action command first, then no attack
  for (let i = 0; i < 3; i++) seven.table.act(DM, { type: 'nextTurn' });
  ok(seven.use('feat:training-dodge'));
  assert.ok(seven.ch(seven.id).conditions.includes('dodging'));
  assert.equal(seven.table.state.combat!.economy.hero.bonus, false);
  assert.equal(seven.table.state.combat!.economy.hero.action, true);
  assert.ok(err(seven.use('feat:command-attack', [seven.foe.token])));
  ok(seven.use('feat:command-dash')); // the action can still command something else
  const eleven = setup(11);
  eleven.q.push(5, 5, 5, 5);
  ok(eleven.use('feat:command-attack', [eleven.foe.token]));
  assert.equal(rolls(eleven.events, /^Bite -> Kobold/).length, 2);
});
