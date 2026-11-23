// Magic item rules: attunement, set scores, charges and the d20 destroy rule, dawn recharge, extra damage,
// potions, spell scrolls, grantItem / ungrantItem and random magic stock (server/rules/items.ts, shared/magic.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rng } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { chargesLeft, itemFx } from '../shared/magic.ts';
import { ITEMS } from '../shared/items.ts';
import type { GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
/** d20s roll `d20` (one after another if a list), every other die rolls `low`. */
const dice = (d20: number | number[], low = 1): Rng => {
  const q = Array.isArray(d20) ? [...d20] : [d20];
  return sides => (sides === 20 ? (q.length > 1 ? q.shift()! : q[0]) : Math.min(sides, low));
};
function setup(rng: Rng = dice(15), edit?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.equip = {};
  s.characters.zib.sheet.equip = {};
  // Zib: a level-1 wizard (casts spells, slots for 1st level)
  Object.assign(s.characters.zib.sheet, { classId: 'wizard', cls: 'Wizard 1', spells: ['Fire Bolt', 'Magic Missile'], slots: [2] });
  s.library.wyrm = { id: 'wyrm', side: 'enemy', type: 'dragon', sheet: sheet('Wyrmling', { ac: 10, hp: { cur: 60, max: 60, temp: 0 } }) } as GameState['library'][string];
  s.library.ghoul = { id: 'ghoul', side: 'enemy', type: 'undead', sheet: sheet('Ghoul', { ac: 10, hp: { cur: 60, max: 60, temp: 0 } }) } as GameState['library'][string];
  edit?.(s);
  return createTable(s, { rng });
}
const ch = (t: { state: GameState }, id: string) => t.state.characters[id];
const ok = (r: { ok: boolean; error?: string }) => assert.ok(r.ok, r.error ?? '');
const place = (t: ReturnType<typeof setup>, lib: string, x: number, y: number) => {
  ok(t.act(DM, { type: 'placeToken', libraryId: lib, x, y }));
  const c = Object.values(t.state.characters).filter(c => c.libraryId === lib).pop()!;
  const tok = Object.values(t.state.scenes.s1.tokens).find(x => x.charId === c.id)!;
  return { c, tok };
};

test('attunement: needed for the effect, at most 3, class and caster limits, out of a fight, ends when the item leaves', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'cloak of protection', equip: true }));
  assert.equal(ch(t, 'wen').sheet.ac, 13, 'worn but not attuned: nothing');
  ok(t.act(P1, { type: 'attune', char: 'wen', item: 'Cloak of protection' }));
  assert.deepEqual([ch(t, 'wen').sheet.ac, itemFx(ch(t, 'wen')).save], [14, 1]);
  assert.equal(t.act(P1, { type: 'attune', char: 'wen', item: 'Cloak of protection' }).errorKey, 'err.alreadyAttuned');
  for (const it of ['Stone of good luck', 'Boots of the winterlands']) ok(t.act(DM, { type: 'grantItem', char: 'wen', item: it, attune: true }));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Ring of warmth' }));
  assert.equal(t.act(P1, { type: 'attune', char: 'wen', item: 'Ring of warmth' }).errorKey, 'err.attuneFull');
  // limits: Holy Avenger needs a paladin, a Wand of Fireballs a spellcaster
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Holy avenger' }));
  assert.equal(t.act(DM, { type: 'attune', char: 'zib', item: 'Holy avenger' }).errorKey, 'err.attuneClass');
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Wand of fireballs' }));
  ok(t.act(P1, { type: 'attune', char: 'wen', item: 'Cloak of protection', on: false }));
  assert.equal(ch(t, 'wen').sheet.ac, 13);
  assert.equal(t.act(P1, { type: 'attune', char: 'wen', item: 'Wand of fireballs' }).errorKey, 'err.attuneCaster');
  ok(t.act(DM, { type: 'startCombat' }));
  assert.equal(t.act(P1, { type: 'attune', char: 'wen', item: 'Cloak of protection' }).errorKey, 'err.attuneFight');
  ok(t.act(DM, { type: 'endCombat' }));
  // giving the stone away ends that attunement
  ok(t.act(P1, { type: 'giveItem', from: 'wen', to: 'zib', item: 'Stone of good luck' }));
  assert.deepEqual(ch(t, 'wen').sheet.attuned, ['Boots of the winterlands']);
});

