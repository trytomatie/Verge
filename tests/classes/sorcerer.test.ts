// Sorcerer levels 1-3 (PHB): spellcasting, Font of Magic (sorcery points, Flexible Casting both ways),
// every Metamagic option, Draconic Bloodline (ancestor, resilience) and Wild Magic (surge table, Tides of Chaos).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES, FEATURES, maxHpAt } from '../../shared/classes/index.ts';
import { METAMAGIC, metaOptions, pointsLeft } from '../../shared/classes/sorcerer.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { SPELLS, acOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, fight } from './helper.ts';

type Roll = { type: 'roll'; label: string; dice: number[]; total: number };
const rolls = (events: { type: string }[], label: string) => (events.filter(e => e.type === 'roll') as Roll[]).filter(e => e.label.startsWith(label));
const ALL = { metamagic: METAMAGIC };
const tough = (s: GameState) => void (s.characters.zib.sheet.hp = { cur: 30, max: 30, temp: 0 });
const SPELL_LIST = ['fire bolt', 'shocking grasp', 'magic missile', 'hold person', 'shatter', 'cure wounds', 'burning hands'];
const sorc = (o: Parameters<typeof fight>[2] = {}) => fight('sorcerer', 3, { choices: ALL, spells: SPELL_LIST, mut: tough, ...o });
// ranged spells: step back from the kobold (no disadvantage for shooting in melee)
const back = (t: { table: { state: GameState } }) => void (t.table.state.scenes.s1.tokens.th.x = 5);
const lastLog = (s: GameState) => s.log[s.log.length - 1].text;

test('sorcerer: class data, choices, bar entries and texts', () => {
  const def = CLASSES.sorcerer;
  assert.deepEqual([def.spellcasting!.cantrips(1), def.spellcasting!.known!(1), def.spellcasting!.known!(3)], [4, 2, 4]);
  const { hero, table } = fight('sorcerer', 3, { subclass: 'wild-magic' });
  const st = statsOf(hero());
  assert.deepEqual([st.castAb, st.spellDc, st.spellAtk, st.slotsMax], ['cha', 13, 5, [4, 2]]);
  const bar = hotbarOf(table.state, 'hero').entries;
  const e = (id: string) => bar.find(x => x.id === `feat:${id}`);
  assert.deepEqual([e('font-of-magic')!.cost, e('font-of-magic')!.uses], ['bonus', { left: 3, max: 3 }]);
  assert.equal(e('flexible-casting')!.cost, 'free');
  assert.deepEqual([e('tides-of-chaos')!.cost, e('tides-of-chaos')!.uses], ['free', { left: 1, max: 1 }]);
  for (const id of ['metamagic', 'wild-magic-surge', 'dragon-ancestor', 'draconic-resilience']) assert.ok(!e(id), id);
  const f = (id: string) => FEATURES.find(x => x.id === id)!;
  assert.deepEqual([f('metamagic').choices!.count, f('metamagic').choices!.options.length], [2, 8]);
  assert.equal(f('dragon-ancestor').choices!.options.length, 10);
  for (const x of FEATURES.filter(x => x.cls === 'sorcerer')) {
    assert.ok(def.en[`hb.${x.id}`] && def.de[`hb.${x.id}`] && def.en[`hb.${x.id}.text`] && def.de[`hb.${x.id}.text`], x.id);
  }
  for (const m of METAMAGIC) assert.ok(def.en[`meta.${m}`] && def.de[`meta.${m}.text`], m);
  for (let i = 1; i <= 50; i++) assert.ok(def.en[`surge.${i}`] && def.de[`surge.${i}`], `surge ${i}`);
  // level 1: no sorcery points yet
  const lv1 = fight('sorcerer', 1);
  assert.ok(!hotbarOf(lv1.table.state, 'hero').entries.some(x => x.id === 'feat:font-of-magic'));
});

