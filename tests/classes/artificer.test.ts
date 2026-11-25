// Artificer (TCE), levels 1-3: data, spellcasting (half caster rounded up), Magical Tinkering, infusions (Enhanced
// Weapon / Defense through the item rules, the oldest ending, Replicate Magic Item, Homunculus Servant), and each
// subclass's level-3 feature in the engine. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artificer, INFUSIONS, infusedOf } from '../../shared/classes/artificer.ts';
import { starterBuild } from '../../shared/builds.ts';
import { buildSheet, spellPlan, validateCreate } from '../../shared/create.ts';
import { equipItem } from '../../shared/equip.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { ITEMS } from '../../shared/items.ts';
import { acOf, classSpells, speedOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, fight, type HeroOpts } from './helper.ts';

const err = (r: unknown) => (r as { error?: string }).error;
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
const INF = { infusions: ['enhanced-weapon', 'enhanced-defense', 'replicate-bag-of-holding', 'homunculus-servant'] };
const art = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean; inv?: string[] } = {}) =>
  fight('artificer', level, { ...o, choices: { ...INF, ...o.choices }, mut: s => { if (o.inv) s.characters.hero.sheet.inventory = [...o.inv]; o.mut?.(s); } });
const dmgRolls = (events: { type: string }[]) => (events as { type: string; label?: string; expr?: string }[]).filter(e => e.type === 'roll' && / damage$/.test(e.label || ''));

