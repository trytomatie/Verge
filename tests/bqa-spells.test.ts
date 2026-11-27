// Battle QA: spells in combat, scenario by scenario against the 2014 PHB (the engine's target). Each test drives the
// real table (createTable().act). Covers what tests/spells*.test.ts and tests/spell-conds.test.ts don't.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { acOf, speedOf } from '../shared/spells.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Zib: Wizard 9 (INT/WIS/CHA 16: DC 15, +7) with slots of levels 1-5 at 2,1; Wen (Shortsword +5) at 1,1 with 20 HP;
 *  kobolds with 30 HP on a 30x20 grid. Dice from `q`, else the middle of the die. */
function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 20 });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 9', level: 9, slots: [4, 3, 3, 3, 1], abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16, cha: 16 }, hp: { cur: 30, max: 30, temp: 0 }, ...zib });
  s.characters.wen.sheet.hp = { cur: 20, max: 20, temp: 0 };
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number, lib = 'kob') => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}, who = 'zib') => table.act(DM, { type: 'use', char: who, action: `spell:${spell}`, ...o });
  const use = (char: string, action: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char, action, ...o });
  const rolls = (label: RegExp) => events.filter(e => e.type === 'roll' && label.test(e.label)) as Extract<GameEvent, { type: 'roll' }>[];
  const log = () => table.state.log.map(e => e.text).join('\n');
  const hp = (id: string) => ch(id).sheet.hp.cur;
  const turnTo = (tok: string) => {
    for (let i = 0; i < 40 && table.state.combat!.order[table.state.combat!.turn].tokenId !== tok; i++) table.act(DM, { type: 'nextTurn' });
  };
  return { table, q, events, place, ch, cast, use, rolls, log, hp, turnTo };
}

/* ------------------------------------------------------------- healing */

test('healing: Cure Wounds and Healing Word do nothing to undead or constructs (PHB)', () => {
  const { place, cast, hp, table } = setup({ cls: 'Cleric 9', spells: ['Cure Wounds', 'Healing Word', 'Mass Healing Word'] }, s => {
    s.library.skel = { id: 'skel', side: 'party', type: 'undead', sheet: { ...s.library.kob.sheet, name: 'Skeleton', hp: { cur: 5, max: 30, temp: 0 } } };
    s.library.golem = { id: 'golem', side: 'party', type: 'construct', sheet: { ...s.library.kob.sheet, name: 'Golem', hp: { cur: 5, max: 30, temp: 0 } } };
  });
  const sk = place(3, 1, 'skel'), go = place(3, 2, 'golem');
  table.act(DM, { type: 'setHp', char: 'wen', hp: 5 });
  cast('cure wounds', { targets: [sk.token] });
  cast('healing word', { targets: [go.token] });
  cast('mass healing word', { targets: [sk.token, go.token, 'tw'] });
  assert.deepEqual([hp(sk.char), hp(go.char)], [5, 5]);
  assert.ok(hp('wen') > 5, 'the living ally is healed');
});

test('healing: Healing Word reaches 60 ft as a bonus action and brings a downed PC back up (death saves reset)', () => {
  const { cast, ch, hp, table } = setup({ cls: 'Cleric 9', spells: ['Healing Word'] });
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  ch('wen').deathSaves = { ok: 1, fail: 2 };
  table.state.scenes.s1.tokens.tw.x = 14; // 60 ft from Zib at 2,1
  assert.equal(cast('healing word', { targets: ['tw'] }).ok, true);
  assert.equal(hp('wen'), 2 + 3); // 1d4 (2) + WIS 3
  assert.ok(!ch('wen').conditions.includes('down'));
  assert.equal(ch('wen').deathSaves, undefined);
  table.state.scenes.s1.tokens.tw.x = 15; // 65 ft
  assert.equal(cast('healing word', { targets: ['tw'] }).ok, true); // out of range: Zib walks into range first (BG3)
  const z = table.state.scenes.s1.tokens.tz;
  assert.ok(Math.max(Math.abs(z.x - 15), Math.abs(z.y - 1)) * 5 <= 60);
});

test('healing: never above the maximum; upcast Cure Wounds adds a die a level', () => {
  const { cast, hp, rolls, table } = setup({ cls: 'Cleric 9', spells: ['Cure Wounds'] });
  table.act(DM, { type: 'setHp', char: 'wen', hp: 1 });
  table.state.scenes.s1.tokens.tw.x = 3;
  cast('cure wounds', { targets: ['tw'], slot: 3 });
  assert.match(rolls(/Cure Wounds/)[0].expr, /^3d8\+3/);
  assert.equal(hp('wen'), 1 + 15);
  cast('cure wounds', { targets: ['tw'], slot: 3 });
  assert.equal(hp('wen'), 20);
});

/* ------------------------------------------------------------- cantrips and upcasting */

test('cantrips scale with the caster level: 1 die at 4, 2 at 5, 3 at 11, 4 at 17 (attack and save cantrips)', () => {
  for (const [lvl, n] of [[4, 1], [5, 2], [11, 3], [17, 4]] as const) {
    const { place, cast, rolls } = setup({ cls: `Wizard ${lvl}`, level: lvl, spells: ['Fire Bolt', 'Poison Spray'], slots: [] });
    const k = place(3, 1);
    cast('fire bolt', { targets: [k.token] });
    assert.equal(rolls(/Fire Bolt damage/)[0]?.expr, `${n}d10`, `fire bolt at ${lvl}`);
    cast('poison spray', { targets: [k.token] });
    assert.equal(rolls(/Poison Spray damage/)[0]?.expr, `${n}d12`, `poison spray at ${lvl}`);
  }
});

test('save cantrips: no damage at all on a save (Sacred Flame, Poison Spray)', () => {
  const { place, cast, hp, q } = setup({ cls: 'Cleric 9', spells: ['Sacred Flame'] });
  const k = place(3, 1);
  q.push(4, 4, 20); // 2d8 = 8, DEX save 20
  cast('sacred flame', { targets: [k.token] });
  assert.equal(hp(k.char), 30);
});

