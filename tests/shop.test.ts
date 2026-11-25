// Shops, loot, items and equipment: shared/items.ts, shared/equip.ts, server/shop.ts, potions via `use`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixedRng } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { equipItem, equipOf, guessEquip } from '../shared/equip.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { addItem, coins, coinText, findItem, findLine, ITEM_LIST, parseLine, takeItem, weightOf } from '../shared/items.ts';
import type { Character, GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup(rolls = [3, 3, 3, 3]) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.gold = 20;
  return createTable(s, { rng: fixedRng(rolls) });
}
const wen = (t: { state: GameState }) => t.state.characters.wen;

test('items: lines, loose lookup, stacking, coins', () => {
  assert.deepEqual(parseLine('Potion of healing (3)'), { name: 'Potion of healing', n: 3 });
  assert.deepEqual(parseLine('3 vials of acid'), { name: 'vials of acid', n: 3 });
  assert.deepEqual(parseLine('Quarterstaff (slightly charred)'), { name: 'Quarterstaff (slightly charred)', n: 1 });
  assert.equal(findItem('Rusty longsword')?.def.key, 'longsword');
  assert.equal(findItem('Shortbow and 15 arrows')?.def.key, 'shortbow');
  assert.equal(findItem('Shield with a badly painted holy symbol')?.def.key, 'shield');
  assert.equal(findItem('Chain mail (dented)')?.def.key, 'chain-mail');
  assert.deepEqual([findItem('+1 Shield')?.def.key, findItem('+1 Shield')?.magic], ['shield', 1]);
  assert.equal(findItem('Heiltrank')?.def.key, 'potion-healing');
  const inv = ['Rope'];
  addItem(inv, 'Torch', 2);
  addItem(inv, 'Torch');
  assert.deepEqual(inv, ['Rope', 'Torch (3)']);
  assert.equal(findLine(inv, 'torch'), 1);
  assert.equal(takeItem(inv, 1, 5), false);
  assert.equal(takeItem(inv, 1, 3), true);
  assert.deepEqual(inv, ['Rope']);
  assert.deepEqual(coins(12.37), { gp: 12, sp: 3, cp: 7 });
  assert.equal(coinText(0.5), '5 sp');
  assert.equal(weightOf(['Chain mail', 'Torch (2)']), 57);
  // every item has en + de names and an icon name; keys are unique
  assert.equal(new Set(ITEM_LIST.map(d => d.key)).size, ITEM_LIST.length);
  for (const d of ITEM_LIST) assert.ok(d.name && d.de && d.ico && d.cost >= 0, d.key);
});

test('shops: created, opened, bought from and sold to; gold, stock and open checked; undoable', () => {
  const t = setup();
  assert.match(String(t.act(P1, { type: 'shopCreate', name: 'Nope' }).error), /DM/);
  const r = t.act(DM, { type: 'shopCreate', name: 'Bree Goods', keeper: 'Barliman', stock: [{ item: 'Potion of healing', qty: 2 }, 'Torch', { item: 'Lucky coin', qty: 1, price: 3 }], mult: 1.2 });
  assert.ok(r.ok, String(r.error));
  const id = (r.data as { id: string }).id;
  assert.equal(t.act(P1, { type: 'buy', shop: id, char: 'wen', item: 'torch' }).errorKey, 'err.shopClosed');
  assert.equal(viewFor(t.state, { role: 'player', id: 'p1' } as any).shops, undefined, 'closed shops stay hidden');
  t.act(DM, { type: 'shopOpen', shop: id });
  assert.ok(viewFor(t.state, { role: 'player', id: 'p1' } as any).shops?.[id]);
  // 50 gp x 1.2 = 60 gp: too much for 20 gp
  assert.equal(t.act(P1, { type: 'buy', shop: id, char: 'wen', item: 'potion' }).errorKey, 'err.noGold');
  assert.ok(t.act(P1, { type: 'buy', shop: id, char: 'wen', item: 'Torch', qty: 10 }).ok);
  assert.equal(wen(t).sheet.gold, 19.9); // 1 cp x 1.2 = 1 cp each (whole copper)
  assert.ok(wen(t).sheet.inventory.includes('Torch (10)'));
  assert.equal(t.act(P1, { type: 'buy', shop: id, char: 'wen', item: 'Lucky coin', qty: 2 }).errorKey, 'err.noStock');
  // selling: half the book value; unknown items aren't bought
  wen(t).sheet.inventory.push('Longsword', 'Weird pebble');
  assert.ok(t.act(P1, { type: 'sell', shop: id, char: 'wen', item: 'longsword' }).ok);
  assert.equal(wen(t).sheet.gold, 27.4);
  assert.ok(t.state.shops![id].stock.some(s => s.item === 'Longsword' && s.qty === 1));
  assert.equal(t.act(P1, { type: 'sell', shop: id, char: 'wen', item: 'pebble' }).errorKey, 'err.shopWontBuy');
  // open to Zib only: Wen is shut out
  t.act(DM, { type: 'shopOpen', shop: id, for: ['zib'] });
  assert.equal(t.act(P1, { type: 'buy', shop: id, char: 'wen', item: 'torch' }).errorKey, 'err.shopClosed');
  assert.equal(viewFor(t.state, { role: 'player', id: 'p1' } as any).shops, undefined);
  t.act(DM, { type: 'shopClose', shop: id });
  assert.equal(t.state.shops![id].open, false);
  assert.ok(t.state.log.some(e => e.key === 'log.buy'));
  // the DM undoes the close
  assert.ok(t.act(DM, { type: 'undo' }).ok);
  assert.equal(t.state.shops![id].open, true);
});

