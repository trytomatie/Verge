// Equipment rules (shared/gear.ts, server/rules/gear.ts): ammunition, loading, versatile weapons, thrown weapons
// as pickups, costly spell components, nonmagical resistances, giving a potion to someone else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { migrate } from '../server/store.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { cleanTemplate, parseCreature, resisted } from '../shared/statblock.ts';
import { ensureAmmo } from '../shared/gear.ts';
import { matchItem } from '../shared/items.ts';
import { itemsOf } from '../shared/create.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (played by p1, under the equipment rules) at 1,1, Zib at 2,1, a sturdy kobold. Dice from `q`, else the middle. */
function setup(wen: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 20, rows: 10 });
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  Object.assign(s.characters.wen.sheet, { gearRules: true, hp: { cur: 20, max: 20, temp: 0 }, ...wen });
  s.library.kob.sheet.hp = { cur: 60, max: 60, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number, lib = 'kob') => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const entry = (char: string, name: string) => hotbarOf(table.state, char).entries.find(e => e.name === name || e.id === name)!;
  const log = () => table.state.log.map(e => e.text).join('\n');
  return { table, q, events, place, ch, entry, log };
}
const BOW = { name: 'Shortbow', bonus: 5, damage: '1d6+3 piercing', range: '80/320 ft' };

test('ammunition: each shot spends an arrow, none left = refused, half come back after the fight', () => {
  const { table, q, place, ch, entry, log } = setup({ attacks: [BOW], inventory: ['Shortbow', 'Arrow (3)'] });
  const k = place(6, 1);
  assert.deepEqual(entry('wen', 'Shortbow').uses, { left: 3, max: 3 });
  for (let i = 0; i < 3; i++) {
    q.push(15, 3);
    assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
  }
  assert.deepEqual(ch('wen').sheet.inventory, ['Shortbow']);
  const e = entry('wen', 'Shortbow');
  assert.equal(e.disabled, 'No ammunition for the Shortbow (Arrow)');
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).errorKey, 'err.noAmmo');
  table.act(DM, { type: 'startCombat' });
  table.act(DM, { type: 'endCombat' });
  assert.deepEqual(ch('wen').sheet.inventory, ['Shortbow', 'Arrow']); // 3 shot, 1 found
  assert.match(log(), /Wen finds 1 of 3 Arrow again/);
});

test('ammunition: magic arrows are a pick and add their +1; a monster without arrows shoots without limit', () => {
  const { table, q, place, ch, entry, events } = setup({ attacks: [BOW], inventory: ['Shortbow', 'Arrow (5)', 'Arrow +1'] });
  const k = place(6, 1);
  assert.deepEqual(entry('wen', 'Shortbow').picks!.map(p => p.id), ['Arrow', 'Arrow +1']);
  q.push(10, 3);
  table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token], item: 'Arrow +1' });
  assert.deepEqual(ch('wen').sheet.inventory, ['Shortbow', 'Arrow (5)']);
  const r = events.filter(e => e.type === 'roll').map(e => (e as { expr: string }).expr);
  assert.ok(r.some(x => /1d20\+6/.test(x)) && r.some(x => /1d6\+3\+1/.test(x)), r.join(' | '));
  // the kobold's dagger is no bow; a slinger NPC without bullets keeps shooting
  table.state.library.sl = { id: 'sl', side: 'enemy', sheet: { ...table.state.library.kob.sheet, name: 'Slinger', attacks: [{ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '30/120 ft' }] } };
  const sl = place(8, 1, 'sl');
  assert.equal(entry(sl.char, 'Sling').uses, undefined);
  assert.ok(table.act(DM, { type: 'use', char: sl.char, action: 'w:0', targets: ['tw'] }).ok);
});

test('ammunition: older saves get a stack once on load; new characters bring their arrows', () => {
  const s = makeState();
  s.characters.wen.sheet.attacks = [{ name: 'Light crossbow', bonus: 4, damage: '1d8+2 piercing' }];
  migrate(s);
  assert.deepEqual(s.characters.wen.sheet.inventory, ['Crossbow bolt (20)']);
  assert.equal(s.characters.wen.sheet.gearRules, true);
  s.characters.wen.sheet.inventory = [];
  migrate(s); // spent them all: no free bolts on the next load
  assert.deepEqual(s.characters.wen.sheet.inventory, []);
  const sh = { ...s.characters.zib.sheet, inventory: ['Sling', '20 sling bullets'] };
  assert.deepEqual(ensureAmmo(sh), []);
  // class equipment: a quiver counts its arrows, two daggers are a stack of two
  assert.deepEqual(itemsOf('Shortbow, quiver of 20 arrows'), ['Shortbow', '20 arrows']);
  assert.deepEqual(itemsOf("Leather armor, two daggers, thieves' tools"), ['Leather armor', 'Dagger (2)', "Thieves' tools"]);
});