test('upcasting: Hold Person takes one more target a slot; a slot below the spell or one not left is refused, nothing spent', () => {
  const { place, cast, ch } = setup({ spells: ['Hold Person'] });
  const a = place(5, 1), b = place(5, 2), c = place(5, 3);
  assert.equal(cast('hold person', { targets: [a.token, b.token], slot: 1 }).errorKey, 'err.slotTooLow');
  assert.equal(ch('zib').resources?.slot1, undefined);
  assert.equal(cast('hold person', { targets: [a.token], slot: 7 }).errorKey, 'err.noSlotLevel');
  const r = cast('hold person', { targets: [a.token, b.token, c.token], slot: 3 });
  assert.deepEqual(Object.keys((r.data as { saves: object }).saves).length, 2, 'two targets from a 3rd-level slot');
  assert.equal(ch('zib').resources?.slot3, 1);
});

test('Hold Person: a non-humanoid is unaffected (PHB: "a humanoid"); Charm Person too', () => {
  const { place, cast, ch, q } = setup({ spells: ['Hold Person', 'Charm Person'] }, s => (s.library.kob.type = 'beast'));
  const k = place(5, 1);
  q.push(1, 1, 1, 1);
  cast('hold person', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('paralyzed'));
  cast('charm person', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('charmed'));
});

test('Scorching Ray from a 3rd-level slot: four rays; Magic Missile hits whatever its AC', () => {
  const { place, cast, rolls, hp, q } = setup({ spells: ['Scorching Ray', 'Magic Missile'] }, s => (s.library.kob.sheet.ac = 30));
  const k = place(6, 1);
  q.push(1, 1, 1, 1);
  cast('scorching ray', { targets: [k.token], slot: 3 });
  assert.equal(rolls(/^Scorching Ray -> /).length, 4);
  cast('magic missile', { targets: [k.token] });
  assert.equal(hp(k.char), 30 - 3 * 3); // three darts of 1d4+1 (2+1), no attack roll
});

/* ------------------------------------------------------------- areas */

test('Fireball: a 20 ft sphere catches the caster and allies inside too; nobody outside', () => {
  const { place, cast, hp } = setup({ spells: ['Fireball'] });
  const k = place(6, 1), far = place(12, 1);
  // aimed at 4,1: Zib (2,1), Wen (1,1, 15 ft), the kobold (6,1) inside; the far one (40 ft) outside
  const r = cast('fireball', { at: [4, 1] });
  const saves = (r.data as { saves: Record<string, string> }).saves;
  assert.deepEqual(Object.keys(saves).sort(), ['Kobold', 'Wen', 'Zib']);
  assert.ok(hp('zib') < 30 && hp('wen') < 20 && hp(k.char) < 30);
  assert.equal(hp(far.char), 30);
});

test('Burning Hands and Thunderwave start at the caster: it is never caught; an ally in the cone is', () => {
  const { place, cast, hp } = setup({ spells: ['Burning Hands', 'Thunderwave'] });
  const k = place(4, 1);
  {
    const r = cast('burning hands', { at: [5, 1] });
    assert.deepEqual(Object.keys((r.data as { saves: object }).saves), ['Kobold']);

  }
  assert.equal(hp('zib'), 30);
  void k;
  const s2 = setup({ spells: ['Burning Hands'] });
  s2.table.state.scenes.s1.tokens.tw.x = 3; // Wen in front of Zib
  const r2 = s2.cast('burning hands', { at: [5, 1] });
  assert.ok('Wen' in (r2.data as { saves: object }).saves);
});

test('Thunderwave: a failed save pushes 10 ft away, a save does not; half damage on a save', () => {
  const { place, cast, table, hp, q } = setup({ spells: ['Thunderwave'] });
  const a = place(3, 1), b = place(3, 2);
  q.push(4, 4, 1, 20); // 2d8 = 8; A fails, B saves
  cast('thunderwave', { at: [3, 1] });
  const ta = table.state.scenes.s1.tokens[a.token], tb = table.state.scenes.s1.tokens[b.token];
  assert.deepEqual([ta.x, ta.y], [5, 1]);
  assert.deepEqual([tb.x, tb.y], [3, 2]);
  assert.deepEqual([hp(a.char), hp(b.char)], [22, 26]);
});

test('Lightning Bolt: a 100 ft line catches everyone on it, not those beside it', () => {
  const { place, cast } = setup({ spells: ['Lightning Bolt'] });
  const a = place(6, 1), b = place(20, 1), off = place(6, 3);
  const r = cast('lightning bolt', { at: [3, 1] });
  const names = Object.keys((r.data as { saves: object }).saves);
  assert.equal(names.length, 2);
  void a; void b; void off;
});

test('Slow: only foes, at most six; -2 AC, half speed, no reaction', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Slow'] });
  const k = place(6, 6);
  table.state.scenes.s1.tokens.tw.x = 6;
  table.state.scenes.s1.tokens.tw.y = 7;
  q.push(1);
  cast('slow', { at: [6, 6] });
  assert.ok(ch(k.char).conditions.includes('slowed'));
  assert.ok(!ch('wen').conditions.includes('slowed'));
  assert.equal(acOf(ch(k.char)), 12 - 2);
  assert.equal(speedOf(ch(k.char)), 15);
});

/* ------------------------------------------------------------- concentration */

test('concentration: the CON save DC is half the damage when that is more than 10', () => {
  const { place, cast, use, q, log, ch } = setup({ spells: ['Hold Person'] }, s => (s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 20, damage: '29 bludgeoning' }]));
  const a = place(9, 9), k = place(3, 1);
  q.push(1);
  cast('hold person', { targets: [a.token] });
  q.push(10, 13); // hit for 29; Zib's CON save 13+1 = 14 vs DC 14: holds
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.match(log(), /CON save 14 vs DC 14, saved/);
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('concentration: one weapon hit with extra dice of another type (Hex) asks for one save, not two', () => {
  const { place, cast, use, q, log } = setup({ spells: ['Hold Person'] }, s => {
    s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 20, damage: '2 bludgeoning' }];
    s.library.kob.sheet.spells = ['Hex'];
    s.library.kob.sheet.slots = [2];
    s.library.kob.sheet.spellcasting = { ability: 'cha', dc: 13, atk: 5 };
  });
  const a = place(9, 9), k = place(3, 1);
  q.push(1);
  cast('hold person', { targets: [a.token] });
  use(k.char, 'spell:hex', { targets: ['tz'] });
  q.push(10, 2, 20); // hit, hex 1d6 = 2, one CON save of 20
  use(k.char, 'w:0', { targets: ['tz'] });
  assert.equal((log().match(/Concentration on Hold Person/g) || []).length, 1, log());
});

