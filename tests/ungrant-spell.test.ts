// The DM's grantSpell / ungrantSpell actions (what the "Grant spell…" picker and the card's remove button send).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { innateOf } from '../shared/spells.ts';
import { makeState } from './fixture.ts';
import { DM, P1, heroSheet } from './classes/helper.ts';

function table() {
  const s = makeState();
  s.characters.wen.sheet = { ...heroSheet('cleric', 3), name: 'Wen' };
  s.characters.zib.sheet = { ...heroSheet('rogue', 1), name: 'Zib' };
  return createTable(s, { rng: () => 0.5 });
}

test('grantSpell then ungrantSpell: slot grants leave the spell list, innate grants the bar', () => {
  const tb = table();
  const wen = () => tb.state.characters.wen, zib = () => tb.state.characters.zib;

  assert.ok(tb.act(DM, { type: 'grantSpell', char: 'wen', spell: 'misty step' }).ok);
  assert.ok(wen().sheet.spells.includes('Misty Step'));
  assert.deepEqual(wen().sheet.granted, [{ key: 'misty step' }]);

  assert.ok(tb.act(DM, { type: 'grantSpell', char: 'zib', spell: 'shield of faith', per: 2 }).ok);
  assert.equal(innateOf(zib().sheet, 'shield of faith'), 2);
  assert.ok(buildEntries(zib()).some(e => e.id === 'spell:shield of faith'));
  assert.ok(tb.act(DM, { type: 'grantSpell', char: 'zib', spell: 'light', per: 0 }).ok);

  // players can't take spells away, unknown grants are refused
  assert.equal(tb.act(P1, { type: 'ungrantSpell', char: 'wen', spell: 'misty step' }).errorKey, 'err.notAllowed');
  assert.equal(tb.act(DM, { type: 'ungrantSpell', char: 'wen', spell: 'fireball' }).errorKey, 'err.cc.notGranted');

  assert.ok(tb.act(DM, { type: 'ungrantSpell', char: 'wen', spell: 'misty step' }).ok);
  assert.ok(!wen().sheet.spells.includes('Misty Step'));
  assert.equal(wen().sheet.granted, undefined);
  assert.ok(!buildEntries(wen()).some(e => e.id === 'spell:misty step'));

  assert.ok(tb.act(DM, { type: 'ungrantSpell', char: 'zib', spell: 'Shield of Faith' }).ok); // names work as well as keys
  assert.equal(innateOf(zib().sheet, 'shield of faith'), undefined);
  assert.ok(!buildEntries(zib()).some(e => e.id === 'spell:shield of faith'));
  assert.deepEqual(zib().sheet.granted, [{ key: 'light', per: 0 }]);
  assert.match(tb.state.log.at(-1)!.text || '', /Zib loses Shield of Faith/i);
});
