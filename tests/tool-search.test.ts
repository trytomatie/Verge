import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolMatches } from '../client/src/dm/toolKeywords.ts';

test('DM tool search: label, tooltip and keywords in both languages; every word must match', () => {
  assert.ok(toolMatches('', 'wall', 'Walls', ''));
  assert.ok(toolMatches('fog', 'reveal', 'Reveal', 'Paint to uncover'));
  assert.ok(toolMatches('nebel', 'fogAll', 'Fog all', ''));
  assert.ok(toolMatches('table', 'low', 'Furniture', ''));
  assert.ok(toolMatches('initiative', 'startFight', 'Start fight', ''));
  assert.ok(toolMatches('sound door', 'sfx:door', 'Door', ''));
  assert.ok(toolMatches('goblin', 'npc:goblin', 'Goblin', ''));
  assert.ok(toolMatches('LONG rest', 'longRest', 'Long rest', ''));
  assert.ok(!toolMatches('fog door', 'sfx:door', 'Door', ''));
  assert.ok(!toolMatches('music', 'wall', 'Walls', ''));
});