test('loot: piles, taking in range only, giving, gold, splitting', () => {
  const t = setup();
  const far = t.act(DM, { type: 'lootPile', x: 8, y: 6, name: 'Chest', items: ['Potion of healing x2', 'Gem'], gold: 12.5 });
  const pile = (far.data as { token: string }).token;
  assert.equal(t.act(P1, { type: 'takeItem', from: pile, to: 'wen', item: 'potion' }).errorKey, 'err.tooFarLoot');
  t.act(DM, { type: 'move', token: pile, x: 2, y: 2 }); // next to Wen at (1,1)
  assert.ok(t.act(P1, { type: 'takeItem', from: pile, to: 'wen', item: 'potion', qty: 2 }).ok);
  assert.ok(wen(t).sheet.inventory.includes('Potion of healing (2)'));
  assert.ok(t.act(P1, { type: 'takeGold', from: pile, to: 'wen' }).ok);
  assert.equal(wen(t).sheet.gold, 32.5);
  assert.equal(t.state.scenes.s1.tokens[pile].loot!.gold, 0);
  // players can't conjure items or take from each other
  assert.equal(t.act(P1, { type: 'giveItem', to: 'wen', item: 'Plate armor' }).errorKey, 'err.notAllowed');
  assert.equal(t.act(P1, { type: 'takeItem', from: 'zib', to: 'wen', item: 'x' }).errorKey, 'err.noPile');
  // give to a party member, then gold
  assert.ok(t.act(P1, { type: 'giveItem', from: 'wen', to: 'zib', item: 'potion' }).ok);
  assert.deepEqual(t.state.characters.zib.sheet.inventory, ['Potion of healing']);
  assert.equal(t.act(P1, { type: 'giveGold', from: 'wen', to: 'zib', amount: 100 }).errorKey, 'err.noGold');
  assert.ok(t.act(P1, { type: 'giveGold', from: 'wen', to: 'zib', amount: 2.5 }).ok);
  // split 10 gp 1 cp between two: 5 gp 1 cp and 5 gp
  assert.ok(t.act(DM, { type: 'splitGold', amount: 10.01 }).ok);
  assert.equal(wen(t).sheet.gold, 35.01);
  assert.equal(t.state.characters.zib.sheet.gold, 7.5);
  // drop: onto the pile next to Wen
  assert.ok(t.act(P1, { type: 'dropItem', char: 'wen', item: 'potion' }).ok);
  assert.ok(t.state.scenes.s1.tokens[pile].loot!.items.includes('Potion of healing'));
});