test('loading: one crossbow shot per action even with Extra Attack; Crossbow Expert ignores it', () => {
  const XB = { name: 'Light crossbow', bonus: 5, damage: '1d8+3 piercing', range: '80/320 ft' };
  const { table, q, place, entry, ch } = setup({ cls: 'Fighter 5', classId: 'fighter', level: 5, attacks: [XB, { name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }], inventory: ['Light crossbow', 'Crossbow bolt (10)', 'Shortsword'] });
  const k = place(2, 2);
  q.push(20, 1); // Wen first
  table.act(DM, { type: 'startCombat', tokens: ['tw', k.token] });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tw') table.act(DM, { type: 'nextTurn' });
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
  assert.equal(entry('wen', 'Light crossbow').disabled, 'The Light crossbow needs reloading: one shot per action');
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).errorKey, 'err.loading');
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:1', targets: [k.token] }).ok, 'the second attack with another weapon still goes');
  // Crossbow Expert: both attacks with the crossbow
  table.act(DM, { type: 'restoreEconomy', char: 'wen' });
  table.state.combat!.economy.wen.loaded = [];
  ch('wen').sheet.feats = [{ id: 'crossbow-expert' }];
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
});

test('versatile: a longsword with the other hand free deals 1d10; with a shield 1d8', () => {
  const { table, entry } = setup({ attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }], inventory: ['Longsword', 'Shield'], equip: { main: 'Longsword' } });
  let e = entry('wen', 'Longsword');
  assert.deepEqual([e.damage, e.text], ['1d10+3 slashing', 'Melee, reach 5 ft, in both hands (versatile)']);
  assert.ok(table.act(P1, { type: 'equip', char: 'wen', item: 'Shield', slot: 'off' }).ok);
  e = entry('wen', 'Longsword');
  assert.deepEqual([e.damage, e.text], ['1d8+3 slashing', 'Melee, reach 5 ft']);
  // a PC sheet not under the equipment rules (older tests' sheets) and NPCs keep their numbers
  table.state.characters.wen.sheet.gearRules = false;
  table.act(P1, { type: 'unequip', char: 'wen', slot: 'off' });
  assert.equal(entry('wen', 'Longsword').damage, '1d8+3 slashing');
});

test('thrown weapons land near the target as a pickup; daggers stack; picking up puts it back in hand; returning ones come back', () => {
  const { table, q, place, ch, entry, log } = setup({ attacks: [{ name: 'Dagger', bonus: 5, damage: '1d4+3 piercing' }], inventory: ['Dagger (2)'], equip: { main: 'Dagger' } });
  const k = place(4, 1);
  q.push(18, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'w:0', targets: [k.token] }).ok);
  assert.deepEqual(ch('wen').sheet.inventory, ['Dagger']);
  q.push(18, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'w:0', targets: [k.token] }).ok);
  assert.deepEqual(ch('wen').sheet.inventory, []);
  assert.equal(entry('wen', 'Dagger'), undefined, 'no dagger left in hand');
  const piles = Object.values(table.state.scenes.s1.tokens).filter(t => t.loot);
  assert.equal(piles.length, 1);
  assert.deepEqual([piles[0].x, piles[0].y, piles[0].loot!.items, piles[0].loot!.thrown], [4, 1, ['Dagger (2)'], true]);
  assert.match(log(), /Wen's Dagger lands on the ground/);
  // walk over and pick them up: back in hand
  Object.assign(table.state.scenes.s1.tokens.tw, { x: 3, y: 1 });
  assert.ok(table.act(P1, { type: 'takeItem', from: piles[0].id, item: 'Dagger', qty: 2, to: 'wen' }).ok);
  assert.deepEqual(ch('wen').sheet.inventory, ['Dagger (2)']);
  assert.equal(ch('wen').sheet.equip?.main, 'Dagger');
  assert.ok(entry('wen', 'Dagger'));
  assert.equal(Object.values(table.state.scenes.s1.tokens).filter(t => t.loot).length, 0, 'the empty pile is gone');
  // a dagger of returning flies back
  ch('wen').sheet.attacks.push({ name: 'Dagger of returning', bonus: 6, damage: '1d4+4 piercing' });
  ch('wen').sheet.inventory.push('Dagger of returning');
  q.push(18, 2);
  table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'Dagger of returning', targets: [k.token] });
  assert.ok(ch('wen').sheet.inventory.includes('Dagger of returning'));
  assert.match(log(), /Dagger of returning flies back/);
});

