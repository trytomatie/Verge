// Engine pieces the class modules share: save DCs passed to saveRoll (so `saved` hooks like Indomitable see
// them), conditions put on with a ctx (immunities and auras apply), fight-only conditions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, fight } from './helper.ts';

type Fight = ReturnType<typeof fight>;
const logText = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
/** The kobold gets Indomitable (a feature named on its sheet): a failed save with a known DC is rerolled. */
const indomitableFoe = (f: Fight) => (f.ch(f.foe.char).sheet.features = ['Indomitable']);

test('class save rolls pass their DC: Indomitable rerolls them (Stunning Strike, Intimidating Presence, Hypnotic Gaze)', () => {
  // default dice roll the middle of the die: the kobold's saves come up 10 and fail
  const monk = fight('monk', 5, { abilities: { wis: 16 } });
  indomitableFoe(monk);
  monk.use('feat:stunning-strike');
  monk.use('w:0', [monk.foe.token]);
  assert.match(logText(monk), /Indomitable: rerolls the CON save/);

  const barb = fight('barbarian', 10, { subclass: 'berserker' });
  indomitableFoe(barb);
  barb.use('feat:intimidating-presence', [barb.foe.token]);
  assert.match(logText(barb), /Indomitable: rerolls the WIS save/);

  const wiz = fight('wizard', 2, { subclass: 'enchantment' });
  indomitableFoe(wiz);
  wiz.use('feat:hypnotic-gaze', [wiz.foe.token]);
  assert.match(logText(wiz), /Indomitable: rerolls the WIS save/);
});

test('fight-only conditions: Eldritch Strike\'s mark ends with the fight', () => {
  const f = fight('fighter', 10, { subclass: 'eldritch-knight' });
  f.use('w:0', [f.foe.token]);
  assert.ok(f.ch(f.foe.char).conditions.includes('eldritch-struck'));
  f.table.act(DM, { type: 'endCombat' });
  assert.ok(!f.ch(f.foe.char).conditions.includes('eldritch-struck'));
});