test('set scores: Gauntlets of Ogre Power make STR 19, attacks and skills follow, and it all comes back off', () => {
  const t = setup(dice(15), s => Object.assign(s.characters.wen.sheet, { skills: { athletics: 2 }, attacks: [{ name: 'Longsword', bonus: 2, damage: '1d8 slashing' }] }));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Gauntlets of ogre power', equip: true, attune: true }));
  const w = ch(t, 'wen').sheet;
  assert.deepEqual([w.abilities.str, w.skills.athletics, w.attacks[0].bonus, w.attacks[0].damage], [19, 6, 6, '1d8+4 slashing']);
  // a Belt of Storm Giant Strength wins over the gauntlets; an Amulet of Health raises CON and max HP
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Belt of storm giant strength', attune: true }));
  assert.equal(ch(t, 'wen').sheet.abilities.str, 29);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Amulet of health', equip: true, attune: true }));
  assert.deepEqual([ch(t, 'wen').sheet.abilities.con, ch(t, 'wen').sheet.hp.max], [19, 13]);
  for (const it of ['Belt of storm giant strength', 'Gauntlets of ogre power', 'Amulet of health']) ok(t.act(DM, { type: 'ungrantItem', char: 'wen', item: it }));
  const b = ch(t, 'wen').sheet;
  assert.deepEqual([b.abilities.str, b.abilities.con, b.hp.max, b.skills.athletics, b.attacks[0].bonus, b.attacks[0].damage, b.itemFx], [10, 12, 10, 2, 2, '1d8 slashing', undefined]);
  // Headband of Intellect only helps a lower score; Ioun stones add +2 up to 20
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Ioun stone of agility', attune: true }));
  assert.equal(ch(t, 'zib').sheet.abilities.dex, 16);
});

test('charges: a Wand of Fireballs casts through the spell engine, upcasts for more charges, may crumble, recharges at dawn', () => {
  const t = setup(dice([15, 15, 15, 15, 1]));
  const { c: wyrm, tok } = place(t, 'wyrm', 6, 5);
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'wand of fireball', attune: true }));
  const e = hotbarOf(t.state, 'zib').entries.find(x => x.id === 'item:wand-of-fireballs|fireball')!;
  assert.ok(e && !e.disabled, 'on the bar');
  assert.deepEqual([e.uses, e.save?.dc, e.upcast?.slice(0, 2)], [{ left: 7, max: 7 }, 15, [3, 4]]);
  const hp = wyrm.sheet.hp.cur;
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-fireballs|fireball', at: [tok.x, tok.y] }));
  assert.ok(ch(t, wyrm.id).sheet.hp.cur < hp, 'the fireball hurt');
  assert.equal(chargesLeft(ch(t, 'zib'), ITEMS['wand-of-fireballs']), 6);
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-fireballs|fireball', at: [tok.x, tok.y], slot: 5 }));
  assert.equal(chargesLeft(ch(t, 'zib'), ITEMS['wand-of-fireballs']), 3, '5th level: 1 + 2 charges');
  assert.equal(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-fireballs|fireball', at: [tok.x, tok.y], slot: 9 }).ok, false);
  // the last charge: a 1 on the d20 destroys it (here every d20 is a 1)
  const t2 = setup(dice(1));
  const w2 = place(t2, 'wyrm', 6, 5);
  ok(t2.act(DM, { type: 'grantItem', char: 'zib', item: 'Wand of fireballs', attune: true, charges: 1 }));
  ok(t2.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-fireballs|fireball', at: [w2.tok.x, w2.tok.y] }));
  assert.ok(!ch(t2, 'zib').sheet.inventory.some(l => /wand of fireballs/i.test(l)), 'crumbled');
  assert.ok(!ch(t2, 'zib').sheet.attuned?.length);
});

