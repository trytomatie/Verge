// Cleric (PHB levels 1-3): Channel Divinity, Turn Undead, the seven domains' features and spells.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DM, P1, fight, heroSheet } from './helper.ts'; // first: it loads the engine in the right order
import { CLASSES, FEATURES, migrateSheet } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { migrate } from '../../server/store.ts';
import { damage } from '../../server/rules/core.ts';
import { maxOf, preparation, roll } from '../../server/rules/classes/cleric.ts';
import type { Ctx } from '../../server/table.ts';
import type { RollInfo } from '../../server/rules/classes.ts';


const bar = (t: { table: { state: GameState } }) => hotbarOf(t.table.state, 'hero').entries;
const entry = (t: { table: { state: GameState } }, id: string) => bar(t).find(e => e.id === id);
const ctxOf = (state: GameState) => ({ state, actor: DM, rng: () => 1, emit: () => {}, log: () => ({}) }) as unknown as Ctx;
const kobAs = (type: string) => (s: GameState) => void (s.library.kob.type = type);

test('cleric: every domain, its features with texts in both languages, choices for the level-up screen', () => {
  const c = CLASSES.cleric;
  assert.deepEqual(c.subclasses.map(s => s.id), ['knowledge', 'life', 'light', 'nature', 'tempest', 'trickery', 'war']);
  for (const f of FEATURES.filter(x => x.cls === 'cleric')) {
    assert.ok(c.en[`hb.${f.id}`] && c.de[`hb.${f.id}`], f.id);
    assert.ok(f.text && c.en[`hb.${f.id}.text`] && c.de[`hb.${f.id}.text`], `${f.id} text`);
  }
  for (const s of c.subclasses) assert.ok(s.features.some(f => f.level === 2 && f.cost), `${s.id}: a Channel Divinity option at 2`);
  const pick = (id: string) => FEATURES.find(f => f.id === id)!.choices;
  assert.deepEqual(pick('blessings-of-knowledge'), { count: 2, options: ['arcana', 'history', 'nature', 'religion'], key: 'skill' });
  assert.deepEqual(pick('acolyte-of-nature')?.options, ['animal_handling', 'nature', 'survival']);
  assert.ok(pick('nature-cantrip')?.options.includes('thorn whip'));
  assert.equal(c.spellcasting?.prepared?.(3, 3), 6);
});

test('cleric: domain spells always prepared by level; bonus cantrips; bonus proficiencies', () => {
  const l1 = fight('cleric', 1, { subclass: 'life', noFight: true });
  assert.ok(entry(l1, 'spell:bless') && entry(l1, 'spell:cure wounds'));
  assert.ok(!entry(l1, 'spell:spiritual weapon'));
  assert.ok(entry(fight('cleric', 3, { subclass: 'life', noFight: true }), 'spell:spiritual weapon'));
  assert.ok(entry(fight('cleric', 1, { subclass: 'light', noFight: true }), 'spell:light'));
  assert.ok(entry(fight('cleric', 1, { subclass: 'nature', choices: { 'nature-cantrip': 'thorn whip' }, noFight: true }), 'spell:thorn whip'));
  const war = heroSheet('cleric', 1);
  Object.assign(war, { classId: undefined, cls: 'Cleric 1 (War)' });
  migrateSheet(war);
  assert.deepEqual([war.profs?.armor, war.profs?.weapons], [['light', 'medium', 'shields', 'heavy'], ['simple', 'martial']]);
});

test('cleric: prepared spells: WIS mod + level from the cleric list, domain spells extra', () => {
  const t = fight('cleric', 3, { subclass: 'life', noFight: true });
  t.hero().sheet.prepared = ['guiding bolt', 'bless', 'nope'];
  const p = preparation(t.hero());
  assert.equal(p.count, 6);
  assert.ok(p.always.includes('cure wounds') && p.always.includes('lesser restoration'));
  assert.ok(p.options.includes('guiding bolt') && p.options.includes('aid') && !p.options.includes('bless') && !p.options.includes('sacred flame'));
  assert.deepEqual(p.prepared, ['guiding bolt']);
});

test('cleric: Channel Divinity is one pool per short rest, not before level 2', () => {
  assert.ok(!entry(fight('cleric', 1, { subclass: 'life' }), 'feat:turn-undead'));
  const t = fight('cleric', 2, { subclass: 'life', mut: kobAs('undead') });
  assert.deepEqual(entry(t, 'feat:preserve-life')?.uses, { left: 1, max: 1 });
  t.q.push(20);
  assert.equal(t.use('feat:turn-undead').ok, true);
  assert.equal(entry(t, 'feat:preserve-life')?.uses?.left, 0);
  assert.equal(t.use('feat:preserve-life').errorKey, 'err.noneLeft');
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(entry(t, 'feat:turn-undead')?.uses?.left, 1);
});

