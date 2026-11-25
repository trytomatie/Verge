// Fight flow and rules fixes from the battle QA pass: turns when a creature leaves, late initiative, prone,
// incapacitated creatures, advantage + disadvantage, downed saves, massive damage, the shown AC, racial traits.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { acOf } from '../shared/spells.ts';
import { addCond, damage, netAdv, saveRoll, STUCK } from '../server/rules/core.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Wen (fighter, p1) at 1,1 and Zib (wizard, p2) at 2,1, both online; a 20 HP kobold. Dice from `q`. */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Fighter 1' });
  s.characters.wen.player = 'p1';
  Object.assign(s.players.p1, { charId: 'wen', online: true });
  s.players.p2 = { id: 'p2', name: 'Bo', charId: 'zib', online: true };
  s.characters.zib.player = 'p2';
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1' });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (lib: string, x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const fight = (...inits: number[]) => (q.push(...inits), table.act(DM, { type: 'startCombat' }));
  const cb = () => table.state.combat!;
  const cur = () => table.state.scenes.s1.tokens[cb().order[cb().turn]?.tokenId]?.charId;
  const at = () => `r${cb().round}:${cur()}`;
  const order = () => cb().order.map(o => ({ token: o.tokenId, init: o.init }));
  const ctx = (rng = () => 10) => ({ state: table.state, actor: DM, rng, emit: (e: GameEvent) => void events.push(e), log() {} }) as unknown as Ctx;
  return { table, q, events, place, ch, fight, cb, cur, at, order, ctx };
}
/** The d20s of the last roll event whose label matches. */
const d20s = (events: GameEvent[], re: RegExp) => (events.filter(e => e.type === 'roll' && re.test(e.label)).at(-1) as { dice: number[] } | undefined)?.dice;

/* --------------------------------------------------------------- turns */

test('removing the token whose turn it is starts the next creature\'s turn (fresh economy, turn event)', () => {
  const t = setup();
  t.place('kob', 5, 5);
  t.fight(15, 10, 5); // Wen, Zib, kobold
  t.cb().economy.zib.action = false; // spent in an earlier round
  t.events.length = 0;
  assert.ok(t.table.act(DM, { type: 'removeToken', token: 'tw' }).ok);
  assert.equal(t.at(), 'r1:zib');
  assert.equal(t.cb().economy.zib.action, true);
  assert.ok(t.events.some(e => e.type === 'turn' && e.token === 'tz'));
  assert.equal(t.cb().order.length, 2);
});

test('removing the last creature in the order on its turn goes on to the next round, not back up', () => {
  const t = setup();
  const k = t.place('kob', 5, 5);
  t.fight(15, 10, 1);
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.at(), `r1:${k.char}`);
  t.table.act(DM, { type: 'removeToken', token: k.token });
  assert.equal(t.at(), 'r2:wen');
});

test('Leave fight on the creature whose turn it is: the next one that stays, a new round after the last', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  t.table.act(DM, { type: 'nextTurn' }); // Zib leaves in the middle: the kobold is next
  t.table.act(DM, { type: 'setInitiative', order: t.order().filter(o => o.token !== 'tz') });
  assert.equal(t.at(), `r1:${k.char}`);
  t.table.act(DM, { type: 'setInitiative', order: t.order().filter(o => o.token !== k.token) }); // the last one leaves
  assert.equal(t.at(), 'r2:wen');
  assert.deepEqual(t.cb().order.map(o => o.tokenId), ['tw']);
});

test('Move to front during a round: nobody acts twice in it, the new place counts from the next round', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  t.table.act(DM, { type: 'nextTurn' }); // Zib's turn
  const top = Math.max(...t.order().map(o => o.init));
  t.table.act(DM, { type: 'setInitiative', order: t.order().map(o => (o.token === 'tw' ? { ...o, init: top + 1 } : o)) }); // Wen already acted
  const seq = [t.at()];
  for (let i = 0; i < 3; i++) (t.table.act(DM, { type: 'nextTurn' }), seq.push(t.at()));
  assert.deepEqual(seq, ['r1:zib', `r1:${k.char}`, 'r2:wen', 'r2:zib']);
});