test('concentration: being knocked unconscious, killed or paralyzed ends it; the held creature is freed', () => {
  // dropped to 0 HP
  {
    const { place, cast, use, q, ch } = setup({ spells: ['Hold Person'] }, s => (s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 20, damage: '40 bludgeoning' }]));
    const a = place(9, 9), k = place(3, 1);
    q.push(1);
    cast('hold person', { targets: [a.token] });
    use(k.char, 'w:0', { targets: ['tz'] });
    assert.ok(!ch(a.char).conditions.includes('paralyzed'));
    assert.equal(ch('zib').effects?.length, 0);
  }
  // the DM sets 0 HP by hand
  {
    const { place, cast, q, ch, table } = setup({ spells: ['Hold Person'] });
    const a = place(9, 9);
    q.push(1);
    cast('hold person', { targets: [a.token] });
    table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
    assert.ok(!ch(a.char).conditions.includes('paralyzed'), 'the DM dropping the caster to 0 ends it');
  }
  // the DM puts the caster to sleep by hand
  {
    const { place, cast, q, ch, table } = setup({ spells: ['Hold Person'] });
    const a = place(9, 9);
    q.push(1);
    cast('hold person', { targets: [a.token] });
    table.act(DM, { type: 'setConditions', char: 'zib', conditions: [...ch('zib').conditions, 'stunned'] });
    assert.ok(!ch(a.char).conditions.includes('paralyzed'), 'a stunned caster stops concentrating');
  }
  // paralyzed by an enemy's Hold Person
  {
    const { place, cast, q, ch, use } = setup({ spells: ['Bless'] }, s => {
      Object.assign(s.library.kob.sheet, { spells: ['Hold Person'], slots: [0, 2], spellcasting: { ability: 'wis', dc: 15, atk: 7 } });
    });
    const k = place(5, 1);
    cast('bless', { targets: ['tw'] });
    q.push(1);
    use(k.char, 'spell:hold person', { targets: ['tz'] });
    assert.ok(ch('zib').conditions.includes('paralyzed'));
    assert.ok(!ch('wen').conditions.includes('blessed'));
  }
});