test('potions: drink from the bar (action, or bonus with the house rule) heals and uses one up', () => {
  const t = setup([3, 4]);
  const w = wen(t);
  w.sheet.hp.cur = 2;
  w.sheet.inventory.push('Potion of healing (2)');
  const e = hotbarOf(t.state, 'wen').entries.find(x => x.id === 'item:potion-healing');
  assert.equal(e?.cost, 'action');
  const r = t.act(P1, { type: 'use', char: 'wen', action: 'item:potion-healing' });
  assert.ok(r.ok, String(r.error));
  assert.equal(w.sheet.hp.cur, 10); // 3 + 4 + 2 = 9, capped at 10
  assert.ok(w.sheet.inventory.includes('Potion of healing'));
  t.act(DM, { type: 'settings', patch: { potionBonus: true } });
  assert.equal(hotbarOf(t.state, 'wen').entries.find(x => x.id === 'item:potion-healing')?.cost, 'bonus');
});

const pcWith = (o: Parameters<typeof sheet>[1]): Character => ({ id: 'x', kind: 'pc', side: 'party', conditions: [], sheet: sheet('X', o) });

test('equipment: guessed from the sheet without changing numbers, then AC and attacks follow the doll', () => {
  // Wen from the campaign: leather armor, shortsword, shortbow; AC 14, DEX 16
  const c = pcWith({
    abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, ac: 14, classId: 'rogue',
    attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }, { name: 'Shortbow', bonus: 5, damage: '1d6+3 piercing', range: '80/320 ft' }],
    inventory: ['Leather armor', 'Shortsword', 'Shortbow and 15 arrows', 'Dagger (2)', 'Shield'],
  });
  assert.deepEqual(guessEquip(c.sheet), { body: 'Leather armor', off: 'Shield', main: 'Shortsword', ranged: 'Shortbow and 15 arrows' });
  // shield off: AC -2; the shortsword's attack is stashed and comes back unchanged
  assert.equal(equipItem(c, 'off'), undefined);
  assert.equal(c.sheet.ac, 12);
  assert.equal(equipItem(c, 'main', 'Dagger (2)'), undefined);
  assert.deepEqual(c.sheet.attacks.map(a => a.name), ['Shortbow', 'Dagger']);
  assert.equal(c.sheet.attacks[1].range, 'thrown 20/60 ft');
  assert.equal(equipItem(c, 'main', 'Shortsword'), undefined);
  assert.deepEqual(c.sheet.attacks.find(a => a.name === 'Shortsword'), { name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' });
  // a dagger in the off hand: a bonus-action attack without the DEX bonus on damage
  assert.equal(equipItem(c, 'off', 'Dagger'), undefined);
  const off = c.sheet.attacks.find(a => a.hand === 'off')!;
  assert.deepEqual([off.name, off.damage], ['Dagger', '1d4 piercing']);
  // chain mail instead of leather: 16 instead of 11 + 3 (AC 12 -> 14); too weak (STR 10 < 13): speed -10
  c.sheet.inventory.push('Chain mail');
  assert.equal(equipItem(c, undefined, 'chain mail'), undefined);
  assert.deepEqual([c.sheet.ac, c.sheet.speed, equipOf(c.sheet).body], [14, 20, 'Chain mail']);
  // a longsword can't go in the off hand; a greataxe empties it
  c.sheet.inventory.push('Longsword', 'Greataxe');
  assert.equal(equipItem(c, 'off', 'Longsword'), 'err.cantEquip');
  assert.equal(equipItem(c, 'main', 'Greataxe'), undefined);
  assert.equal(equipOf(c.sheet).off, undefined);
  assert.equal(c.sheet.attacks.filter(a => a.hand === 'off').length, 0);
});

