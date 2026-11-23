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

test('conditions from maneuvers, buff spells and wild magic go through the immunity checks (stat block, auras)', () => {
  // Trip Attack on a kobold that can't be knocked prone: the failed save trips nothing, and the log says why
  const bm = fight('fighter', 3, { subclass: 'battle-master', choices: { 'combat-superiority': ['trip-attack', 'menacing-attack', 'riposte'] }, mut: s => void (s.library.kob.condImmune = ['prone']) });
  bm.use('feat:trip-attack');
  bm.use('w:0', [bm.foe.token]);
  assert.ok(!bm.ch(bm.foe.char).conditions.includes('prone'));
  assert.match(logText(bm), /Kobold can't be prone/);
  // Menacing Attack (frightened) on a kobold inside an Aura of Courage (its own, named on its sheet)
  const mn = fight('fighter', 3, { subclass: 'battle-master', choices: { 'combat-superiority': ['trip-attack', 'menacing-attack', 'riposte'] } });
  mn.ch(mn.foe.char).sheet.features = ['Aura of Courage'];
  mn.use('feat:menacing-attack');
  mn.use('w:0', [mn.foe.token]);
  assert.ok(!mn.ch(mn.foe.char).conditions.includes('menaced'));

  // a buff spell's condition on a creature immune to it
  const cl = fight('cleric', 1, { spells: ['Bless'], mut: s => void (s.library.kob.condImmune = ['blessed']) });
  assert.ok(cl.use('spell:bless', [cl.foe.token]).ok);
  assert.ok(!cl.ch(cl.foe.char).conditions.includes('blessed'));

  // wild magic 67-68: frightened, but Zib's Aura of Courage (named on its sheet) is right next to the sorcerer
  const so = fight('sorcerer', 1, { subclass: 'wild-magic', spells: ['Magic Missile'], mut: s => void (s.characters.zib.sheet.features = ['Aura of Courage']) });
  so.q.push(2, 1, 67); // dart, surge d20 = 1, d100 = 67
  assert.ok(so.use('spell:magic missile', [so.foe.token]).ok);
  assert.match(logText(so), /WILD MAGIC SURGE \(67\)/);
  assert.ok(!so.hero().conditions.includes('frightened'));
  assert.ok(!so.hero().resources?.['_t:frightened']);
});

test('fight-only conditions: Eldritch Strike\'s mark ends with the fight', () => {
  const f = fight('fighter', 10, { subclass: 'eldritch-knight' });
  f.use('w:0', [f.foe.token]);
  assert.ok(f.ch(f.foe.char).conditions.includes('eldritch-struck'));
  f.table.act(DM, { type: 'endCombat' });
  assert.ok(!f.ch(f.foe.char).conditions.includes('eldritch-struck'));
});