test('charges: dawn brings back the regain dice, daily item spells come back, a long rest keeps used charges', () => {
  const t = setup(dice(15, 3));
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Wand of magic missiles', charges: 1 }));
  assert.equal(chargesLeft(ch(t, 'zib'), ITEMS['wand-of-magic-missiles']), 1);
  ch(t, 'zib').resources!['iday:circlet-of-blasting|scorching ray'] = 1;
  ok(t.act(DM, { type: 'rest', kind: 'long' }));
  assert.equal(chargesLeft(ch(t, 'zib'), ITEMS['wand-of-magic-missiles']), 5, '1 + 1d6+1 (3+1)');
  assert.equal(ch(t, 'zib').resources?.['iday:circlet-of-blasting|scorching ray'], undefined);
});

test('extra damage: Flame Tongue rider on the attack, Dragon Slayer against dragons, Holy Avenger radiant against undead, crit effects', () => {
  const t = setup(dice(15));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Flame tongue', equip: true, attune: true }));
  assert.ok(ch(t, 'wen').sheet.attacks.some(a => a.name === 'Flame tongue' && /plus 2d6 fire$/.test(a.damage)));
  ok(t.act(DM, { type: 'unequip', char: 'wen', slot: 'main' }));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Dragon slayer', equip: true }));
  const { c: wyrm, tok } = place(t, 'wyrm', 2, 2);
  const w = (n: string) => hotbarOf(t.state, 'wen').entries.find(e => e.kind === 'weapon' && e.name === n)!.id;
  ok(t.act(DM, { type: 'use', char: 'wen', action: w('Dragon slayer'), targets: [tok.id] }));
  // 1d8+1 with every die a 1 = 2, +3d6 against a dragon = 5
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 5);
  // Holy Avenger: a paladin's, +3 and 2d10 radiant against undead
  ok(t.act(DM, { type: 'unequip', char: 'wen', slot: 'main' }));
  ch(t, 'wen').sheet.classId = 'paladin';
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Holy avenger', equip: true, attune: true }));
  const g = place(t, 'ghoul', 1, 2);
  ok(t.act(DM, { type: 'use', char: 'wen', action: w('Holy avenger'), targets: [g.tok.id] }));
  assert.equal(60 - ch(t, g.c.id).sheet.hp.cur, 4 + 2, '1d8+3 = 4, 2d10 radiant = 2');
  // a Vicious Weapon adds 7 on a natural 20
  const t2 = setup(dice(20));
  ok(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Vicious weapon', equip: true }));
  const k = place(t2, 'wyrm', 2, 2);
  ok(t2.act(DM, { type: 'use', char: 'wen', action: hotbarOf(t2.state, 'wen').entries.find(e => e.name === 'Vicious weapon')!.id, targets: [k.tok.id] }));
  assert.equal(60 - ch(t2, k.c.id).sheet.hp.cur, 2 + 7, 'crit 2d8 = 2, +7');
});

test('defenses: resistance from an item halves damage, a Periapt blocks poison, Cloak of Displacement gives disadvantage', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Ring of resistance (fire)', equip: true, attune: true }));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Periapt of proof against poison', equip: true }));
  assert.deepEqual([itemFx(ch(t, 'wen')).resist, itemFx(ch(t, 'wen')).immune, itemFx(ch(t, 'wen')).condImmune], [['fire'], ['poison'], ['poisoned']]);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Cloak of displacement', equip: true, attune: true }));
  assert.equal(itemFx(ch(t, 'wen')).attackedDis, true);
});