test('sorcerer: Draconic Resilience (HP per level, 13 + DEX without armour) and the dragon ancestor pick', () => {
  assert.equal(maxHpAt('sorcerer', 1, 2, 'draconic'), 9);
  assert.equal(maxHpAt('sorcerer', 3, 2, 'draconic'), maxHpAt('sorcerer', 3, 2) + 3);
  const { hero } = fight('sorcerer', 1, { subclass: 'draconic', choices: { 'dragon-ancestor': 'red' }, abilities: { dex: 14 } });
  assert.equal(hero().sheet.hp.max, 9);
  assert.equal(acOf(hero()), 15);
  hero().sheet.inventory = ['Leather armor'];
  assert.equal(acOf(hero()), 13); // the sheet's own AC
  const wild = fight('sorcerer', 1, { subclass: 'wild-magic', abilities: { dex: 14 } });
  assert.equal(acOf(wild.hero()), 13);
  assert.equal(CLASSES.sorcerer.en['dragon.red'], 'Red (fire)');
});

test('sorcerer: Font of Magic makes slots from points (bonus action), Flexible Casting turns slots into points', () => {
  const { use, hero, table } = sorc({ noFight: true });
  assert.match(use('feat:flexible-casting', [], { item: '1' }).error!, /full/);
  assert.ok(use('feat:font-of-magic', [], { item: '2' }).ok); // 3 points -> a 2nd-level slot
  assert.equal(pointsLeft(hero()), 0);
  assert.equal(hotbarOf(table.state, 'hero').slots[1].left, 3);
  assert.match(use('feat:font-of-magic', [], { item: '1' }).error!, /None left/);
  assert.ok(use('feat:flexible-casting', [], { item: '2' }).ok); // a 2nd-level slot -> 2 points
  assert.equal(pointsLeft(hero()), 2);
  assert.ok(use('feat:flexible-casting', [], { item: '1' }).ok); // capped at the maximum (3)
  assert.equal(pointsLeft(hero()), 3);
  assert.deepEqual(hotbarOf(table.state, 'hero').slots.map(x => x.left), [3, 2]);
  assert.match(use('feat:font-of-magic', [], { item: '3' }).error!, /no spell slots of level 3/);
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual([pointsLeft(hero()), ...hotbarOf(table.state, 'hero').slots.map(x => x.left)], [3, 4, 2]);
  // in a fight, making a slot takes the bonus action
  const f = sorc();
  assert.ok(f.use('feat:font-of-magic', [], { item: '1' }).ok);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.ok(f.use('feat:flexible-casting', [], { item: '1' }).ok); // free
});