test('equip/unequip actions: own character only, the bag losing an item takes it off', () => {
  const t = setup();
  wen(t).sheet.inventory.push('Shortsword', 'Shield');
  wen(t).sheet.ac = 15; // fixture: AC 13 + shield
  const w = { get sheet() { return wen(t).sheet; } }; // a refused action restores a copy of the state
  assert.equal(t.act({ role: 'player', id: 'p2' } as any, { type: 'equip', char: 'wen', item: 'Shield' }).errorKey, 'err.notYourChar');
  assert.ok(t.act(P1, { type: 'unequip', char: 'wen', slot: 'off' }).ok);
  assert.equal(w.sheet.ac, 13);
  assert.ok(t.act(P1, { type: 'equip', char: 'wen', item: 'Shield', slot: 'off' }).ok);
  assert.equal(w.sheet.ac, 15);
  assert.equal(t.act(P1, { type: 'equip', char: 'wen', item: 'Shield', slot: 'head' }).errorKey, 'err.cantEquip');
  // giving the shield away takes it off
  assert.ok(t.act(P1, { type: 'giveItem', from: 'wen', to: 'zib', item: 'Shield' }).ok);
  assert.equal(w.sheet.ac, 13);
  assert.equal(equipOf(w.sheet).off, undefined);
});

test("the DM runs a player's bag and doll (the DM's Inventory window): equip, unequip, give, drop", () => {
  const t = setup();
  wen(t).sheet.inventory.push('Shortsword', 'Shield', 'Rope');
  wen(t).sheet.ac = 15;
  const w = { get sheet() { return wen(t).sheet; } };
  assert.ok(t.act(DM, { type: 'unequip', char: 'wen', slot: 'off' }).ok);
  assert.equal(w.sheet.ac, 13);
  assert.ok(t.act(DM, { type: 'equip', char: 'wen', item: 'Shield', slot: 'off' }).ok);
  assert.equal(w.sheet.ac, 15);
  assert.ok(t.act(DM, { type: 'giveItem', from: 'wen', to: 'zib', item: 'Rope' }).ok);
  assert.ok(!w.sheet.inventory.some(l => l.startsWith('Rope')));
  assert.ok(t.act(DM, { type: 'dropItem', char: 'wen', item: 'Shortsword' }).ok);
  assert.ok(!w.sheet.inventory.some(l => l.startsWith('Shortsword')));
});

test('equipment: the campaign PCs keep their numbers when their equipment is guessed', () => {
  const camp = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'campaigns', 'guild-of-last-resort', 'campaign.json'), 'utf8'));
  for (const ch of Object.values(camp.characters as Record<string, Character>).filter(c => c.kind === 'pc')) {
    const c = structuredClone(ch);
    const eq = guessEquip(c.sheet);
    const before = JSON.stringify([c.sheet.ac, c.sheet.speed, c.sheet.attacks]);
    // taking a slot off and putting it back gives the same sheet
    for (const slot of Object.keys(eq) as (keyof typeof eq)[]) {
      assert.equal(equipItem(c, slot), undefined, `${c.sheet.name} ${slot}`);
      assert.equal(equipItem(c, slot, eq[slot]), undefined, `${c.sheet.name} ${slot} back`);
    }
    assert.equal(JSON.stringify([c.sheet.ac, c.sheet.speed, c.sheet.attacks.slice().sort((a, b) => a.name.localeCompare(b.name))]), JSON.stringify(JSON.parse(before).map((x: unknown, i: number) => (i === 2 ? (x as { name: string }[]).slice().sort((a, b) => a.name.localeCompare(b.name)) : x))), c.sheet.name);
  }
});

test('loot: a pile that is taken empty (last item and coin) leaves the map', () => {
  const t = setup();
  const pile = (t.act(DM, { type: 'lootPile', x: 2, y: 2, name: 'Pouch', items: ['Gem'], gold: 1 }).data as { token: string }).token;
  assert.ok(t.act(P1, { type: 'takeItem', from: pile, to: 'wen', item: 'gem' }).ok);
  assert.ok(t.state.scenes.s1.tokens[pile], 'coin still in it');
  assert.ok(t.act(P1, { type: 'takeGold', from: pile, to: 'wen' }).ok);
  assert.equal(t.state.scenes.s1.tokens[pile], undefined, 'empty: gone');
  // an empty chest the DM places stays until something is taken out of it
  const chest = (t.act(DM, { type: 'lootPile', x: 3, y: 2, name: 'Empty chest' }).data as { token: string }).token;
  assert.ok(t.state.scenes.s1.tokens[chest]);
});