test('costly components: missing = refused naming the item; a consumed one is gone, a kept one stays; shops sell them', () => {
  const { table, ch, entry, log } = setup({}, s => Object.assign(s.characters.zib.sheet, { gearRules: true, cls: 'Wizard 3', level: 3, slots: [4, 2], spells: ['Chromatic Orb', 'Find Familiar'], abilities: { ...s.characters.zib.sheet.abilities, int: 16 } }));
  assert.equal(entry('zib', 'spell:chromatic orb').disabled, 'This spell needs Diamond (50 gp) in your bag');
  const k = (table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 1 }).data as { token: string }).token;
  assert.equal(table.act(DM, { type: 'use', char: 'zib', action: 'spell:chromatic orb', targets: [k], item: 'fire' }).errorKey, 'err.noComponent');
  ch('zib').sheet.inventory.push('Diamond (50 gp)', 'Charcoal, incense and herbs (10 gp)');
  assert.equal(entry('zib', 'spell:chromatic orb').disabled, undefined);
  assert.ok(table.act(DM, { type: 'use', char: 'zib', action: 'spell:chromatic orb', targets: [k], item: 'fire' }).ok);
  assert.ok(ch('zib').sheet.inventory.includes('Diamond (50 gp)'), 'Chromatic Orb keeps its diamond');
  assert.ok(table.act(DM, { type: 'use', char: 'zib', action: 'spell:find familiar', item: 'raven', ritual: true, at: [3, 3] }).ok);
  assert.deepEqual(ch('zib').sheet.inventory, ['Diamond (50 gp)']);
  assert.match(log(), /Zib uses up Charcoal, incense and herbs \(10 gp\) for Find Familiar/);
  assert.equal(matchItem('Diamond (300 gp)')?.cost, 300);
});

test('nonmagical resistance: a plain blade is halved, a +1 blade and spells get through; stat blocks keep it', () => {
  const { table, q, place, ch } = setup({ attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }, { name: '+1 Shortsword', bonus: 6, damage: '1d6+4 piercing' }] }, s => {
    s.library.kob.sheet.resist = ['nonmagical piercing'];
  });
  const k = place(2, 2);
  const hp = () => ch(k.char).sheet.hp.cur;
  q.push(15, 5); // 5+3 = 8 -> 4
  table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(hp(), 56);
  q.push(15, 5); // 5+4 = 9, magical: all of it
  table.act(P1, { type: 'use', char: 'wen', action: 'w:1', targets: [k.token] });
  assert.equal(hp(), 47);
  const sh = ch(k.char).sheet;
  assert.deepEqual([resisted(sh, 10, 'piercing'), resisted(sh, 10, 'piercing', true)], [5, 10]);
  const t = cleanTemplate({ sheet: { name: 'Gargoyle', resist: ['nonmagical slashing', 'fire', 'nonsense'] } });
  assert.deepEqual(typeof t === 'string' ? t : t.sheet.resist, ['nonmagical slashing', 'fire']);
  const p = parseCreature('Wight\nMedium undead\nArmor Class 14\nHit Points 45 (6d8 + 18)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n15 (+2) 14 (+2) 16 (+3) 10 (+0) 13 (+1) 15 (+2)\nDamage Resistances necrotic; bludgeoning, piercing, and slashing from nonmagical attacks that aren\'t silvered\nDamage Immunities poison\nChallenge 3 (700 XP)');
  assert.deepEqual(typeof p === 'string' ? p : p.sheet.resist, ['necrotic', 'nonmagical bludgeoning', 'nonmagical piercing', 'nonmagical slashing']);
});

test('potions on others: give a potion to an unconscious ally next to you; it heals them', () => {
  const { table, q, ch, entry, log } = setup({ inventory: ['Potion of healing'] }, s => {
    s.characters.zib.sheet.hp.cur = 0;
    s.characters.zib.conditions = ['down'];
  });
  const e = entry('wen', 'act:feed');
  assert.deepEqual([e.target, e.ally, e.cost, e.rangeFt], ['token', true, 'action', 5]);
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'act:feed', targets: ['tw'] }).errorKey, 'err.feedSelf');
  q.push(2, 2); // 2d4+2 = 6
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:feed', targets: ['tz'] }).ok);
  assert.equal(ch('zib').sheet.hp.cur, 6);
  assert.ok(!ch('zib').conditions.includes('down'));
  assert.deepEqual(ch('wen').sheet.inventory, []);
  assert.match(log(), /Wen gives Zib a Potion of healing/);
  assert.equal(entry('wen', 'act:feed'), undefined, 'no potion left: no entry');
});