test('cleric: Turn Undead: WIS save, turned undead flee on their turn, damage ends it', () => {
  const t = fight('cleric', 2, { subclass: 'life', mut: kobAs('undead') });
  t.q.push(5); // 5 + 0 vs DC 13
  assert.deepEqual(t.use('feat:turn-undead').data, { turned: ['Kobold'] });
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('turned'));
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' }); // the kobold's turn: it runs
  const tok = t.table.state.scenes.s1.tokens[t.foe.token];
  assert.ok(Math.max(Math.abs(tok.x - 1), Math.abs(tok.y - 1)) > 2, 'fled away');
  assert.deepEqual([t.table.state.combat!.economy[kob.id].action, t.table.state.combat!.economy[kob.id].reaction], [false, false]);
  damage(ctxOf(t.table.state), kob, 3);
  assert.ok(!kob.conditions.includes('turned'));
  // a living kobold isn't affected
  const u = fight('cleric', 2, { subclass: 'life' });
  assert.deepEqual(u.use('feat:turn-undead').data, { turned: [] });
});

test('cleric (Life): Disciple of Life adds 2 + slot level to healing spells; Preserve Life splits 5 x level', () => {
  const t = fight('cleric', 1, { subclass: 'life', mut: s => (s.characters.zib.sheet.hp = { cur: 1, max: 20, temp: 0 }) });
  t.q.push(4);
  t.use('spell:cure wounds', ['tz']);
  assert.equal(t.ch('zib').sheet.hp.cur, 1 + 4 + 3 + 3);
  const p = fight('cleric', 2, { subclass: 'life', mut: s => (s.characters.zib.sheet.hp.cur = 1) });
  p.hero().sheet.hp.cur = 2;
  const r = p.use('feat:preserve-life');
  // pool 10: Zib up to half of 7 (3), the hero up to half of 17 (8); the rest is lost
  assert.deepEqual(r.data, { healed: { Zib: 2, Cleric: 6 } });
  assert.deepEqual([p.ch('zib').sheet.hp.cur, p.hero().sheet.hp.cur], [3, 8]);
  assert.equal(fight('cleric', 2, { subclass: 'life' }).use('feat:preserve-life').errorKey, 'err.cleric.noneWounded');
});

test('cleric (Light): Warding Flare gives an attacker disadvantage by itself; Radiance of the Dawn', () => {
  const t = fight('cleric', 1, { subclass: 'light' });
  assert.equal(entry(t, 'feat:warding-flare')?.uses?.max, 3);
  t.q.push(15, 3); // disadvantage: 15 and 3
  const r = t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(t.hero().resources?.['warding-flare'], 1);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  assert.ok(t.table.state.log.some(e => /warding flare/i.test(e.text)));
  const d = fight('cleric', 2, { subclass: 'light' });
  d.q.push(5, 5, 5); // 2d10 = 10 + 2; CON save 5 + 1 fails
  assert.deepEqual(d.use('feat:radiance-of-the-dawn').data, { damage: 12, targets: ['Kobold'] });
  assert.equal(d.ch(d.foe.char).sheet.hp.cur, 18);
  assert.equal(d.ch('zib').sheet.hp.cur, 7);
});