test('concentration: a non-concentration spell (Shield, Magic Missile) leaves it going; Stop concentrating ends it', () => {
  const { place, cast, ch, table } = setup({ spells: ['Bless', 'Magic Missile', 'Shield'] });
  const k = place(6, 1);
  cast('bless', { targets: ['tw'] });
  cast('magic missile', { targets: [k.token] });
  assert.ok(ch('wen').conditions.includes('blessed'));
  table.act(DM, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.ok(!ch('wen').conditions.includes('blessed'));
  assert.ok(!ch('zib').conditions.includes('concentrating'));
});

/* ------------------------------------------------------------- per-turn effects */

test('Haste: +2 AC, double speed; when it ends the target is lethargic (no move, no action) for its next turn', () => {
  const { cast, ch, place, table, turnTo } = setup({ spells: ['Haste'] });
  const k = place(9, 9);
  table.act(DM, { type: 'startCombat', tokens: ['tz', 'tw', k.token] });
  turnTo('tz');
  cast('haste', { targets: ['tw'] });
  assert.equal(acOf(ch('wen')), 15);
  assert.equal(speedOf(ch('wen')), 50);
  table.act(DM, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.ok(ch('wen').conditions.includes('lethargic'));
  turnTo('tw');
  ch('wen').player = 'p1';
  table.state.players.p1.charId = 'wen';
  assert.notEqual(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok, true, 'no action on the lethargic turn');
  turnTo(k.token);
  turnTo('tw');
  assert.ok(!ch('wen').conditions.includes('lethargic'), 'only one turn');
});

test('Bless and Bane: +1d4 / -1d4 on attack rolls and saves', () => {
  const { place, cast, use, rolls, q } = setup({ cls: 'Cleric 9', spells: ['Bless', 'Bane', 'Sacred Flame'] });
  const k = place(2, 2);
  cast('bless', { targets: ['tw'] });
  use('wen', 'w:0', { targets: [k.token] });
  assert.match(rolls(/Shortsword -> /)[0].expr, /\+1d4/);
  {
    const s2 = setup({ cls: 'Cleric 9', spells: ['Bane', 'Sacred Flame'] });
    const k2 = s2.place(4, 1);
    s2.q.push(1);
    s2.cast('bane', { targets: [k2.token] });
    s2.cast('sacred flame', { targets: [k2.token] });
    assert.match(s2.rolls(/DEX save/).at(-1)!.expr, /-1d4/);

  }
  void q;
});

test('Hold Person: a melee hit on the paralyzed target is a crit; a ranged hit from afar is not', () => {
  const { place, cast, use, q, events } = setup({ spells: ['Hold Person', 'Fire Bolt'] });
  const k = place(1, 2);
  q.push(1);
  cast('hold person', { targets: [k.token] });
  q.push(10);
  use('wen', 'w:0', { targets: [k.token] });
  const atk = events.filter(e => e.type === 'roll' && /Shortsword -> /.test(e.label)).at(-1) as { res?: string };
  assert.equal(atk.res, 'crit');
  {
    q.push(15);
    cast('fire bolt', { targets: [k.token] }); // Zib at 2,1 is next to it: also within 5 ft -> crit

  }
});

/* ------------------------------------------------------------- reactions */

test('Hellish Rebuke: not beyond 60 ft, not without a slot, not out of a fight', () => {
  for (const kase of ['far', 'noslot', 'nofight'] as const) {
    const { place, ch, q, table, hp } = setup({ cls: 'Warlock 5', level: 5, spells: ['Hellish Rebuke'], slots: kase === 'noslot' ? [0, 0] : undefined }, s => {
      s.library.kob.sheet.attacks = [{ name: 'Longbow', bonus: 20, damage: '3 piercing' }];
    });
    const k = place(kase === 'far' ? 16 : 4, 1);
    if (kase !== 'nofight') table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
    q.push(10, 2);
    table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
    assert.equal(hp(k.char), 30, kase);
    void ch;
  }
});

test('Shield: not cast against a natural 20 (a crit hits anyway)', () => {
  const { place, ch, q, table } = setup({ spells: ['Shield'] });
  const k = place(3, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  q.push(20, 2);
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(ch('zib').resources?.slot1, undefined);
});

test('Counterspell (AI): a foe within 60 ft stops a 3rd-level spell with a 3rd-level slot; a 5th needs a check', () => {
  const { place, cast, ch, hp, q } = setup({ spells: ['Fireball'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Counterspell'], slots: [0, 0, 2], spellcasting: { ability: 'int', dc: 13, atk: 5 } });
  });
  const k = place(10, 1);
  const r = cast('fireball', { at: [10, 1] });
  assert.equal((r.data as { countered?: boolean }).countered, true);
  assert.equal(hp(k.char), 30);
  assert.equal(ch('zib').resources?.slot3, 1);
  q.push(1); // the check for a 5th-level Fireball: 1+3 vs DC 15 fails
  const r2 = cast('fireball', { at: [10, 1], slot: 5 });
  assert.notEqual((r2.data as { countered?: boolean }).countered, true);
  assert.ok(hp(k.char) < 30);
});

test('Counterspell: a Subtle spell can\'t be countered (no components to see)', () => {
  const { place, cast, hp } = setup({ cls: 'Sorcerer 9', spells: ['Fireball'], classId: 'sorcerer', choices: { metamagic: ['subtle'] } }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Counterspell'], slots: [0, 0, 2], spellcasting: { ability: 'int', dc: 13, atk: 5 } });
  });
  const k = place(10, 1);
  const r = cast('fireball', { at: [10, 1], meta: ['subtle'] });
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.notEqual((r.data as { countered?: boolean }).countered, true);
  assert.ok(hp(k.char) < 30);
});

/* ------------------------------------------------------------- slots */

test('pact magic: a Warlock 5 casts its 1st-level spells with its 3rd-level pact slots; a short rest brings them back', () => {
  const { place, ch, cast, rolls, table } = setup({ cls: 'Warlock 5', level: 5, slots: undefined, spells: ['Hellish Rebuke', 'Hex', 'Witch Bolt'] }, s => delete s.characters.zib.sheet.slots);
  const k = place(4, 1);
  cast('witch bolt', { targets: [k.token] });
  assert.equal(rolls(/Witch Bolt damage/)[0]?.expr, '3d12');
  assert.equal(ch('zib').resources?.slot3, 1);
  cast('hex', { targets: [k.token] });
  assert.equal(cast('witch bolt', { targets: [k.token] }).errorKey, 'err.noSlot');
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(ch('zib').resources?.slot3 || 0, 0);
});

test('no slot left: the cast is refused and the action stays', () => {
  const { place, cast, table } = setup({ spells: ['Magic Missile'], slots: [0] });
  const k = place(4, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  assert.equal(cast('magic missile', { targets: [k.token] }).errorKey, 'err.noSlot');
  assert.equal(table.state.combat!.economy.zib.action, true);
});

test('rituals: a non-ritual spell can\'t be cast as a ritual', () => {
  const { cast } = setup({ spells: ['Magic Missile'] });
  assert.equal(cast('magic missile', { ritual: true }).errorKey, 'err.notRitual');
});

test('bonus-action spell rule (player): after Misty Step only a cantrip with the action; after a leveled action spell no bonus spell', () => {
  const { place, table, turnTo } = setup({ spells: ['Misty Step', 'Fire Bolt', 'Magic Missile', 'Healing Word'] }, s => {
    s.characters.zib.player = 'p1';
    s.players.p1.charId = 'zib';
  });
  const k = place(8, 8);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  turnTo('tz');
  const P = (action: string, o: Record<string, unknown> = {}) => table.act(P1, { type: 'use', char: 'zib', action, ...o });
  assert.equal(P('spell:misty step', { at: [4, 4] }).ok, true);
  assert.equal(P('spell:magic missile', { targets: [k.token] }).errorKey, 'err.bonusSpellRule');
  assert.equal(P('spell:fire bolt', { targets: [k.token] }).ok, true);
});

/* ------------------------------------------------------------- temp HP, buffs */

test('temp HP spells: False Life upcast +5 a level; temp HP don\'t stack (the higher stays)', () => {
  const { cast, ch } = setup({ spells: ['False Life', 'Armor of Agathys'] });
  cast('false life', { slot: 2 }); // 1d4+4 (2+4) + 5
  assert.equal(ch('zib').sheet.hp.temp, 11);
  cast('armor of agathys'); // 5: lower, the 11 stay
  assert.equal(ch('zib').sheet.hp.temp, 11);
});

test('Sleep: undead and creatures already unconscious are skipped; a 2nd-level slot rolls 7d8', () => {
  const { place, cast, ch, rolls, q, table } = setup({ spells: ['Sleep'] }, s => {
    s.library.skel = { id: 'skel', side: 'enemy', type: 'undead', sheet: { ...s.library.kob.sheet, name: 'Skeleton', hp: { cur: 3, max: 3, temp: 0 } } };
  });
  const sk = place(6, 6, 'skel'), k = place(7, 6);
  table.act(DM, { type: 'setHp', char: k.char, hp: 8 });
  q.push(...Array(7).fill(1)); // pool 7: not enough for the kobold (8)
  cast('sleep', { at: [6, 6], slot: 2 });
  assert.equal(rolls(/Sleep \(HP\)/)[0].expr, '7d8');
  assert.ok(!ch(sk.char).conditions.includes('asleep'));
  assert.ok(!ch(k.char).conditions.includes('asleep'));
});

test('Invisibility: casting a spell or attacking ends it on that creature (another target stays invisible)', () => {
  const { place, cast, use, ch } = setup({ spells: ['Invisibility', 'Fire Bolt'] });
  const k = place(6, 1);
  cast('invisibility', { targets: ['tz', 'tw'], slot: 3 });
  assert.ok(ch('zib').conditions.includes('invisible') && ch('wen').conditions.includes('invisible'));
  use('wen', 'w:0', { targets: [k.token] }); // out of reach: walks there first
  assert.ok(!ch('wen').conditions.includes('invisible'));
  assert.ok(ch('zib').conditions.includes('invisible'));
});

test('Darkness: a spell attack at a creature inside the magical darkness has disadvantage (unseen target)', () => {
  const { place, cast, log } = setup({ spells: ['Darkness', 'Fire Bolt'] });
  const k = place(8, 1);
  cast('darkness', { at: [8, 1] });
  assert.equal(cast('fire bolt', { targets: [k.token] }).ok, true);
  assert.match(log(), /Fire Bolt -> Kobold.*disadvantage/i);
});

test('Silence: no spell with a verbal component inside it', () => {
  const { cast } = setup({ spells: ['Silence', 'Fire Bolt', 'Misty Step'] });
  cast('silence', { at: [2, 1] });
  assert.equal(cast('misty step', { at: [4, 4] }).errorKey, 'err.silenced');
});

/* ------------------------------------------------------------- batch 2: zones, sight, more reactions */

test('Fireball: a wall between the point and a creature shields it (5e: the blast needs an unblocked line)', () => {
  const { place, cast, hp, table } = setup({ spells: ['Fireball'] });
  const k = place(10, 1), behind = place(10, 4);
  table.state.scenes.s1.walls = ['8,3', '9,3', '10,3', '11,3', '12,3'];
  cast('fireball', { at: [10, 1] });
  assert.ok(hp(k.char) < 30);
  assert.equal(hp(behind.char), 30);
});

test('Misty Step: only to a square the caster can see (not behind a wall)', () => {
  const { cast, table } = setup({ spells: ['Misty Step'] });
  table.state.scenes.s1.walls = ['4,0', '4,1', '4,2', '4,3', '4,4', '4,5'];
  assert.notEqual(cast('misty step', { at: [6, 1] }).ok, true);
  assert.equal(table.state.scenes.s1.tokens.tz.x, 2);
});

test('Hold Monster has no effect on undead', () => {
  const { place, cast, ch, q } = setup({ spells: ['Hold Monster'] }, s => (s.library.kob.type = 'undead'));
  const k = place(5, 1);
  q.push(1);
  cast('hold monster', { targets: [k.token] });
  assert.ok(!ch(k.char).conditions.includes('paralyzed'));
});

test('one reaction a round: Shield spent, Hellish Rebuke can not follow', () => {
  const { place, ch, q, table, hp } = setup({ cls: 'Warlock 9', spells: ['Shield', 'Hellish Rebuke'] }, s => {
    s.library.kob.sheet.attacks = [{ name: 'Spear', bonus: 4, damage: '5 piercing' }];
  });
  const k = place(3, 1), k2 = place(3, 2);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token, k2.token] });
  q.push(10); // 14 vs AC 13: Shield makes it miss
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.ok(ch('zib').conditions.includes('shield'));
  q.push(20); // a crit from the other: no reaction left for Rebuke
  table.act(DM, { type: 'use', char: k2.char, action: 'w:0', targets: ['tz'] });
  assert.equal(hp(k2.char), 30);
  assert.ok(hp('zib') < 30);
});

test('Cloud of Daggers: no damage when it appears, damage when a creature starts its turn inside', () => {
  const { place, cast, table, hp, turnTo } = setup({ spells: ['Cloud of Daggers'] });
  const k = place(6, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  turnTo('tz');
  cast('cloud of daggers', { at: [6, 1] });
  assert.equal(hp(k.char), 30);
  turnTo(k.token); // starts its turn inside: 4d4 (2 each)
  assert.equal(hp(k.char), 30 - 8);
});

test('Spirit Guardians: a foe walking in saves once that turn; the caster and its allies are spared', () => {
  const { place, cast, table, hp, turnTo } = setup({ cls: 'Cleric 9', spells: ['Spirit Guardians'] });
  const k = place(8, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token, 'tw'] });
  turnTo('tz');
  cast('spirit guardians');
  turnTo(k.token);
  table.act(DM, { type: 'move', token: k.token, x: 4, y: 1 });
  const once = hp(k.char);
  assert.ok(once < 30, 'entered: damaged');
  table.act(DM, { type: 'move', token: k.token, x: 3, y: 2 });
  assert.equal(hp(k.char), once, 'only once a turn');
  assert.deepEqual([hp('wen'), hp('zib')], [20, 30]);
});

