import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchIcons } from '../client/src/iconKeywords.ts';
import ui from '../assets/ui/elements.json' with { type: 'json' };

const ALL = Object.keys((ui as { elements: Record<string, unknown> }).elements).filter(k => k.startsWith('icon_'));

test('icon search: category words find related icons', () => {
  const sword = searchIcons(ALL, 'sword');
  for (const id of ['icon_lib_weapon_katana', 'icon_item_scimitar_of_speed', 'icon_longsword', 'icon_lib_weapon_cutlass']) assert.ok(sword.includes(id), id);
  assert.ok(searchIcons(ALL, 'bow').includes('icon_crossbow'));
  const potion = searchIcons(ALL, 'potion');
  assert.ok(potion.includes('icon_flask') && potion.includes('icon_item_poison_vial'));
  assert.ok(searchIcons(ALL, 'fire').includes('icon_sacred_flame'));
});

test('icon search: plain words still match ids, all words must match, empty shows all', () => {
  assert.deepEqual(searchIcons(['icon_a_b', 'icon_lib_food_meat_leg'], 'meat leg'), ['icon_lib_food_meat_leg']);
  assert.equal(searchIcons(ALL, '').length, ALL.length);
  assert.ok(!searchIcons(ALL, 'ring').includes('icon_warding_flare'));
});