test('cleric (Tempest): Wrath of the Storm strikes back (asked when online); Destructive Wrath maxes thunder', () => {
  const t = fight('cleric', 1, { subclass: 'tempest' });
  t.q.push(15, 5, 5, 2, 2); // kobold hits; Wrath before its damage: 2d8 = 10, DEX save 2 + 2 fails; then 2 damage
  t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(t.ch(t.foe.char).sheet.hp.cur, 20);
  assert.equal(t.hero().resources?.['wrath-of-the-storm'], 1);
  const o = fight('cleric', 1, { subclass: 'tempest', mut: s => (s.players.p1.online = true) });
  o.q.push(15, 2);
  o.table.act(DM, { type: 'use', char: o.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(o.hero().ask?.feature, 'wrath-of-the-storm');
  o.q.push(5, 5, 20); // the kobold saves: half
  assert.equal(o.table.act(P1, { type: 'react', char: 'hero', use: true }).ok, true);
  assert.equal(o.ch(o.foe.char).sheet.hp.cur, 25);
  // Destructive Wrath: Thunderwave deals its 16, half on a save
  const d = fight('cleric', 2, { subclass: 'tempest' });
  assert.equal(d.use('feat:destructive-wrath').ok, true);
  d.q.push(1, 1, 2); // rolled 2, save 2 + 1 fails
  d.use('spell:thunderwave', [], { at: [2, 1] });
  assert.equal(d.ch(d.foe.char).sheet.hp.cur, 30 - 16);
  assert.equal(d.hero().resources?.['turn-undead'], 1); // the pool is spent
  assert.equal(maxOf('2d8+3'), 19);
});

test('cleric (War): War Priest attacks again after a weapon attack; Guided Strike +10', () => {
  const t = fight('cleric', 1, { subclass: 'war' });
  assert.equal(t.use('feat:war-priest', [t.foe.token]).errorKey, 'err.cleric.attackFirst');
  t.use('w:0', [t.foe.token]);
  assert.equal(t.use('feat:war-priest', [t.foe.token]).ok, true);
  assert.equal(t.hero().resources?.['war-priest'], 1);
  assert.equal(t.table.state.combat!.economy.hero.bonus, false);
  const g = fight('cleric', 2, { subclass: 'war' });
  g.use('feat:guided-strike');
  g.q.push(3, 4); // 3 + 2 + 10 = 15 vs AC 12
  assert.equal((g.use('w:0', [g.foe.token]).data as { hit: boolean }).hit, true);
  assert.ok(!g.hero().conditions.includes('guided-strike'));
});

test('cleric (Trickery): Blessing of the Trickster, Invoke Duplicity gives advantage, moves, fades on a rest', () => {
  const t = fight('cleric', 2, { subclass: 'trickery' });
  assert.equal(t.use('feat:blessing-of-the-trickster', ['th']).errorKey, 'err.cleric.notSelf');
  assert.equal(t.use('feat:blessing-of-the-trickster', ['tz']).ok, true);
  assert.ok(t.ch('zib').conditions.includes('trickster'));
  let n = 0;
  roll({ ctx: ctxOf(t.table.state), c: t.ch('zib'), kind: 'check', key: 'stealth', ability: 'dex', adv: d => void (n += d), bonus: '' } as RollInfo);
  assert.equal(n, 1);
  const d = fight('cleric', 2, { subclass: 'trickery' });
  assert.equal(d.use('feat:invoke-duplicity', [], { at: [3, 1] }).ok, true);
  assert.ok(d.table.state.scenes.s1.tokens['dup-hero']);
  d.table.state.combat!.economy.hero.action = true; // as on the next turn
  d.use('w:0', [d.foe.token]);
  assert.match(d.table.state.log.find(e => e.kind === 'roll')!.text, /duplicity/);
  assert.equal(d.use('feat:duplicity-move', [], { at: [3, 2] }).ok, true);
  assert.equal(d.table.state.scenes.s1.tokens['dup-hero'].y, 2);
  d.table.act(DM, { type: 'endCombat' });
  d.table.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(!d.table.state.scenes.s1.tokens['dup-hero']);
});

test('cleric (Knowledge, Nature): picked skills roll with (double) proficiency; Ages; Charm Animals and Plants', () => {
  const k = fight('cleric', 2, { subclass: 'knowledge', choices: { 'blessings-of-knowledge': ['arcana', 'history'] } });
  const bonus = (c: ReturnType<typeof k.hero>, key: string, ability: 'int' | 'wis') => {
    const x = { ctx: ctxOf(k.table.state), c, kind: 'check', key, ability, adv: () => {}, bonus: '' } as RollInfo;
    roll(x);
    return x.bonus;
  };
  assert.equal(bonus(k.hero(), 'arcana', 'int'), '+4');
  assert.equal(bonus(k.hero(), 'religion', 'int'), '');
  assert.deepEqual(k.use('feat:knowledge-of-the-ages', [], { item: 'arcana' }).data, { done: 'knowledge-of-the-ages', skill: 'arcana' });
  const n = fight('cleric', 2, { subclass: 'nature', choices: { 'acolyte-of-nature': 'survival' }, mut: kobAs('beast') });
  assert.equal(bonus(n.hero(), 'survival', 'wis'), '+2');
  n.q.push(4);
  assert.deepEqual(n.use('feat:charm-animals-and-plants').data, { charmed: ['Kobold'] });
  const kob = n.ch(n.foe.char);
  assert.ok(kob.conditions.includes('charmed'));
  damage(ctxOf(n.table.state), kob, 1);
  assert.ok(!kob.conditions.includes('charmed'));
});

test('cleric: Brother Ostric (Life 1) keeps working after the migration', () => {
  const root = join(import.meta.dirname, '..', '..');
  const s = migrate(JSON.parse(readFileSync(join(root, 'campaigns/guild-of-last-resort/campaign.json'), 'utf8')) as GameState);
  const o = s.characters.ostric;
  assert.equal(statsOf(o).life, true);
  assert.deepEqual(o.sheet.profs?.armor, ['light', 'medium', 'shields', 'heavy']);
  const ids = hotbarOf(s, 'ostric').entries.map(e => e.id);
  assert.ok(ids.includes('spell:cure wounds') && ids.includes('spell:bless'));
  assert.ok(!ids.some(x => x.startsWith('feat:turn')));
});