test('setInitiative keeps a PC waiting to roll waiting; its player can still roll', () => {
  const t = setup(s => void (s.settings.playersRollInit = true));
  const k = t.place('kob', 8, 7);
  t.fight(10);
  t.table.act(DM, { type: 'setInitiative', order: t.order().filter(o => o.token !== 'tz').map(o => (o.token === k.token ? { ...o, init: 12 } : o)) });
  assert.equal(t.cb().order.find(o => o.tokenId === 'tw')?.waiting, true);
  assert.equal(t.cb().order.at(-1)?.tokenId, 'tw'); // still at the end
  t.q.push(15);
  assert.ok(t.table.act(P1, { type: 'rollInitiative' }).ok);
});

test('players rolling initiative: before acting on their turn, a late roll counts from the next round', () => {
  const t = setup(s => void (s.settings.playersRollInit = true));
  const k = t.place('kob', 8, 7);
  t.fight(10); // the kobold rolls; Wen and Zib wait at the end
  assert.equal(t.at(), `r1:${k.char}`);
  // Zib rolls high while the kobold acts: Zib's place hasn't come up, it slots in among those still to act
  t.q.push(20);
  t.table.act(P2, { type: 'rollInitiative' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.at(), 'r1:zib');
  t.table.act(P2, { type: 'nextTurn' });
  assert.equal(t.at(), 'r1:wen');
  // Wen's place came up before rolling: no moving or acting until the roll
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).errorKey, 'err.rollInitFirst');
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 }).errorKey, 'err.rollInitFirst');
  t.q.push(19);
  t.table.act(P1, { type: 'rollInitiative' }); // 21: above the kobold, but the kobold already acted this round
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).ok);
  t.table.act(P1, { type: 'nextTurn' });
  assert.equal(t.at(), 'r2:zib'); // round 2 in roll order: Zib 22, Wen 21, kobold 12
  assert.deepEqual(t.cb().order.map(o => t.table.state.scenes.s1.tokens[o.tokenId].charId), ['zib', 'wen', k.char]);
  assert.ok(t.cb().order.every(o => !o.late && !o.waiting));
});

/* --------------------------------------------------------------- prone, stuck */

test('Stand up: half the speed in a fight, refused without the movement; monsters stand on Auto turn; a fight\'s end clears prone', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  assert.ok(!hotbarOf(t.table.state, 'wen').entries.some(e => e.id === 'act:stand'));
  t.ch('wen').conditions.push('prone');
  assert.equal(hotbarOf(t.table.state, 'wen').entries.find(e => e.id === 'act:stand')?.cost, 'free');
  t.cb().economy.wen.moved = 15; // 10 of 25 ft left
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:stand' }).errorKey, 'err.cantStand');
  t.cb().economy.wen.moved = 0;
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:stand' }).ok);
  assert.ok(!t.ch('wen').conditions.includes('prone'));
  assert.equal(t.cb().economy.wen.moved, 12.5);
  assert.equal(t.cb().economy.wen.action, true); // costs no action
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:stand' }).errorKey, 'err.noEntry'); // not prone: no entry
  // the kobold gets up on its own turn
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  t.ch(k.char).conditions.push('prone');
  const r = t.table.act(DM, { type: 'monsterTurn' }).data as { stood?: boolean };
  assert.equal(r.stood, true);
  assert.ok(!t.ch(k.char).conditions.includes('prone'));
  t.ch('zib').conditions.push('prone');
  t.table.act(DM, { type: 'endCombat' });
  assert.ok(!t.ch('zib').conditions.includes('prone'));
});

test('paralyzed, stunned, asleep, unconscious, petrified or incapacitated: no moving or acting', () => {
  for (const cond of STUCK) {
    const t = setup();
    const k = t.place('kob', 1, 2);
    t.fight(15, 10, 1);
    t.ch('wen').conditions = [cond];
    assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 }).errorKey, 'err.stuck', cond);
    assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).errorKey, 'err.stuck', cond);
    assert.ok(t.table.act(DM, { type: 'move', token: 'tw', x: 1, y: 4 }).ok, 'the DM may still move it');
    t.ch(k.char).conditions = [cond];
    t.table.act(DM, { type: 'nextTurn' });
    t.table.act(DM, { type: 'nextTurn' });
    assert.equal((t.table.act(DM, { type: 'monsterTurn' }).data as { stuck?: string }).stuck, cond);
  }
});

