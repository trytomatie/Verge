// Artificer levels 13-20 (TCE): infusions at 14 and 18, Magic Item Savant / Master (attunement), Soul of Artifice (20),
// Chemical Mastery, Perfected Armor, Fortified Position, Improved Defender (15), and a 1 -> 20 level-up per subclass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import { damaged, immune, roll } from '../../server/rules/classes/artificer.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { artificer, defenderSheet, INFUSION, infusedMax, knownInfusions } from '../../shared/classes/artificer.ts';
import { FEATURES } from '../../shared/classes/index.ts';
import { equipItem } from '../../shared/equip.ts';
import { featuresOf, hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { ITEMS } from '../../shared/items.ts';
import { attuneBlock, attuneMax } from '../../shared/magic.ts';
import { innateOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, type HeroOpts } from './helper.ts';

const err = (r: unknown) => (r as { error?: string }).error;
const logText = (s: GameState) => s.log.map(e => english(e.text)).join('\n');
const INF = { infusions: ['enhanced-weapon', 'enhanced-defense', 'mind-sharpener', 'homunculus-servant'], 'infusions-6': ['resistant-armor', 'radiant-weapon'], 'infusions-10': ['helm-of-awareness', 'replicate-cloak-protection'] };
const art = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean; inv?: string[] } = {}) =>
  fight('artificer', level, { ...o, choices: { ...INF, ...o.choices }, mut: s => { if (o.inv) s.characters.hero.sheet.inventory = [...o.inv]; o.mut?.(s); } });
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 100, max: 100, temp: 0 });
const NEW = ['infusions-14', 'magic-item-savant', 'infusions-18', 'magic-item-master', 'soul-of-artifice', 'chemical-mastery', 'perfected-armor-guardian', 'perfected-armor-infiltrator', 'fortified-position', 'improved-defender'];
const f = (id: string) => FEATURES.find(x => x.id === id)!;

test('artificer 13-20 data: feature levels and texts, infusions known 10 / 12 and infused 5 / 6, 14th-level replicas', () => {
  assert.deepEqual(NEW.map(id => f(id).level), [14, 14, 18, 18, 20, 15, 15, 15, 15, 15]);
  for (const id of NEW) assert.ok(artificer.en[`hb.${id}`] && artificer.de[`hb.${id}`] && artificer.en[`hb.${id}.text`] && artificer.de[`hb.${id}.text`], id);
  const at = (L: number) => art(L, { noFight: true }).hero();
  assert.deepEqual([13, 14, 18].map(L => infusedMax(at(L))), [4, 5, 6]);
  assert.ok(f('infusions-14').choices!.options.includes('replicate-boots-of-speed'));
  assert.ok(!f('infusions-10').choices!.options.includes('replicate-boots-of-speed'));
  assert.equal(INFUSION['replicate-boots-of-speed'].level, 14);
  const h = art(14, { noFight: true, choices: { 'infusions-14': ['replicate-boots-of-speed', 'replicate-amulet-of-health'] } }).hero();
  assert.equal(knownInfusions(h.sheet).length, 10);
  assert.deepEqual([13, 17, 20].map(L => statsOf(at(L)).slotsMax), [[4, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2]]);
  assert.equal(artificer.spellcasting!.cantrips(14), 4);
});

test('artificer 14 / 18: attune to 5 / 6 items, and the Savant ignores class and race requirements', () => {
  assert.deepEqual([13, 14, 17, 18, 20].map(L => attuneMax(art(L, { noFight: true }).hero().sheet)), [4, 5, 5, 6, 6]);
  const keeper = ITEMS['rod-of-the-pact-keeper-1'], thrower = ITEMS['dwarven-thrower'];
  assert.equal(attuneBlock(art(13, { noFight: true }).hero().sheet, keeper), 'err.attuneClass');
  assert.equal(attuneBlock(art(14, { noFight: true }).hero().sheet, keeper), undefined);
  assert.equal(attuneBlock(art(14, { noFight: true }).hero().sheet, thrower), undefined);
  // the artificer level counts, not the character level (a fighter 18 has 3)
  assert.equal(attuneMax(fight('fighter', 18, { noFight: true }).hero().sheet), 3);
});