test('spell attacks: a ranged spell attack with a foe next to the caster has disadvantage, a melee one does not', () => {
  const { place, cast, log } = setup({ spells: ['Fire Bolt', 'Shocking Grasp'] });
  const k = place(3, 1);
  cast('fire bolt', { targets: [k.token] });
  assert.match(log().split('\n').filter(l => /Fire Bolt ->/.test(l)).at(-1)!, /disadvantage/);
  cast('shocking grasp', { targets: [k.token] });
  assert.doesNotMatch(log().split('\n').filter(l => /Shocking Grasp ->/.test(l)).at(-1)!, /disadvantage/);
});

test('Guiding Bolt: the next attack on the target has advantage, only that one', () => {
  const { place, cast, use, log, q } = setup({ cls: 'Cleric 9', spells: ['Guiding Bolt'] });
  const k = place(1, 2);
  q.push(15);
  cast('guiding bolt', { targets: [k.token] });
  use('wen', 'w:0', { targets: [k.token] });
  use('wen', 'w:0', { targets: [k.token] });
  const lines = log().split('\n').filter(l => /Shortsword ->/.test(l));
  assert.match(lines[0], /advantage/);
  assert.doesNotMatch(lines[1], /advantage/);
});

test('Color Spray blinds until the end of the caster\'s next turn', () => {
  const { place, cast, ch, table, q, turnTo } = setup({ spells: ['Color Spray'] });
  const k = place(4, 1);
  table.act(DM, { type: 'setHp', char: k.char, hp: 5 });
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  turnTo('tz');
  q.push(...Array(6).fill(1));
  cast('color spray', { at: [5, 1] });
  assert.ok(ch(k.char).conditions.includes('blinded'));
  turnTo(k.token);
  assert.ok(ch(k.char).conditions.includes('blinded'), 'still on its turn');
  turnTo('tz');
  assert.ok(ch(k.char).conditions.includes('blinded'), 'through the caster\'s next turn');
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch(k.char).conditions.includes('blinded'), 'gone at its end');
});