test('artificer data: core, texts in both languages, the spell list, slots from level 1', () => {
  assert.deepEqual([artificer.hitDie, artificer.primary, artificer.saves, artificer.armor, artificer.weapons], [8, ['int'], ['con', 'int'], ['light', 'medium', 'shields'], ['simple']]);
  assert.deepEqual(artificer.tools, ['thieves-tools', 'tinkers-tools', 'artisan']);
  assert.equal(artificer.subclassLevel, 3);
  assert.deepEqual(artificer.subclasses.map(s => s.id), ['alchemist', 'armorer', 'artillerist', 'battle-smith']);
  for (const f of [...artificer.features, ...artificer.subclasses.flatMap(s => s.features)]) for (const d of [artificer.en, artificer.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const i of INFUSIONS) for (const d of [artificer.en, artificer.de]) assert.ok(d[`infusion.${i.id}`] && d[`infusion.${i.id}.text`], i.id);
  for (const i of INFUSIONS.filter(x => x.item)) assert.ok(ITEMS[i.item!], i.id);
  const sc = artificer.spellcasting!;
  assert.deepEqual([1, 9, 10, 14].map(sc.cantrips), [2, 2, 3, 4]);
  assert.deepEqual([sc.prepared!(1, 3), sc.prepared!(3, 3), sc.prepared!(1, -1)], [3, 4, 1]); // INT + half the level, at least 1
  assert.ok(sc.ritual);
  const st = (L: number) => statsOf(art(L, { noFight: true }).hero()).slotsMax;
  assert.deepEqual([st(1), st(2), st(3)], [[2], [2], [3]]);
  const list = classSpells('artificer');
  for (const k of ['fire bolt', 'mending', 'cure wounds', 'faerie fire', 'heat metal', 'web', 'haste', 'revivify']) assert.ok(list.includes(k), k);
  for (const k of ['magic missile', 'eldritch blast', 'healing word']) assert.ok(!list.includes(k), k);
  assert.equal(artificer.features.find(f => f.id === 'infusions')!.choices!.options.length, INFUSIONS.filter(i => i.level <= 2).length);
});

test('artificer: character creation offers the class and its suggested build validates', () => {
  const inp = starterBuild('artificer');
  assert.equal(err({ error: validateCreate(inp) }), null);
  const sh = buildSheet(inp);
  assert.equal(sh.classId, 'artificer');
  assert.ok(sh.profs!.tools.includes('thieves-tools') && sh.profs!.tools.includes('tinkers-tools'));
  assert.ok(sh.inventory.some(l => /scale mail/i.test(l)) && sh.inventory.some(l => /light crossbow/i.test(l)));
  const plan = spellPlan(artificer, undefined, 1, sh.abilities)!;
  assert.equal(plan.cantrips, 2);
  assert.equal(plan.maxLvl, 1);
  assert.ok(sh.spells.length >= 2 + plan.prepared - 1, sh.spells.join());
});

test('artificer: Magical Tinkering logs the tiny effect', () => {
  const f = art(1, { noFight: true });
  assert.equal(err(f.use('feat:magical-tinkering', [], { item: 'odor' })), undefined);
  assert.match(logText(f.table.state), /tinkers with a small object: A smell/);
});

test('artificer: Enhanced Weapon makes the weapon +1 through the item rules; not in a fight', () => {
  const f = art(2, { noFight: true, inv: ['Longsword'] });
  const bar = hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:infuse-item')!;
  assert.ok(bar.picks!.some(p => p.id === 'enhanced-weapon|Longsword'), 'the menu offers the sword');
  const before = f.hero().sheet.attacks.find(a => /longsword/i.test(a.name))!.bonus;
  assert.equal(err(f.use('feat:infuse-item', [], { item: 'enhanced-weapon|Longsword' })), undefined);
  const sh = f.hero().sheet;
  assert.deepEqual(sh.inventory, ['+1 Longsword (Enhanced Weapon)']);
  const a = sh.attacks.find(x => /longsword/i.test(x.name))!;
  assert.equal(a.bonus, before + 1);
  assert.match(a.damage, /^1d8\+1 slashing/);
  assert.deepEqual(infusedOf(sh), [{ inf: 'enhanced-weapon', line: '+1 Longsword (Enhanced Weapon)' }]);
  // in a fight: refused
  const g = art(2, { inv: ['Longsword'] });
  assert.ok(err(g.use('feat:infuse-item', [], { item: 'enhanced-weapon|Longsword' })));
  // an infusion it doesn't know
  assert.ok(err(f.use('feat:infuse-item', [], { item: 'returning-weapon|Longsword' })));
});

test('artificer: Enhanced Defense adds 1 AC; a third infusion at level 2 ends the oldest', () => {
  const f = art(2, { noFight: true, inv: ['Longsword', 'Scale mail', 'Shield'] });
  equipItem(f.hero(), 'body', 'Scale mail');
  equipItem(f.hero(), 'off', 'Shield');
  const ac = acOf(f.hero());
  assert.equal(err(f.use('feat:infuse-item', [], { item: 'enhanced-defense|Shield' })), undefined);
  assert.equal(acOf(f.hero()), ac + 1);
  assert.equal(f.hero().sheet.equip!.off, '+1 Shield (Enhanced Defense)');
  f.use('feat:infuse-item', [], { item: 'enhanced-weapon|Longsword' });
  f.use('feat:infuse-item', [], { item: 'replicate-bag-of-holding' });
  const sh = f.hero().sheet;
  assert.ok(sh.inventory.includes('Bag of holding'));
  assert.ok(sh.inventory.includes('Shield'), 'the oldest infusion ended: the shield is plain again');
  assert.equal(acOf(f.hero()), ac);
  assert.equal(infusedOf(sh).length, 2);
  assert.match(logText(f.table.state), /infusion on \+1 Shield \(Enhanced Defense\) fades/);
});

test('artificer: Homunculus Servant is a construct the player commands', () => {
  const f = art(2, { noFight: true });
  assert.equal(err(f.use('feat:infuse-item', [], { item: 'homunculus-servant' })), undefined);
  const h = f.ch('hero-homunculus');
  assert.ok(h && h.owner === 'hero' && h.side === 'party');
  assert.equal(h.sheet.hp.max, 1 + 3 + 2); // 1 + INT + level
  assert.equal(h.sheet.attacks[0].bonus, statsOf(f.hero()).spellAtk);
});

test('Alchemist: Experimental Elixir with a slot, a random one after a long rest, the potion works', () => {
  const f = art(3, { noFight: true, subclass: 'alchemist' });
  assert.equal(err(f.use('feat:experimental-elixir', [], { item: 'boldness' })), undefined);
  assert.ok(f.hero().sheet.inventory.includes('Experimental elixir (boldness)'));
  assert.equal(f.hero().resources?.slot1, 1);
  assert.equal(err(f.use('item:experimental-elixir-boldness')), undefined);
  assert.ok(f.hero().conditions.includes('blessed'));
  f.table.act(DM, { type: 'rest', kind: 'long' });
  const elixirs = f.hero().sheet.inventory.filter(l => /^Experimental elixir/.test(l));
  assert.equal(elixirs.length, 1);
  // the alchemist's bonus spells and tool
  assert.ok(f.hero().sheet.spells.length === 0 && hotbarOf(f.table.state, 'hero').entries.some(e => e.id === 'spell:healing word'));
});

test('Armorer: Arcane Armor needs armor, gives the Thunder Gauntlets; a hit marks the target; Defensive Field', () => {
  const f = art(3, { subclass: 'armorer', inv: ['Plate armor'] });
  assert.ok(err(art(3, { subclass: 'armorer', noFight: true }).use('feat:arcane-armor')), 'no armor');
  equipItem(f.hero(), 'body', 'Plate armor');
  const slow = speedOf(f.hero());
  assert.equal(err(f.use('feat:arcane-armor', [], { item: 'guardian' })), undefined);
  assert.equal(speedOf(f.hero()), slow + 10, 'no Strength requirement');
  const g = f.hero().sheet.attacks.findIndex(a => a.name === 'Thunder Gauntlets');
  assert.ok(g >= 0);
  assert.equal(f.hero().sheet.attacks[g].bonus, 2 + 3);
  // the hit, on a fresh fight (the action above is spent)
  const h = art(3, { subclass: 'armorer', inv: ['Plate armor'], mut: s => (s.characters.hero.sheet.choices = { ...INF, 'arcane-armor': 'on', 'armor-model': 'guardian' }) });
  h.hero().sheet.attacks = [{ name: 'Thunder Gauntlets', bonus: 5, damage: '1d8+3 thunder' }];
  h.q.push(15);
  h.use('w:0', [h.foe.token]);
  assert.ok(h.ch(h.foe.char).conditions.includes('mark:thunder:th'));
  h.use('feat:defensive-field');
  assert.equal(h.hero().sheet.hp.temp, 3);
  // Infiltrator: the launcher instead
  const i = art(3, { subclass: 'armorer', noFight: true, inv: ['Scale mail'] });
  equipItem(i.hero(), 'body', 'Scale mail');
  i.use('feat:arcane-armor', [], { item: 'infiltrator' });
  assert.ok(i.hero().sheet.attacks.some(a => a.name === 'Lightning Launcher' && a.range === '90/300 ft'));
  assert.ok(!i.hero().sheet.attacks.some(a => a.name === 'Thunder Gauntlets'));
  assert.equal(speedOf(i.hero()), i.hero().sheet.speed + 5);
});

test('Artillerist: Eldritch Cannon free once, then a slot; Protector and Flamethrower fire from the cannon', () => {
  const f = art(3, { subclass: 'artillerist', noFight: true });
  assert.equal(err(f.use('feat:eldritch-cannon', [], { item: 'protector' })), undefined);
  assert.ok(f.ch('hero-cannon') && !f.hero().resources?.slot1);
  assert.equal(err(f.use('feat:cannon-protector')), undefined);
  assert.ok(f.ch('zib').sheet.hp.temp > 0 || f.hero().sheet.hp.temp > 0);
  assert.equal(err(f.use('feat:eldritch-cannon', [], { item: 'flamethrower' })), undefined);
  assert.equal(f.hero().resources?.slot1, 1, 'the second cannon costs a slot');
  const cannon = Object.values(f.table.state.scenes.s1.tokens).find(t => t.charId === 'hero-cannon')!;
  Object.assign(cannon, { x: 3, y: 1 });
  const hp = f.ch(f.foe.char).sheet.hp.cur;
  assert.equal(err(f.use('feat:cannon-flamethrower', [], { at: [2, 1] })), undefined);
  assert.ok(f.ch(f.foe.char).sheet.hp.cur < hp, 'the kobold burns');
  assert.ok(!hotbarOf(f.table.state, 'hero').entries.some(e => e.id === 'feat:cannon-protector'), 'only the cannon on the map has its entry');
});

test('Battle Smith: the steel defender acts after the artificer; Deflect Attack; Battle Ready uses INT with magic weapons', () => {
  const f = art(3, { subclass: 'battle-smith', inv: ['+1 Longsword'], attacks: [{ name: '+1 Longsword', bonus: 3, damage: '1d8+1 slashing' }] });
  assert.equal(err(f.use('feat:steel-defender')), undefined);
  const d = f.ch('hero-steel-defender');
  assert.ok(d && d.owner === 'hero');
  assert.equal(d.sheet.hp.max, 2 + 3 + 15);
  const order = f.table.state.combat!.order.map(o => f.table.state.scenes.s1.tokens[o.tokenId]?.charId);
  assert.equal(order[order.indexOf('hero') + 1], 'hero-steel-defender');
  assert.ok(hotbarOf(f.table.state, 'hero-steel-defender').entries.some(e => e.id === 'feat:defender-repair'));
  assert.ok(!hotbarOf(f.table.state, 'hero').entries.some(e => e.id === 'feat:defender-repair'));
  // Battle Ready: +3 (INT 16 over STR 10) to hit and damage with the +1 sword
  const g = art(3, { subclass: 'battle-smith', inv: ['+1 Longsword'], attacks: [{ name: '+1 Longsword', bonus: 3, damage: '1d8+1 slashing' }] });
  g.q.push(15);
  g.use('w:0', [g.foe.token]);
  assert.equal(dmgRolls(g.events).at(-1)!.expr, '1d8+1+3');
  assert.match(logText(g.table.state), /Battle Ready/);
  // Deflect Attack: the kobold attacks Zib next to the defender
  const dt = Object.values(f.table.state.scenes.s1.tokens).find(t => t.charId === 'hero-steel-defender')!;
  Object.assign(dt, { x: 0, y: 2 });
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['tz'] });
  assert.match(logText(f.table.state), /deflects the attack on Zib/);
});