test('sorcerer: Metamagic options offered per spell, refusals, points', () => {
  const { use, hero, foe } = sorc();
  const ids = (k: string) => metaOptions(hero(), SPELLS[k]).map(o => `${o.id}:${o.cost}`);
  assert.deepEqual(ids('fire bolt'), ['distant:1', 'empowered:1', 'quickened:2', 'subtle:1', 'twinned:1']);
  assert.deepEqual(ids('hold person'), ['careful:1', 'distant:1', 'extended:1', 'heightened:3', 'quickened:2', 'subtle:1', 'twinned:2']);
  assert.ok(!ids('magic missile').some(x => x.startsWith('twinned')));
  assert.ok(!metaOptions(hero(), SPELLS['hold person'], 3).some(o => o.id === 'twinned')); // upcast: two targets anyway
  assert.match(use('spell:fire bolt', [foe.token], { meta: ['careful'] }).error!, /doesn't work/);
  assert.match(use('spell:fire bolt', [foe.token], { meta: ['subtle', 'distant'] }).error!, /Only one/);
  assert.match(use('spell:hold person', [foe.token], { meta: ['heightened', 'empowered'] }).error!, /doesn't work/);
  const two = sorc({ choices: { metamagic: ['subtle', 'twinned'] } });
  assert.match(two.use('spell:fire bolt', [two.foe.token], { meta: ['quickened'] }).error!, /don't know/);
  assert.equal(pointsLeft(hero()), 3);
  // Empowered may join another option
  assert.ok(use('spell:fire bolt', [foe.token], { meta: ['quickened', 'empowered'] }).ok);
  assert.equal(pointsLeft(hero()), 0);
  assert.match(use('spell:fire bolt', [foe.token], { meta: ['subtle'] }).error!, /needs 1 sorcery points, you have 0/);
  // a level 2 sorcerer has no Metamagic yet
  const lv2 = fight('sorcerer', 2, { choices: ALL, spells: SPELL_LIST });
  assert.deepEqual(metaOptions(lv2.hero(), SPELLS['fire bolt']), []);
  assert.match(lv2.use('spell:fire bolt', [lv2.foe.token], { meta: ['subtle'] }).error!, /don't know/);
});

test('sorcerer: Quickened Spell casts as a bonus action, the action stays free', () => {
  const { use, table, foe, hero } = sorc();
  assert.ok(use('spell:fire bolt', [foe.token], { meta: ['quickened'] }).ok);
  const eco = table.state.combat!.economy.hero;
  assert.deepEqual([eco.action, eco.bonus], [true, false]);
  assert.equal(pointsLeft(hero()), 1);
  assert.ok(use('spell:fire bolt', [foe.token]).ok);
  assert.match(use('spell:fire bolt', [foe.token], { meta: ['quickened'] }).error!, /Bonus action/i);
});

test('sorcerer: Distant Spell doubles the range, touch becomes 30 ft', () => {
  const far = (s: GameState) => {
    tough(s);
    s.scenes.s1.tokens.th.x = 7;
  };
  const { use, events, foe, table, hero } = sorc({ mut: far });
  assert.ok(use('spell:shocking grasp', [foe.token], { meta: ['distant'] }).ok);
  const me = table.state.scenes.s1.tokens.th;
  assert.deepEqual([me.x, me.y], [7, 1]); // didn't walk: 25 ft is inside 30
  assert.equal(rolls(events, 'Shocking Grasp').length, 2); // attack + damage
  assert.ok(!hero().conditions.includes('distant'));
  // without it, the sorcerer walks up to touch
  const near = sorc({ mut: far });
  assert.ok(near.use('spell:shocking grasp', [near.foe.token]).ok);
  assert.equal(near.table.state.scenes.s1.tokens.th.x, 3);
});

test('sorcerer: Empowered Spell rerolls low damage dice', () => {
  const t = sorc();
  const { use, q, ch, foe } = t;
  back(t);
  q.push(15, 2, 9); // attack hits, the d10 shows 2 and is rerolled to 9
  assert.ok(use('spell:fire bolt', [foe.token], { meta: ['empowered'] }).ok);
  assert.equal(ch(foe.char).sheet.hp.cur, 21);
});

test('sorcerer: Extended Spell doubles the duration', () => {
  const { use, hero, foe, ch } = sorc();
  assert.ok(use('spell:hold person', [foe.token], { meta: ['extended'] }).ok);
  assert.ok(ch(foe.char).conditions.includes('paralyzed'));
  assert.equal(hero().effects![0].left, 20);
});

test('sorcerer: Heightened Spell gives the target disadvantage on its first save', () => {
  const { use, q, foe, ch, hero } = sorc();
  q.push(15, 3); // disadvantage: 15 and 3, the 3 counts
  assert.ok(use('spell:hold person', [foe.token], { meta: ['heightened'] }).ok);
  assert.ok(ch(foe.char).conditions.includes('paralyzed'));
  assert.equal(pointsLeft(hero()), 0);
  const plain = sorc();
  plain.q.push(15);
  assert.ok(plain.use('spell:hold person', [plain.foe.token]).ok);
  assert.ok(!plain.ch(plain.foe.char).conditions.includes('paralyzed'));
});

test('sorcerer: Careful Spell lets friends in the area succeed (half damage still)', () => {
  const { use, events, ch, foe, hero } = sorc();
  const hp = hero().sheet.hp.cur;
  assert.ok(use('spell:shatter', [], { at: [2, 1], meta: ['careful'] }).ok);
  assert.equal(rolls(events, 'CON save').length, 1); // only the kobold rolls
  assert.equal(ch(foe.char).sheet.hp.cur, 30 - 12);
  assert.equal(ch('zib').sheet.hp.cur, 30 - 6);
  assert.equal(hero().sheet.hp.cur, hp - 6);
});

test('sorcerer: Subtle Spell is paid and logged', () => {
  const { use, hero, foe, table } = sorc();
  assert.ok(use('spell:fire bolt', [foe.token], { meta: ['subtle'] }).ok);
  assert.equal(pointsLeft(hero()), 2);
  assert.ok(table.state.log.some(l => /Subtle Spell \(1 sorcery points\)/.test(l.text)));
});

test('sorcerer: Twinned Spell hits a second creature for the spell level in points', () => {
  const { use, table, foe, ch, hero } = sorc();
  const kob2 = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 2 }).data as { token: string; char: string };
  assert.match(use('spell:hold person', [foe.token], { meta: ['twinned'] }).error!, /two different/);
  assert.match(use('spell:magic missile', [foe.token, kob2.token], { meta: ['twinned'] }).error!, /doesn't work/);
  assert.ok(use('spell:hold person', [foe.token, kob2.token], { meta: ['twinned'] }).ok);
  assert.ok(ch(foe.char).conditions.includes('paralyzed') && ch(kob2.char).conditions.includes('paralyzed'));
  assert.equal(pointsLeft(hero()), 1);
  assert.deepEqual(hero().effects![0].targets.sort(), [foe.char, kob2.char].sort());
  // a cantrip costs 1: two fire bolts
  const f = sorc();
  const k2 = f.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  back(f);
  f.q.push(15, 4, 15, 6);
  assert.ok(f.use('spell:fire bolt', [f.foe.token, k2.token], { meta: ['twinned'] }).ok);
  assert.deepEqual([f.ch(f.foe.char).sheet.hp.cur, f.ch(k2.char).sheet.hp.cur, pointsLeft(f.hero())], [26, 24, 2]);
});

test('sorcerer: Wild Magic Surge rolls after 1st+ level spells only; a 1 rolls the table', () => {
  const { use, events, foe, hero, q, table } = sorc({ subclass: 'wild-magic' });
  assert.ok(use('spell:fire bolt', [foe.token]).ok);
  assert.equal(rolls(events, 'Wild Magic').length, 0);
  hero().sheet.hp.cur = 5;
  q.push(2, 1, 39, 6, 6); // dart d4, surge d20 = 1, d100 = 39 (entry 20: regain 2d10)
  assert.ok(table.act({ role: 'dm' }, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [foe.token] }).ok);
  assert.equal(hero().sheet.hp.cur, 17);
  assert.ok(table.state.log.some(l => /WILD MAGIC SURGE \(39\)/.test(l.text)));
  const calm = sorc({ subclass: 'wild-magic' });
  assert.ok(calm.use('spell:magic missile', [calm.foe.token]).ok);
  assert.match(lastLog(calm.table.state), /Wild Magic: 10, nothing happens/);
});

test('sorcerer: Tides of Chaos gives advantage once, the next 1st+ level spell surges and brings it back', () => {
  const w = sorc({ subclass: 'wild-magic' });
  const { use, q, hero, foe, events, table } = w;
  back(w);
  assert.ok(use('feat:tides-of-chaos').ok);
  q.push(2, 15, 1); // advantage: 2 and 15 -> hits, damage 1
  assert.ok(use('spell:fire bolt', [foe.token]).ok);
  assert.deepEqual(rolls(events, 'Fire Bolt')[0].dice, [2, 15]);
  assert.ok(!hero().conditions.includes('tides'));
  assert.equal(hotbarOf(table.state, 'hero').entries.find(e => e.id === 'feat:tides-of-chaos')!.uses!.left, 0);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  q.push(2, 99); // dart, then straight to the d100 (no d20): 99 = entry 50, sorcery points back
  hero().resources!['font-of-magic'] = 2;
  assert.ok(table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [foe.token] }).ok);
  assert.equal(rolls(events, 'Wild Magic').filter(r => r.label === 'Wild Magic').length, 0);
  assert.equal(pointsLeft(hero()), 3);
  assert.equal(hotbarOf(table.state, 'hero').entries.find(e => e.id === 'feat:tides-of-chaos')!.uses!.left, 1);
  // it also works on a save
  const t = sorc({ subclass: 'wild-magic' });
  assert.ok(t.use('feat:tides-of-chaos').ok);
  t.q.push(2, 7); // dart; tides: straight to the d100 = 7 (fireball on yourself), the hero's DEX save uses the advantage
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(t.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [t.foe.token] }).ok);
  assert.ok(!t.hero().conditions.includes('tides'));
});