test('potions: giant strength for an hour, resistance by name, speed, supreme healing, poison', () => {
  const t = setup(dice(5, 1));
  for (const p of ['Potion of fire giant strength', 'Potion of resistance (cold)', 'Potion of speed', 'Potion of supreme healing']) ok(t.act(DM, { type: 'grantItem', char: 'wen', item: p }));
  const drink = (key: string) => ok(t.act(DM, { type: 'use', char: 'wen', action: `item:${key}` }));
  drink('potion-fire-giant-strength');
  assert.equal(ch(t, 'wen').sheet.abilities.str, 25);
  drink('potion-resistance');
  assert.ok(itemFx(ch(t, 'wen')).resist?.includes('cold'));
  drink('potion-speed');
  assert.ok(ch(t, 'wen').conditions.includes('hasted'));
  ch(t, 'wen').sheet.hp.cur = 1;
  drink('potion-supreme-healing');
  assert.equal(ch(t, 'wen').sheet.hp.cur, 10, '10d4+20, capped at max');
  assert.ok(!ch(t, 'wen').sheet.inventory.length, 'all drunk');
  // a long rest ends the hour-long effects: STR back
  ok(t.act(DM, { type: 'rest', kind: 'long' }));
  assert.deepEqual([ch(t, 'wen').sheet.abilities.str, ch(t, 'wen').conditions.includes('setab:str:25')], [10, false]);
  // poison: 3d6 and a failed DC 13 CON save poisons
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Potion of poison' }));
  drink('potion-poison');
  assert.deepEqual([ch(t, 'wen').sheet.hp.cur, ch(t, 'wen').conditions.includes('poisoned')], [7, true]);
});

test('spell scrolls: on the class list, cast at its level with the scroll DC, a check above what you can cast, used up', () => {
  const t = setup(dice(2));
  const { tok } = place(t, 'wyrm', 6, 5);
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Spell scroll: Magic Missile' }));
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Spell scroll: Cure Wounds' }));
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Spell scroll: Fireball' }));
  const bar = hotbarOf(t.state, 'zib').entries.map(e => e.id);
  assert.ok(bar.includes('item:scroll|magic missile') && bar.includes('item:scroll|fireball'));
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:scroll|magic missile', targets: [tok.id] }));
  assert.equal(t.act(DM, { type: 'use', char: 'zib', action: 'item:scroll|cure wounds', targets: ['tz'] }).errorKey, 'err.scrollNotYours');
  // Fireball is 3rd level, Zib casts 1st: INT check DC 13 with a 2 fails, the scroll is lost
  const r = t.act(DM, { type: 'use', char: 'zib', action: 'item:scroll|fireball', at: [tok.x, tok.y] });
  ok(r);
  assert.deepEqual(ch(t, 'zib').sheet.inventory, ['Spell scroll: Cure Wounds']);
});

test('grantItem / ungrantItem: any item (loosely matched or custom), equipped, attuned, with charges; DM only', () => {
  const t = setup();
  assert.equal(t.act(P1, { type: 'grantItem', char: 'wen', item: 'Flame tongue' }).errorKey, 'err.notAllowed');
  const r = t.act(DM, { type: 'grantItem', char: 'zib', item: 'staff of power', equip: true, attune: true, charges: 12 });
  ok(r);
  const z = ch(t, 'zib');
  assert.deepEqual([z.sheet.inventory, z.sheet.equip?.main, z.sheet.attuned, chargesLeft(z, ITEMS['staff-of-power'])], [['Staff of power'], 'Staff of power', ['Staff of power'], 12]);
  assert.equal(z.sheet.ac, 13 + 2, 'Staff of Power: +2 AC');
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Grandma\'s lucky spoon', qty: 2 }));
  assert.deepEqual(ch(t, 'wen').sheet.inventory, ["Grandma's lucky spoon (2)"]);
  ok(t.act(DM, { type: 'ungrantItem', char: 'zib', item: 'Staff of power' }));
  assert.deepEqual([ch(t, 'zib').sheet.inventory, ch(t, 'zib').sheet.ac, ch(t, 'zib').sheet.attuned], [[], 13, undefined]);
});

test('shops: stock random magic items by rarity', () => {
  const t = setup();
  const r = t.act(DM, { type: 'shopCreate', name: 'Curios', addMagic: { rarity: 'uncommon', n: 4 } });
  ok(r);
  const sh = Object.values(t.state.shops!)[0];
  assert.equal(sh.stock.length, 4);
  assert.ok(sh.stock.every(x => ITEMS[Object.keys(ITEMS).find(k => ITEMS[k].name === x.item)!].rarity === 'uncommon'));
  assert.equal(t.act(DM, { type: 'shopUpdate', shop: sh.id, addMagic: { rarity: 'mythic' } }).ok, false);
});
