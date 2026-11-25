// A fight started from a hand-picked list (the AI's start_combat) also brings what the listed creatures own: a familiar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import type { Character } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;

test('start_combat with a list adds the listed creatures\' familiars (visible, alive); others stay out', () => {
  const s = makeState();
  s.characters.raven = { id: 'raven', kind: 'npc', side: 'party', sheet: sheet('Raven', { hp: { cur: 1, max: 1, temp: 0 } }), conditions: [], owner: 'wen' } as Character;
  s.characters.cat = { id: 'cat', kind: 'npc', side: 'party', sheet: sheet('Cat', { hp: { cur: 1, max: 1, temp: 0 } }), conditions: [], owner: 'zib' } as Character;
  s.scenes.s1.tokens.tr = { id: 'tr', charId: 'raven', x: 3, y: 3, size: 1 };
  s.scenes.s1.tokens.tc = { id: 'tc', charId: 'cat', x: 4, y: 3, size: 1 };
  const t = createTable(s);
  assert.ok(t.act(DM, { type: 'startCombat', tokens: ['tw'] }).ok);
  const ids = t.state.combat!.order.map(o => o.tokenId).sort();
  assert.deepEqual(ids, ['tr', 'tw'], "Wen's raven comes along; Zib's cat doesn't (Zib isn't in the list)");
});