test('sorcerer: the bar menus of Font of Magic and Flexible Casting list slot levels', () => {
  const { table, use } = sorc({ noFight: true });
  const picks = (id: string) => hotbarOf(table.state, 'hero').entries.find(e => e.id === `feat:${id}`)!.picks!.map(p => `${p.id}:${p.hint}`);
  assert.deepEqual(picks('font-of-magic').map(x => x.split(':')[0]), ['1', '2']);
  assert.equal(picks('flexible-casting').length, 2);
  use('spell:hold person', [Object.keys(table.state.scenes.s1.tokens).find(k => !['th', 'tz'].includes(k))!]);
  use('spell:hold person', [Object.keys(table.state.scenes.s1.tokens).find(k => !['th', 'tz'].includes(k))!]);
  assert.deepEqual(picks('flexible-casting').map(x => x.split(':')[0]), ['1']); // no 2nd-level slot left
});

test('sorcerer: surge table entries that the engine applies', () => {
  const at = (n: number, o: { mut?: (s: GameState) => void } = {}) => {
    const f = sorc({ subclass: 'wild-magic', ...o });
    f.q.push(2, 1, n);
    assert.ok(f.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [f.foe.token] }).ok, String(n));
    return f;
  };
  // 07: fireball on yourself (8d6, the default dice give 4 each: 32, half on a save)
  const fb = at(7);
  assert.ok(fb.hero().sheet.hp.cur < fb.hero().sheet.hp.max);
  assert.ok(fb.ch('zib').sheet.hp.cur < 30);
  // 51: spectral shield +2 AC
  assert.equal(acOf(at(51).hero()), 15);
  // 71: resistance to everything
  assert.ok(at(71).hero().conditions.includes('surge-resist'));
  // 81: one more action
  const more = at(81);
  assert.ok(more.hero().conditions.includes('surge-action'));
  back(more);
  assert.ok(more.use('spell:fire bolt', [more.foe.token]).ok); // the action was spent on the cast, the surge gives another
  assert.match(more.use('spell:fire bolt', [more.foe.token]).error!, /Action/i);
  // 99: sorcery points back
  const pts = sorc({ subclass: 'wild-magic' });
  pts.hero().resources = { 'font-of-magic': 3 };
  pts.q.push(2, 1, 100);
  pts.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [pts.foe.token] });
  assert.equal(pointsLeft(pts.hero()), 3);
  // 29: teleport up to 60 ft
  const tp = at(29);
  const me = tp.table.state.scenes.s1.tokens.th;
  assert.notDeepEqual([me.x, me.y], [1, 1]);
  // 59: lowest spent slot back (the magic missile's)
  assert.equal(hotbarOf(at(59).table.state, 'hero').slots[0].left, 4);
  // 41: potted plant: incapacitated, double damage, over at your next turn start
  const pot = at(41);
  assert.ok(pot.hero().conditions.includes('incapacitated'));
  // 33: next damaging spell does maximum damage
  const mx = at(33);
  mx.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  mx.q.push(15, 10); // the surge after it: d20 10 (calm)
  const hp = mx.ch(mx.foe.char).sheet.hp.cur;
  mx.q.length = 0;
  mx.q.push(15);
  back(mx);
  assert.ok(mx.use('spell:fire bolt', [mx.foe.token]).ok);
  assert.equal(mx.ch(mx.foe.char).sheet.hp.cur, hp - 10);
  // 21: disadvantage on saves against the next spell with a save
  const dis = at(21);
  dis.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  dis.q.push(15, 3, 10); // the kobold's WIS save: 15 and 3 -> 3; then the surge d20
  assert.ok(dis.use('spell:hold person', [dis.foe.token]).ok);
  assert.ok(dis.ch(dis.foe.char).conditions.includes('paralyzed'));
  // 15: 5 HP at each of your turn starts for a minute; 01: roll again each turn
  const regen = at(15);
  assert.ok(regen.hero().conditions.includes('surge-regen'));
  assert.equal(regen.hero().resources!['_t:surge-regen'], 10);
});

test('sorcerer: timed surge effects count down at the turn end, rests clear them', () => {
  const { hero, table, q, foe } = sorc({ subclass: 'wild-magic' });
  q.push(2, 1, 15); // regenerate for a minute
  assert.ok(table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [foe.token] }).ok);
  hero().sheet.hp.cur = 5;
  for (let i = 0; i < 3; i++) table.act(DM, { type: 'nextTurn' }); // hero's turn ends (9 left), round 2 starts with the hero
  assert.equal(hero().resources!['_t:surge-regen'], 9);
  assert.equal(hero().sheet.hp.cur, 10);
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(!hero().conditions.includes('surge-regen'));
});