test('artificer 20: Soul of Artifice adds +1 per attuned item to saves; dropping to 0 ends an infusion instead', () => {
  const t = art(20, { inv: ['Longsword'] });
  t.hero().sheet.attuned = ['Cloak of protection', 'Ring of the ram'];
  const x = { ctx: {} as never, c: t.hero(), kind: 'save' as const, key: 'wis', ability: 'wis' as const, adv() {}, bonus: '' };
  const y = { ...x, ctx: { state: t.table.state } as never, bonus: '' };
  roll(y);
  assert.equal(y.bonus, '+2');
  // no infusion: down it goes
  const hp = t.hero().sheet.hp;
  assert.equal(damaged({ ctx: { state: t.table.state, log() {} } as never, c: t.hero(), amount: hp.cur + 5, type: 'slashing' }), hp.cur + 5);
  // an infusion ends, 1 HP left
  const g = art(20, { inv: ['Longsword'], noFight: true });
  assert.equal(err(g.use('feat:infuse-item', [], { item: 'enhanced-weapon|Longsword' })), undefined);
  assert.ok(g.hero().sheet.inventory.some(l => l.includes('Enhanced Weapon')));
  g.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', g.foe.token] });
  const cur = g.hero().sheet.hp.cur;
  g.q.push(20, 8, 8);
  g.hero().sheet.ac = 5;
  g.hero().sheet.hp.cur = 3;
  const r = g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.ok(r.ok, english(r.error || ''));
  assert.equal(g.hero().sheet.hp.cur, 1);
  assert.ok(cur > 0);
  assert.ok(!g.hero().sheet.inventory.some(l => l.includes('Enhanced Weapon')), g.hero().sheet.inventory.join());
  assert.deepEqual(g.hero().sheet.choices?.infused, []);
  assert.match(logText(g.table.state), /Soul of Artifice/);
});

test('artificer 15 (Alchemist): Chemical Mastery resists acid and poison, can\'t be poisoned, Greater Restoration and Heal once a day', () => {
  const { hero, table } = art(15, { subclass: 'alchemist', noFight: true });
  const ctx = { state: table.state, log() {} } as never;
  assert.equal(damaged({ ctx, c: hero(), amount: 10, type: 'acid' }), 5);
  assert.equal(damaged({ ctx, c: hero(), amount: 10, type: 'poison' }), 5);
  assert.equal(damaged({ ctx, c: hero(), amount: 10, type: 'fire' }), 10);
  assert.ok(immune(hero(), 'poisoned'));
  assert.equal(innateOf(hero().sheet, 'greater restoration'), 1);
  assert.equal(innateOf(hero().sheet, 'heal'), 1);
  const low = art(14, { subclass: 'alchemist', noFight: true }).hero();
  assert.ok(!immune(low, 'poisoned'));
  assert.equal(innateOf(low.sheet, 'heal'), undefined);
});

test('artificer 15 (Armorer, Guardian): a foe ending its turn within 30 ft is pulled in and struck (AI by itself)', () => {
  const t = art(15, { subclass: 'armorer', inv: ['Plate armor'], mut: s => { tough(s); s.characters.hero.sheet.choices = { ...INF, 'arcane-armor': 'on', 'armor-model': 'guardian' }; } });
  equipItem(t.hero(), 'body', 'Plate armor');
  t.hero().sheet.attacks = [{ name: 'Thunder Gauntlets', bonus: 8, damage: '1d8+3 thunder' }];
  delete t.table.state.players.p1.charId; // played by the AI: it reacts by itself
  t.hero().player = undefined;
  const ft = t.table.state.scenes.s1.tokens[t.foe.token];
  Object.assign(ft, { x: 6, y: 1 });
  while (t.table.state.combat!.order[t.table.state.combat!.turn].tokenId !== t.foe.token) t.table.act(DM, { type: 'nextTurn' });
  t.q.push(1, 15); // the kobold's STR save fails; the gauntlet hits
  t.table.act(DM, { type: 'nextTurn' }); // the kobold's turn ends
  assert.ok(ft.x <= 2, `pulled next to the armorer: ${ft.x}`);
  assert.equal(t.hero().resources?.['perfected-armor-guardian'], 1);
  assert.ok(t.ch(t.foe.char).sheet.hp.cur < 100);
  assert.match(logText(t.table.state), /Perfected Armor: Artificer pulls Kobold/);
});

test('artificer 15 (Armorer, Infiltrator): a launcher hit makes the target glow: advantage and +1d6 lightning on the next hit', () => {
  const t = art(15, { subclass: 'armorer', inv: ['Leather armor'], mut: s => { tough(s); s.characters.hero.sheet.choices = { ...INF, 'arcane-armor': 'on', 'armor-model': 'infiltrator' }; } });
  t.hero().sheet.attacks = [{ name: 'Lightning Launcher', bonus: 8, damage: '1d6+3 lightning', range: '90/300 ft' }];
  t.table.state.scenes.s1.tokens.th.x = 5;
  t.q.push(15, 4, 4); // hit, 1d6 + launcher 1d6
  t.use('w:0', [t.foe.token]);
  assert.ok(t.ch(t.foe.char).conditions.includes('mark:glow:th'));
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  delete t.hero().resources!._llAt;
  t.q.push(3, 15, 4, 4, 4); // advantage (3 and 15), hit, three d6: the glow's 1d6 is added
  t.use('w:0', [t.foe.token]);
  assert.match(logText(t.table.state), /glowing/);
});

