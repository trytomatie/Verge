import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconFor, snake, throwIconFor } from '../client/src/icons.ts';
import ui from '../assets/ui/elements.json' with { type: 'json' };
import type { HotbarEntry } from '../shared/rules-api.ts';

const have = (id: string) => id in (ui as { elements: Record<string, unknown> }).elements;
const entry = (name: string, kind: HotbarEntry['kind']) => ({ name, kind }) as HotbarEntry;

test('spell icon ids: icon_<snake case name>', () => {
  assert.equal(snake('Ray of Frost'), 'ray_of_frost');
  assert.equal(snake("Hunter's Mark"), 'hunter_s_mark');
  assert.equal(snake('Protection from Evil and Good'), 'protection_from_evil_and_good');
  assert.equal(snake(' Fire Bolt '), 'fire_bolt');
});

test('icons: a spell uses its own icon when drawn, else the name list, else a borrowed one', () => {
  assert.equal(iconFor(entry('Fire Bolt', 'spell')).src, '/assets/ui/1x/icon_fire_bolt.png');
  const hm = iconFor(entry("Hunter's Mark", 'spell'));
  assert.equal(hm.src, have('icon_hunter_s_mark') ? '/assets/ui/1x/icon_hunter_s_mark.png' : '/assets/icons/spellbook.png');
  assert.equal(iconFor(entry('Longsword', 'weapon')).src, '/assets/ui/1x/icon_longsword.png');
  assert.equal(iconFor(entry('Throw', 'action')).src, `/assets/ui/1x/icon_${have('icon_throw') ? 'throw' : 'dagger'}.png`);
});

test('throwables: flask, rock, torch and oil get our icons when drawn', () => {
  for (const [icon, ours] of [['poison_vial', 'flask'], ['oil_flask', 'oil'], ['torch', 'torch'], ['gem', 'rock']]) {
    const src = throwIconFor({ name: 'x', icon }).src;
    assert.equal(src, have(`icon_${ours}`) ? `/assets/ui/1x/icon_${ours}.png` : `/assets/icons/${icon}.png`, icon);
  }
  assert.equal(throwIconFor({ name: 'Dagger' }).src, '/assets/ui/1x/icon_dagger.png');
});