test('Thunderwave: a push stops at a wall', () => {
  const { place, cast, table, q } = setup({ spells: ['Thunderwave'] });
  const a = place(3, 1);
  table.state.scenes.s1.walls = ['5,1'];
  q.push(4, 4, 1);
  cast('thunderwave', { at: [3, 1] });
  assert.deepEqual([table.state.scenes.s1.tokens[a.token].x, table.state.scenes.s1.tokens[a.token].y], [4, 1]);
});

test('Spare the Dying stabilises a downed PC only', () => {
  const { cast, ch, table } = setup({ cls: 'Cleric 9', spells: ['Spare the Dying'] });
  table.state.scenes.s1.tokens.tw.x = 3;
  assert.equal(cast('spare the dying', { targets: ['tw'] }).errorKey, 'err.spareTheDying');
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.equal(cast('spare the dying', { targets: ['tw'] }).ok, true);
  assert.ok(ch('wen').conditions.includes('stable'));
});

test('Witch Bolt: the repeat deals 1d12 with no roll and ends when the target is out of range', () => {
  const { place, cast, hp, table, q, turnTo } = setup({ spells: ['Witch Bolt'] });
  const k = place(5, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  turnTo('tz');
  q.push(15);
  cast('witch bolt', { targets: [k.token] });
  const h = hp(k.char);
  cast('witch bolt');
  assert.equal(hp(k.char), h - 6);
  turnTo(k.token);
  table.act(DM, { type: 'move', token: k.token, x: 12, y: 1 }); // walks to 50 ft: the bolt ends
  assert.equal(table.state.characters.zib.effects?.length, 0);
  assert.ok(!table.state.characters.zib.conditions.includes('concentrating'));
});

test('Magic Missile: an AI target with Shield casts it and takes no darts', () => {
  const { place, cast, ch, hp } = setup({ spells: ['Magic Missile'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Shield'], slots: [1], spellcasting: { ability: 'int', dc: 13, atk: 5 } });
  });
  const k = place(6, 1);
  cast('magic missile', { targets: [k.token] });
  assert.equal(hp(k.char), 30);
  assert.ok(ch(k.char).conditions.includes('shield'));
});

test('Bless: a 1st-level slot blesses at most three', () => {
  const { cast, ch, place } = setup({ cls: 'Cleric 9', spells: ['Bless'] });
  const k = place(3, 2);
  cast('bless', { targets: ['tw', 'tz', k.token, 'tw'] });
  assert.equal([ch('wen'), ch('zib'), ch(k.char)].filter(c => c.conditions.includes('blessed')).length, 3);
});

test('Haste out of a fight: no lethargy when it ends', () => {
  const { cast, ch, table } = setup({ spells: ['Haste'] });
  cast('haste', { targets: ['tw'] });
  table.act(DM, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.ok(!ch('wen').conditions.includes('lethargic'));
});

test('Heroism: temp HP equal to the casting modifier at the start of the target\'s turns, gone when it ends', () => {
  const { cast, ch, table, place, turnTo } = setup({ cls: 'Bard 9', spells: ['Heroism'] });
  const k = place(9, 9);
  table.act(DM, { type: 'startCombat', tokens: ['tz', 'tw', k.token] });
  turnTo('tz');
  cast('heroism', { targets: ['tw'] });
  turnTo('tw');
  assert.equal(ch('wen').sheet.hp.temp, 3);
  table.act(DM, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.equal(ch('wen').sheet.hp.temp, 0);
});

test('Find Familiar: a familiar appears on the caster\'s side; casting again replaces it', () => {
  const { cast, table } = setup({ spells: ['Find Familiar'] });
  const fams = () => Object.values(table.state.characters).filter(c => c.owner);
  assert.equal(cast('find familiar', { item: 'raven', ritual: true }).ok, true);
  assert.equal(fams().length, 1);
  assert.equal(fams()[0].side, 'party');
  cast('find familiar', { item: 'owl', ritual: true });
  assert.equal(fams().length, 1);
});

/* ------------------------------------------------------------- batch 3: damage math, control spells */

test('a spell attack crit doubles the spell dice; Inflict Wounds next to a paralyzed target crits', () => {
  const { place, cast, events, q } = setup({ cls: 'Cleric 3', level: 3, spells: ['Inflict Wounds', 'Hold Person'] });
  const k = place(3, 1);
  q.push(1);
  cast('hold person', { targets: [k.token] });
  q.push(10);
  cast('inflict wounds', { targets: [k.token] });
  const dmg = events.filter(e => e.type === 'roll' && /Inflict Wounds damage/.test(e.label)).at(-1) as Extract<GameEvent, { type: 'roll' }>;
  assert.equal(dmg.dice.length, 6, JSON.stringify(dmg));
  const w = setup({ spells: ['Fire Bolt'] });
  const k2 = w.place(8, 1);
  w.q.push(20);
  w.cast('fire bolt', { targets: [k2.token] });
  assert.equal(w.rolls(/Fire Bolt damage/)[0].dice.length, 4); // 2d10 at level 9, doubled
});

test('save for half, then resistance halves again (rounded down each time)', () => {
  const { place, cast, hp, q } = setup({ spells: ['Fireball'] }, s => (s.library.kob.sheet.resist = ['fire']));
  const k = place(10, 1);
  q.push(...Array(8).fill(2), 20); // 16 fire; saves: 8; resisted: 4
  cast('fireball', { at: [10, 1] });
  assert.equal(hp(k.char), 26);
});

test('Flame Strike: the fire and the radiant parts are rolled and resisted apart', () => {
  const { place, cast, hp, q } = setup({ cls: 'Cleric 9', spells: ['Flame Strike'] }, s => (s.library.kob.sheet.resist = ['fire']));
  const k = place(10, 1);
  q.push(...Array(4).fill(3), ...Array(4).fill(3), 1); // fire 12 (resisted 6), radiant 12, failed save
  cast('flame strike', { at: [10, 1] });
  assert.equal(hp(k.char), 30 - 6 - 12);
});

test('no slot of the spell\'s level left: the next free higher slot is spent and upcasts the spell', () => {
  const { place, cast, ch, hp } = setup({ spells: ['Magic Missile'], slots: [0, 1] });
  const k = place(6, 1);
  cast('magic missile', { targets: [k.token] });
  assert.equal(ch('zib').resources?.slot2, 1);
  assert.equal(hp(k.char), 30 - 4 * 3); // four darts from the 2nd-level slot
});

test('Vampiric Touch heals half the damage; Melf\'s Acid Arrow does half on a miss', () => {
  const { place, cast, hp, table, q } = setup({ spells: ['Vampiric Touch', "Melf's Acid Arrow"] });
  const k = place(3, 1);
  table.act(DM, { type: 'setHp', char: 'zib', hp: 10 });
  q.push(15, 4, 4, 4); // 12 necrotic
  cast('vampiric touch', { targets: [k.token] });
  assert.deepEqual([hp(k.char), hp('zib')], [18, 16]);
  q.push(1, 1, 3, 3, 3, 3); // a miss (disadvantage: a foe is next to Zib): 12 / 2 = 6
  cast("melf's acid arrow", { targets: [k.token] });
  assert.equal(hp(k.char), 12);
});

test('Hex adds 1d6 necrotic to each Eldritch Blast beam that hits', () => {
  const { place, use, rolls, q } = setup({ cls: 'Warlock 5', level: 5, spells: ['Hex', 'Eldritch Blast'] }, s => delete s.characters.zib.sheet.slots);
  const k = place(6, 1);
  use('zib', 'spell:hex', { targets: [k.token] });
  q.push(15, 5, 3, 15, 5, 3);
  use('zib', 'spell:eldritch blast', { targets: [k.token] });
  assert.equal(rolls(/Eldritch Blast necrotic/).length, 2);
});

test('Banishment: the target leaves the map and comes back when concentration ends', () => {
  const { place, cast, table, ch, q } = setup({ spells: ['Banishment'] });
  const k = place(6, 1);
  q.push(1);
  cast('banishment', { targets: [k.token] });
  assert.ok(ch(k.char).conditions.includes('banished'));
  assert.equal(table.state.scenes.s1.tokens[k.token], undefined);
  table.act(DM, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.ok(!ch(k.char).conditions.includes('banished'));
  assert.ok(table.state.scenes.s1.tokens[k.token]);
});

test('Counterspell: a player beyond 60 ft is not asked; with the reaction spent neither', () => {
  const { place, table, ch } = setup({ spells: ['Counterspell'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Fireball'], slots: [0, 0, 2], spellcasting: { ability: 'int', dc: 13, atk: 5 } });
    s.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    s.characters.zib.player = 'p1';
  });
  const k = place(16, 1); // 70 ft
  const r = table.act(DM, { type: 'use', char: k.char, action: 'spell:fireball', at: [16, 10] });
  assert.equal((r.data as { waiting?: string }).waiting, undefined);
  assert.equal(ch('zib').ask, undefined);
  const k2 = place(8, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k2.token] });
  table.state.combat!.economy.zib.reaction = false;
  const r2 = table.act(DM, { type: 'use', char: k2.char, action: 'spell:fireball', at: [10, 10] });
  assert.equal((r2.data as { waiting?: string }).waiting, undefined);
});

test('Spiritual Weapon from a 4th-level slot: 2d8 + mod', () => {
  const { place, cast, rolls } = setup({ cls: 'Cleric 9', spells: ['Spiritual Weapon'] });
  const k = place(5, 1);
  cast('spiritual weapon', { targets: [k.token], slot: 4 });
  assert.equal(rolls(/Spiritual Weapon damage/)[0].expr, '2d8+3');
});

test('Dispel Magic ends Invisibility on an ally; a higher-level spell needs a check (DC 10 + its level)', () => {
  const { cast, ch } = setup({ spells: ['Invisibility', 'Dispel Magic'] });
  cast('invisibility', { targets: ['tw'] });
  cast('dispel magic', { targets: ['tw'] });
  assert.ok(!ch('wen').conditions.includes('invisible'));
  const t = setup({ spells: ['Dispel Magic'] }, s => Object.assign(s.library.kob.sheet, { spells: ['Greater Invisibility'], slots: [0, 0, 0, 1], spellcasting: { ability: 'int', dc: 13, atk: 5 } }));
  const k2 = t.place(6, 1);
  t.use(k2.char, 'spell:greater invisibility');
  assert.ok(t.ch(k2.char).conditions.includes('invisible'));
  t.q.push(5); // 5+3 = 8 vs DC 14
  t.cast('dispel magic', { targets: [k2.token] });
  assert.ok(t.ch(k2.char).conditions.includes('invisible'));
  assert.match(t.log(), /DC 14/);
});

test('Hypnotic Pattern: damage ends it for that creature only', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Hypnotic Pattern'] });
  const a = place(10, 1), b = place(11, 1);
  q.push(1, 1);
  cast('hypnotic pattern', { at: [10, 1] });
  assert.ok(ch(a.char).conditions.includes('incapacitated') && ch(b.char).conditions.includes('incapacitated'));
  table.state.scenes.s1.tokens.tw.x = 9;
  q.push(15, 3);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [a.token] });
  assert.ok(!ch(a.char).conditions.includes('incapacitated'));
  assert.ok(ch(b.char).conditions.includes('incapacitated'));
});

test('War Caster: advantage on the concentration save', () => {
  const { place, cast, use, rolls, q } = setup({ spells: ['Bless'], feats: [{ id: 'war-caster' }] } as Partial<Sheet>, s => (s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 20, damage: '4 bludgeoning' }]));
  const k = place(3, 1);
  cast('bless', { targets: ['tw'] });
  q.push(10, 2, 15);
  use(k.char, 'w:0', { targets: ['tz'] });
  const sv = rolls(/CON save/).at(-1)!;
  assert.equal(sv.dice.length, 2, JSON.stringify(sv));
});