test('artificer 15 (Artillerist): Fortified Position makes two cannons that fire together and gives half cover near them', () => {
  const t = art(15, { subclass: 'artillerist', noFight: true, mut: tough });
  assert.equal(err(t.use('feat:eldritch-cannon', [], { item: 'force-ballista' })), undefined);
  assert.ok(t.ch('hero-cannon') && t.ch('hero-cannon2'), 'two cannons');
  t.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', t.foe.token] });
  t.q.push(15, 4, 4, 4, 15, 4, 4, 4); // both cannons hit: 3d8 force each
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  while (t.table.state.combat!.order[t.table.state.combat!.turn].tokenId !== 'th') t.table.act(DM, { type: 'nextTurn' });
  assert.equal(err(t.use('feat:cannon-force-ballista', [t.foe.token])), undefined);
  assert.equal(t.ch(t.foe.char).sheet.hp.cur, 100 - 24);
  // half cover: +2 AC and DEX saves within 10 ft of a cannon
  const zx = { ctx: { state: t.table.state } as never, c: t.ch('zib'), kind: 'save' as const, key: 'dex', ability: 'dex' as const, adv() {}, bonus: '' };
  const ct = Object.values(t.table.state.scenes.s1.tokens).find(x => x.charId === 'hero-cannon')!;
  Object.assign(t.table.state.scenes.s1.tokens.tz, { x: ct.x + 1, y: ct.y });
  roll(zx);
  assert.equal(zx.bonus, '+2');
  // detonating one leaves the other
  assert.equal(err(t.use('feat:cannon-detonate')), undefined);
  assert.ok(t.ch('hero-cannon') && !t.ch('hero-cannon2'));
});

test('artificer 15 (Battle Smith): Improved Defender: jolt 4d6, defender AC 17, Deflect Attack hurts the attacker', () => {
  const t = art(15, { subclass: 'battle-smith', mut: tough });
  assert.equal(defenderSheet(t.hero(), 7).ac, 17);
  assert.equal(defenderSheet(art(14, { subclass: 'battle-smith', noFight: true }).hero(), 7).ac, 15);
  t.use('feat:steel-defender');
  t.use('feat:arcane-jolt');
  const dt = Object.values(t.table.state.scenes.s1.tokens).find(x => x.charId === 'hero-steel-defender')!;
  Object.assign(dt, { x: 2, y: 2 });
  t.table.act(DM, { type: 'nextTurn' });
  t.q.push(15);
  t.table.act(P1, { type: 'use', char: 'hero-steel-defender', action: 'w:0', targets: [t.foe.token] });
  assert.ok(t.events.some(e => e.type === 'roll' && /4d6/.test((e as { expr?: string }).expr || '')), 'jolt 4d6');
  // the kobold attacks the hero next to the defender: Deflect Attack, 1d4 + INT force back
  while (t.table.state.combat!.order[t.table.state.combat!.turn].tokenId !== t.foe.token) t.table.act(DM, { type: 'nextTurn' });
  const hp = t.ch(t.foe.char).sheet.hp.cur;
  t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
  assert.match(logText(t.table.state), /Deflect Attack: Kobold takes \d+ force damage/);
  assert.ok(t.ch(t.foe.char).sheet.hp.cur < hp);
});

test('artificer: levels 1 -> 20 through the levelUp action, for every subclass', () => {
  for (const sub of artificer.subclasses.map(s => s.id)) {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('artificer') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const L = c().sheet.level + 1;
      const r = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, L === 3 ? { subclass: sub } : {}) });
      assert.ok(r.ok, `${sub} -> ${L}: ${r.error && english(r.error)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, sub);
    assert.equal(knownInfusions(sh).length, 12, `${sub}: ${knownInfusions(sh)}`);
    assert.equal(attuneMax(sh), 6);
    const have = featuresOf(c()).map(x => x.id);
    for (const x of ['magic-item-savant', 'magic-item-master', 'soul-of-artifice']) assert.ok(have.includes(x), `${sub}: ${x}`);
    const fifteen = artificer.subclasses.find(s => s.id === sub)!.features.filter(x => x.level === 15 && !x.when);
    for (const x of fifteen) assert.ok(have.includes(x.id), `${sub}: ${x.id}`);
    assert.ok(hotbarOf(table.state, id).entries.length > 0);
  }
});