/* --------------------------------------------------------------- rolls */

test('advantage and disadvantage cancel out, however many reasons each side has', () => {
  assert.deepEqual([netAdv([1, 1, -1]), netAdv([1, 1]), netAdv([-1, -1]), netAdv([]), netAdv([2, -1])], [0, 1, -1, 0, 0]);
  const t = setup();
  const k = t.place('kob', 1, 2);
  t.fight(15, 10, 1);
  t.ch(k.char).conditions.push('prone', 'restrained'); // two advantages
  t.ch('wen').conditions.push('poisoned'); // one disadvantage
  t.q.push(12, 3);
  t.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(d20s(t.events, /Shortsword ->/)?.length, 1, 'a straight roll');
  const line = t.table.state.log.filter(l => l.kind === 'roll').at(-1)!;
  assert.match(line.text, /advantage and disadvantage cancel out: .*prone target/);
  // saves the same way: Haste's DEX advantage and a caller's disadvantage
  t.ch('zib').conditions.push('hasted');
  saveRoll(t.ctx(), t.ch('zib'), 'dex', [], undefined, -1);
  assert.equal(d20s(t.events, /DEX save/)?.length, 1);
});

test('a PC at 0 HP fails STR and DEX saves', () => {
  const t = setup();
  Object.assign(t.ch('wen'), { conditions: ['down'] });
  t.ch('wen').sheet.hp.cur = 0;
  assert.equal(saveRoll(t.ctx(() => 20), t.ch('wen'), 'dex'), 0);
  assert.equal(saveRoll(t.ctx(() => 20), t.ch('wen'), 'str'), 0);
  assert.ok(saveRoll(t.ctx(() => 20), t.ch('wen'), 'con') > 0);
});

test('massive damage: at 0 HP a hit of the HP maximum kills; so does dropping to 0 with that much left over', () => {
  const t = setup();
  const wen = t.ch('wen'); // 10 HP
  Object.assign(wen, { conditions: ['down'] });
  wen.sheet.hp.cur = 0;
  damage(t.ctx(), wen, 4);
  assert.deepEqual([wen.conditions.includes('dead'), wen.deathSaves?.fail], [false, 1]); // a failed death save
  damage(t.ctx(), wen, 10);
  assert.ok(wen.conditions.includes('dead'));
  const zib = t.ch('zib'); // 7 HP
  damage(t.ctx(), zib, 13); // 6 left over after 0: not enough
  assert.deepEqual(zib.conditions, ['down']);
  zib.sheet.hp.cur = 7;
  zib.conditions = [];
  damage(t.ctx(), zib, 14);
  assert.ok(zib.conditions.includes('dead'));
});

test('the DM giving temp HP (or 0 HP) to a dead PC leaves it dead; real HP brings it back', () => {
  const t = setup();
  const zib = t.ch('zib');
  Object.assign(zib, { conditions: ['dead'], deathSaves: { ok: 0, fail: 3 } });
  zib.sheet.hp.cur = 0;
  t.table.act(DM, { type: 'setHp', char: 'zib', temp: 5 });
  t.table.act(DM, { type: 'setHp', char: 'zib', delta: 0 });
  assert.deepEqual(zib.conditions, ['dead']);
  t.table.act(DM, { type: 'setHp', char: 'zib', hp: 3 });
  assert.deepEqual([zib.conditions, zib.deathSaves], [[], undefined]);
});

/* --------------------------------------------------------------- Auto turn, AC, races */

test('Auto turn ends the monster\'s turn after it acts', () => {
  const t = setup();
  const k = t.place('kob', 1, 2);
  t.fight(1, 1, 15); // the kobold first
  assert.equal(t.cur(), k.char);
  const r = t.table.act(DM, { type: 'monsterTurn', next: true }).data as { attack?: unknown; next?: { token: string } };
  assert.ok(r.attack && r.next);
  assert.notEqual(t.cur(), k.char);
  // the DM screen's Auto turn button asks for that
  assert.match(readFileSync(new URL('../client/src/dm/DmView.tsx', import.meta.url), 'utf8'), /type: 'monsterTurn', next: true/);
});