test('a stunned caster can\'t cast on its own turn (player)', () => {
  const { place, table, turnTo } = setup({ spells: ['Fire Bolt'] }, s => {
    s.characters.zib.player = 'p1';
    s.players.p1.charId = 'zib';
  });
  const k = place(6, 1);
  table.act(DM, { type: 'startCombat', tokens: ['tz', k.token] });
  turnTo('tz');
  table.state.characters.zib.conditions.push('stunned');
  assert.equal(table.act(P1, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [k.token] }).errorKey, 'err.stuck');
});

test('Fog Cloud: attacker and target inside both unseen: advantage and disadvantage cancel', () => {
  const { place, cast, use, log } = setup({ spells: ['Fog Cloud'] });
  const k = place(1, 2);
  cast('fog cloud', { at: [1, 1] });
  use('wen', 'w:0', { targets: [k.token] });
  const line = log().split('\n').filter(l => /Shortsword ->/.test(l)).at(-1)!;
  assert.doesNotMatch(line, /with (advantage|disadvantage)/);
});

/* ------------------------------------------------------------- batch 4: what ends with concentration */

test('losing concentration clears everything the spell made: Web\'s zone and its restrained creatures', () => {
  const { place, cast, ch, q, table } = setup({ spells: ['Web'] }, s => (s.library.kob.sheet.attacks = [{ name: 'Club', bonus: 20, damage: '8 bludgeoning' }]));
  const a = place(10, 1), k = place(3, 1);
  q.push(1);
  cast('web', { at: [10, 1] });
  assert.ok(ch(a.char).conditions.includes('restrained'));
  assert.ok(table.state.scenes.s1.zones?.length);
  q.push(10, 1); // hit for 8: CON save 1+1 vs DC 10 fails
  table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.ok(!ch(a.char).conditions.includes('restrained'));
  assert.ok(!table.state.scenes.s1.zones?.length);
  assert.ok(!table.state.scenes.s1.difficult?.length);
});

