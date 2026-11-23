// Magic items (shared/magic/data.ts expanded by shared/items.ts): data, lookup and equipping.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { equipItem, equipOf, slotFor } from '../shared/equip.ts';
import { findItem, ITEM_LIST, ITEMS, RARITY_COST } from '../shared/items.ts';
import { RARITIES } from '../shared/magic/data.ts';
import { ALL_SPELLS } from '../shared/spells/index.ts';
import type { Character } from '../shared/types.ts';
import { sheet } from './fixture.ts';

const MAGIC = ITEM_LIST.filter(d => d.rarity);
const pc = (inv: string[]): Character => ({ id: 'x', kind: 'pc', side: 'party', sheet: sheet('X', { inventory: inv, equip: {} }), conditions: [] });

test('magic items: every DMG and Xanathar common item, with rarity, names, price and an icon id', () => {
  assert.ok(MAGIC.length >= 370, `${MAGIC.length} magic items`);
  for (const r of RARITIES) assert.ok(MAGIC.some(d => d.rarity === r), r);
  assert.equal(new Set(ITEM_LIST.map(d => d.key)).size, ITEM_LIST.length, 'keys are unique');
  for (const d of MAGIC) {
    assert.ok(d.name && d.de, d.key);
    if (d.heal && !d.potion) continue; // the PHB healing potions keep their potion_healing icon
    assert.equal(d.ico, d.key.replace(/-/g, '_'), `${d.key}: icon id icon_item_${d.ico}`);
    assert.ok(d.ico2, `${d.key}: a fallback icon`);
    assert.ok(d.cost >= 0 && (d.rarity === 'artifact' || d.cost > 0), d.key);
    for (const s of d.spells || []) assert.ok(ALL_SPELLS[s.key], `${d.key}: spell ${s.key}`);
  }
  assert.equal(ITEMS['flame-tongue'].cost, RARITY_COST.rare);
  assert.equal(ITEMS['potion-heroism'].cost, RARITY_COST.rare / 2); // consumables at half price
  assert.equal(ITEMS['spell-scroll-3'].scroll, 3);
});

test('magic items: found by name (also with a +N name), weapons and armor copy their base', () => {
  for (const d of ITEM_LIST) assert.equal(findItem(d.name)?.def.key, d.key, d.name);
  assert.deepEqual([findItem('Flame tongue')!.def.dmg, findItem('Flame tongue')!.def.cat], ['1d8 slashing', 'martial']);
  assert.deepEqual([findItem('Weapon +2')!.def.key, findItem('Weapon +2')!.magic], ['weapon-2', 2]);
  assert.deepEqual([findItem('Holy avenger')!.magic, findItem('Dwarven plate')!.def.ac], [3, 18]);
  assert.deepEqual([findItem('Longsword +1')!.def.key, findItem('Longsword +1')!.magic], ['longsword', 1]); // generic +N stays
  assert.equal(ITEMS['mithral-armor'].stealth, undefined);
  assert.equal(findItem('Ring of resistance (fire)')!.def.key, 'ring-of-resistance');
});

test('magic items: every item that can be worn or held equips and comes off again without errors', () => {
  for (const d of MAGIC) {
    const c = pc([d.name]);
    const slot = slotFor(equipOf(c.sheet), d);
    if (!slot) continue; // carried items (wands, Ioun stones, bags) work from the bag
    const ac = c.sheet.ac;
    assert.equal(equipItem(c, slot, d.name), undefined, d.key);
    assert.equal(equipOf(c.sheet)[slot], d.name, d.key);
    assert.equal(equipItem(c, slot), undefined, d.key);
    assert.equal(c.sheet.ac, ac, `${d.key}: AC back`);
  }
});