test('a fighter with Defense: the AC shown is the AC attacks roll against', () => {
  const t = setup(s => {
    Object.assign(s.characters.wen.sheet, { ac: 18, inventory: ['Chain mail', 'Shield'], choices: { 'fighting-style': 'defense' } });
  });
  assert.equal(acOf(t.ch('wen')), 19);
  const k = t.place('kob', 1, 2);
  t.fight(1, 1, 15);
  t.q.push(18, 1); // 18 + 4 = 22 vs 19
  t.table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.match(t.table.state.log.filter(l => l.kind === 'roll').at(-1)!.text, /vs AC 19/);
  // the sheet card, the plaque and the hit chance show acOf, not the sheet's base number
  for (const f of ['../client/src/ui.tsx', '../client/src/player/PlayerView.tsx', '../client/src/player/bar.tsx']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /acOf\(c\)/, f);
  }
});

test('Gnome Cunning: advantage on INT, WIS and CHA saves against spells', () => {
  const t = setup(s => void (s.characters.zib.sheet.race = 'Rock Gnome'));
  const zib = t.ch('zib');
  saveRoll(t.ctx(), zib, 'wis', [], 13, 0, { spell: 'command' });
  assert.equal(d20s(t.events, /WIS save/)?.length, 2);
  saveRoll(t.ctx(), zib, 'wis', [], 13); // not known to be magic
  assert.equal(d20s(t.events, /WIS save/)?.length, 1);
  saveRoll(t.ctx(), zib, 'dex', [], 13, 0, { spell: 'fireball' });
  assert.equal(d20s(t.events, /DEX save/)?.length, 1);
  saveRoll(t.ctx(), t.ch('wen'), 'cha', [], 13, 0, { spell: 'banishment' }); // not a gnome
  assert.equal(d20s(t.events, /CHA save/)?.length, 1);
  zib.sheet.race = undefined;
  Object.assign(zib.sheet, { raceId: 'gnome', subrace: 'forest-gnome' }); // a sheet from character creation
  saveRoll(t.ctx(), zib, 'int', [], 13, 0, { spell: 'phantasmal force' });
  assert.equal(d20s(t.events, /INT save/)?.length, 2);
});

test('Fey Ancestry: advantage against being charmed (not immune), magic can\'t put them to sleep', () => {
  for (const race of ['High Elf', 'Half-Elf', 'Drow']) {
    const t = setup(s => void (s.characters.zib.sheet.race = race));
    const zib = t.ch('zib');
    saveRoll(t.ctx(), zib, 'wis', ['charmed'], 13, 0, { spell: 'charm person' });
    assert.equal(d20s(t.events, /WIS save/)?.length, 2, race);
    saveRoll(t.ctx(), zib, 'wis', ['frightened'], 13, 0, { spell: 'fear' });
    assert.equal(d20s(t.events, /WIS save/)?.length, 1, race);
    assert.equal(addCond(zib, 'charmed', t.ctx()), true, race);
    assert.equal(addCond(zib, 'asleep', t.ctx()), false, race);
  }
  // Sleep passes over the elf and takes the human next to it
  const t = setup(s => {
    s.characters.zib.sheet.race = 'Elf';
    s.characters.wen.sheet.race = 'Human';
    Object.assign(s.characters.wen.sheet, { cls: 'Wizard 1', spells: ['Sleep'] });
  });
  const k = t.place('kob', 8, 7);
  t.table.state.scenes.s1.tokens.tz.x = 5; // Wen casts at Zib's square; the kobold is out of the circle
  t.table.state.scenes.s1.tokens.tz.y = 5;
  t.table.state.scenes.s1.tokens.tw.x = 0;
  t.ch(k.char).sheet.hp.cur = 20;
  t.q.push(...Array(5).fill(8)); // 40 HP worth of sleep
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'spell:sleep', at: [5, 5] }).ok);
  assert.ok(!t.ch('zib').conditions.includes('asleep'));
});