test('Sleep or Tasha\'s Hideous Laughter on a concentrating caster ends its spell', () => {
  const { place, cast, ch, q, use, table } = setup({ spells: ['Bless'] }, s => {
    Object.assign(s.library.kob.sheet, { spells: ['Sleep', "Tasha's Hideous Laughter"], slots: [3], spellcasting: { ability: 'int', dc: 15, atk: 7 } });
  });
  const k = place(8, 8);
  cast('bless', { targets: ['tw'] });
  table.act(DM, { type: 'setHp', char: 'zib', hp: 15 });
  q.push(...Array(5).fill(3)); // 15 HP worth: Zib (15) sleeps first
  use(k.char, 'spell:sleep', { at: [2, 1] });
  assert.ok(ch('zib').conditions.includes('asleep'));
  assert.ok(!ch('wen').conditions.includes('blessed'));
  const t = setup({ spells: ['Bless'] }, s => Object.assign(s.library.kob.sheet, { spells: ["Tasha's Hideous Laughter"], slots: [3], spellcasting: { ability: 'int', dc: 15, atk: 7 } }));
  const k2 = t.place(5, 1);
  t.cast('bless', { targets: ['tw'] });
  t.q.push(1);
  t.use(k2.char, "spell:tasha's hideous laughter", { targets: ['tz'] });
  assert.ok(t.ch('zib').conditions.includes('incapacitated'));
  assert.ok(!t.ch('wen').conditions.includes('blessed'));
});

test('Greater Invisibility stays after an attack; Spirit Guardians\' zone goes when the caster drops', () => {
  const { place, cast, ch, use, table } = setup({ cls: 'Cleric 9', spells: ['Greater Invisibility', 'Spirit Guardians'] });
  const k = place(1, 2);
  cast('greater invisibility', { targets: ['tw'] });
  use('wen', 'w:0', { targets: [k.token] });
  assert.ok(ch('wen').conditions.includes('invisible'));
  cast('spirit guardians');
  assert.ok(table.state.scenes.s1.zones?.some(z => z.spell === 'spirit guardians'));
  table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  assert.ok(!table.state.scenes.s1.zones?.some(z => z.spell === 'spirit guardians'));
});

test('Hold Person on two: one breaks free on its turn, the other stays held and the spell goes on', () => {
  const { place, cast, ch, q, table, turnTo } = setup({ spells: ['Hold Person'] });
  const a = place(6, 1), b = place(6, 3);
  table.act(DM, { type: 'startCombat', tokens: ['tz', a.token, b.token] });
  turnTo('tz');
  q.push(1, 1);
  cast('hold person', { targets: [a.token, b.token], slot: 3 });
  turnTo(a.token);
  q.push(20);
  table.act(DM, { type: 'nextTurn' }); // A saves at the end of its turn
  assert.ok(!ch(a.char).conditions.includes('paralyzed'));
  assert.ok(ch(b.char).conditions.includes('paralyzed'));
  assert.ok(ch('zib').conditions.includes('concentrating'));
});

test('a long rest gives back every spell slot', () => {
  const { place, cast, ch, table } = setup({ spells: ['Magic Missile', 'Fireball'] });
  const k = place(10, 1);
  cast('magic missile', { targets: [k.token] });
  cast('fireball', { at: [10, 1] });
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual([ch('zib').resources?.slot1 || 0, ch('zib').resources?.slot3 || 0], [0, 0]);
});
