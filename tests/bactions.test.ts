// Core actions and conditions (server/rules/bactions.ts, PHB 2014): Grapple, Escape and dragging, Ready and its
// triggers, surprise, Hide only when not seen clearly, Help against one foe or for a check, exhaustion, Dash stacking,
// the DM's difficult terrain (and crawling through it), cover on DEX saves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { damage } from '../server/rules/core.ts';
import { buildEntries, hotbarOf } from '../shared/hotbar.ts';
import { moveSpeed, speedOf } from '../shared/spells.ts';
import { moveCost, reachable } from '../shared/collision.ts';
import { flyScene } from '../shared/monster-actions.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (Fighter, p1) at 1,1 with a longsword; Zib far off at 8,6; a 20x12 map; kobolds with 20 HP. Dice from `q`. */
function setup(mut?: (s: GameState) => void, online = false) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { speed: 30, ac: 16, hp: { cur: 12, max: 12, temp: 0 }, abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 10, cha: 10 }, attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = online;
  Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 6 });
  Object.assign(s.scenes.s1.grid, { cols: 20, rows: 12 });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (x: number, y: number, lib = 'kob') => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  const cb = () => table.state.combat!;
  const cur = () => tok(cb().order[cb().turn]?.tokenId)?.charId;
  const turnTo = (id: string) => {
    for (let i = 0; i < 12 && cur() !== id; i++) table.act(DM, { type: 'nextTurn' });
    assert.equal(cur(), id);
  };
  const log = () => table.state.log.map(e => e.text).join('\n');
  const ctx = () => ({ state: table.state, actor: DM, rng: () => 10, emit: () => {}, log() {} }) as unknown as Ctx;
  const use = (char: string, action: string, o: Record<string, unknown> = {}, by: typeof DM | typeof P1 | typeof AI = DM) => table.act(by, { type: 'use', char, action, ...o });
  return { table, q, events, place, ch, tok, cb, cur, turnTo, log, ctx, use };
}

/* -------------------------------------------------------------------- grapple */

test('grapple: Athletics against the better of Athletics / Acrobatics; grappled = speed 0; the grappler is at half speed', () => {
  const t = setup();
  const k = t.place(2, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  const bar = hotbarOf(t.table.state, 'wen').entries.find(e => e.id === 'act:grapple')!;
  assert.deepEqual([bar.cost, bar.target, bar.rangeFt], ['action', 'token', 5]);
  t.q.push(5, 15); // Wen 5 + 3 = 8 vs the kobold's 15 + 2: fails, the action is used
  let r = t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  assert.equal((r.data as { success: boolean }).success, false);
  assert.ok(!t.ch(k.char).conditions.includes('grappled'));
  assert.equal(t.cb().economy.wen.action, false);
  t.table.act(DM, { type: 'restoreEconomy', char: 'wen' });
  t.q.push(15, 3); // 18 vs 5
  r = t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  assert.equal((r.data as { success: boolean }).success, true);
  assert.ok(t.ch(k.char).conditions.includes('grappled'));
  assert.equal(t.ch(k.char).grappledBy, 'wen');
  assert.ok(t.ch('wen').conditions.includes('grappling'));
  assert.equal(speedOf(t.ch(k.char)), 0);
  assert.equal(speedOf(t.ch('wen')), 15);
  assert.equal(t.use('wen', 'act:grapple', { targets: [k.token] }).errorKey, 'err.alreadyGrappling');
  // Let go: free, the kobold can move again
  assert.ok(hotbarOf(t.table.state, 'wen').entries.some(e => e.id === 'act:release' && e.cost === 'free'));
  assert.ok(t.use('wen', 'act:release', {}, P1).ok);
  assert.ok(!t.ch(k.char).conditions.includes('grappled'));
  assert.ok(!t.ch('wen').conditions.includes('grappling'));
});

test('grapple: not a creature more than one size larger; with Extra Attack it is one of the two attacks', () => {
  const t = setup(s => {
    Object.assign(s.characters.wen.sheet, { classId: 'fighter', level: 5 });
    s.library.ogre = { id: 'ogre', side: 'enemy', size: 'huge', sheet: sheet('Giant', { hp: { cur: 50, max: 50, temp: 0 } }) } as GameState['library'][string];
  });
  const k = t.place(2, 1);
  const g = t.table.act(DM, { type: 'placeToken', libraryId: 'ogre', x: 1, y: 2, size: 3 }).data as { token: string };
  t.q.push(20, 1, 5, 4);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token, g.token] });
  assert.equal(t.use('wen', 'act:grapple', { targets: [g.token] }, P1).errorKey, 'err.grappleTooBig');
  t.q.push(15, 3);
  assert.ok(t.use('wen', 'act:grapple', { targets: [k.token] }, P1).ok);
  const eco = t.cb().economy.wen;
  assert.deepEqual([eco.action, eco.attacks], [false, 1]); // the Attack action: one attack left
  t.q.push(15, 4);
  assert.ok(t.use('wen', 'w:0', { targets: [k.token] }, P1).ok, 'the second attack');
  assert.equal(t.use('wen', 'w:0', { targets: [k.token] }, P1).errorKey, 'err.actionUsed');
});

test('grapple: escaping is an action and a contest; the grapple ends when the grappler is incapacitated or they are apart', () => {
  const t = setup();
  const k = t.place(2, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  t.q.push(15, 3);
  t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  assert.ok(buildEntries(t.ch(k.char), t.table.state).some(e => e.id === 'act:escape-grapple' && e.cost === 'action'));
  t.q.push(2, 10); // the kobold's 2 + 2 vs Wen's 10 + 3: holds
  assert.equal((t.use(k.char, 'act:escape-grapple').data as { escaped: boolean }).escaped, false);
  assert.ok(t.ch(k.char).conditions.includes('grappled'));
  t.q.push(19, 2); // 21 vs 5: free
  assert.equal((t.use(k.char, 'act:escape-grapple').data as { escaped: boolean }).escaped, true);
  assert.ok(!t.ch(k.char).conditions.includes('grappled'));
  assert.ok(!t.ch('wen').conditions.includes('grappling'));
  // again; then Wen is stunned: it ends
  t.table.act(DM, { type: 'restoreEconomy', char: 'wen' });
  t.q.push(15, 3);
  t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  t.table.act(DM, { type: 'setConditions', char: 'wen', conditions: [...t.ch('wen').conditions, 'stunned'] });
  assert.ok(!t.ch(k.char).conditions.includes('grappled'));
  assert.match(t.log(), /Kobold is no longer grappled by Wen/);
  // again; the DM puts the kobold out of reach: it ends
  t.table.act(DM, { type: 'setConditions', char: 'wen', conditions: [] });
  t.table.act(DM, { type: 'restoreEconomy', char: 'wen' });
  t.q.push(15, 3);
  t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  assert.ok(t.ch(k.char).conditions.includes('grappled'));
  t.table.act(DM, { type: 'move', token: k.token, x: 6, y: 1 });
  assert.ok(!t.ch(k.char).conditions.includes('grappled'));
  assert.equal(t.ch(k.char).grappledBy, undefined);
});

test('grapple: the grappler drags the creature along at half speed; out of a fight too', () => {
  const t = setup();
  const k = t.place(2, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  t.q.push(15, 3);
  t.use('wen', 'act:grapple', { targets: [k.token] }, P1);
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 5 }).errorKey, 'err.tooFarLeft'); // 20 ft of 15
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 }).ok);
  assert.ok(t.ch(k.char).conditions.includes('grappled'), 'still held');
  const kt = t.tok(k.token);
  assert.ok(Math.max(Math.abs(kt.x - 1), Math.abs(kt.y - 4)) <= 1, `dragged next to Wen (${kt.x},${kt.y})`);
  assert.match(t.log(), /Wen drags Kobold along/);
  t.table.act(DM, { type: 'endCombat' });
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 6, y: 4 }).ok);
  const k2 = t.tok(k.token);
  assert.ok(Math.max(Math.abs(k2.x - 6), Math.abs(k2.y - 4)) <= 1, 'dragged out of a fight too');
});

test('grapple: a monster whose tactics or stat block say "grapple" grabs its target first; a grappled monster tries to break free', () => {
  const t = setup(s => {
    s.library.kob.sheet.features = ['Grappler. It grabs its prey.'];
    s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 4, damage: '1d4+2 slashing' }];
  });
  const k = t.place(2, 1);
  t.q.push(1, 2, 20);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.equal(t.cur(), k.char);
  t.q.push(18, 2); // the grapple: 20 vs Wen's 5
  const r = t.table.act(AI, { type: 'monsterTurn', next: false });
  assert.ok(r.ok, r.error ?? '');
  assert.ok(t.ch('wen').conditions.includes('grappled'), JSON.stringify(r.data));
  assert.equal(t.ch('wen').grappledBy, k.char);
  // held by a bystander, with no foe in reach: it tries to break free instead of standing there
  const u = setup(s => {
    s.library.farmer = { id: 'farmer', side: 'neutral', sheet: sheet('Farmer', { abilities: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }) };
    s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 4, damage: '1d4+2 slashing' }]; // no dagger to throw
  });
  const k2 = u.place(10, 5);
  const fm = u.place(11, 5, 'farmer');
  u.q.push(15, 3);
  assert.ok((u.use(fm.char, 'act:grapple', { targets: [k2.token] }).data as { success: boolean }).success);
  u.q.push(20, 1, 5, 2);
  u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k2.token, fm.token] });
  u.turnTo(k2.char);
  u.q.push(19, 2);
  const r2 = u.table.act(DM, { type: 'monsterTurn', next: false });
  assert.ok((r2.data as { escape?: { escaped: boolean } }).escape?.escaped, JSON.stringify(r2.data));
});

/* ---------------------------------------------------------------------- ready */

test('ready: a player readies an attack for a foe coming within reach; the walk stops there, the player is asked, the reaction goes', () => {
  const t = setup(undefined, true);
  const k = t.place(6, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.equal(t.use('wen', 'act:ready', {}, P1).errorKey, 'err.readyHow');
  assert.equal(t.table.act(P1, { type: 'ready', char: 'wen', action: 'act:talk', trigger: 'reach' }).errorKey, 'err.cantReady');
  assert.equal(t.table.act(P1, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'soon' }).errorKey, 'err.readyTrigger');
  const r = t.table.act(P1, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'reach' });
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.cb().economy.wen.action, false);
  assert.deepEqual(t.ch('wen').ready, { action: 'w:0', trigger: 'reach' });
  assert.match(t.log(), /readies Longsword: when a foe moves within reach/);
  assert.equal(hotbarOf(t.table.state, 'wen').entries.find(e => e.id === 'act:ready')?.disabledMsg !== undefined, true);
  t.turnTo(k.char);
  const m = t.table.act(DM, { type: 'monsterTurn', next: false });
  assert.equal((m.data as { waiting?: string }).waiting, 'reaction');
  assert.ok(t.ch('wen').ask?.ready, 'Wen is asked');
  const hp = t.ch(k.char).sheet.hp.cur;
  t.q.push(15, 5, 2, 1); // Wen's longsword hits for 5 + 3; then the kobold attacks (2: misses)
  assert.ok(t.table.act(P1, { type: 'react', char: 'wen', use: true }).ok);
  assert.equal(t.ch(k.char).sheet.hp.cur, hp - 8);
  assert.equal(t.cb().economy.wen.reaction, false);
  assert.equal(t.ch('wen').ready, undefined);
  assert.match(t.log(), /takes the readied action/);
  assert.ok(t.table.state.log.some(e => e.key === 'log.attack' && e.who === 'Kobold'), 'the kobold\'s turn went on: it attacked');
});

test('ready: an AI-played creature takes it at once; a declined one stays; it lapses when its next turn starts', () => {
  const t = setup(); // Wen's player is offline: the engine decides for her
  const k = t.place(6, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.ok(t.table.act(AI, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'range' }).ok);
  t.turnTo(k.char);
  t.q.push(15, 5);
  t.table.act(DM, { type: 'monsterTurn', next: false });
  assert.ok(t.ch(k.char).sheet.hp.cur < 20, 'hit when it came in range');
  assert.equal(t.ch('wen').ready, undefined);
  // a free-text trigger: the DM fires it; it lapses at Wen's next turn otherwise
  const u = setup(undefined, true);
  const k2 = u.place(2, 1);
  u.q.push(20, 1, 5);
  u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k2.token] });
  assert.equal(u.table.act(P1, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'other' }).errorKey, 'err.readyText');
  assert.ok(u.table.act(P1, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'other', text: 'the kobold pulls the lever' }).ok);
  assert.match(u.log(), /when the kobold pulls the lever/);
  assert.equal(u.table.act(P1, { type: 'readyFire', char: 'wen', target: k2.token }).errorKey, 'err.notAllowed');
  u.turnTo(k2.char);
  u.q.push(15, 5);
  assert.ok(u.table.act(DM, { type: 'readyFire', char: 'wen', target: k2.token }).ok);
  assert.equal(u.ch(k2.char).sheet.hp.cur, 12);
  assert.equal(u.cb().economy.wen.reaction, false);
  // a new round: ready again and let it lapse
  u.turnTo('wen');
  u.table.act(P1, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'attacks' });
  u.turnTo(k2.char);
  u.turnTo('wen');
  assert.equal(u.ch('wen').ready, undefined);
  assert.match(u.log(), /readied action lapses/);
});

test('ready: "attacks" and "acts" triggers fire after the triggering action', () => {
  const t = setup();
  const k = t.place(2, 1);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.ok(t.table.act(DM, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'attacks' }).ok);
  t.turnTo(k.char);
  t.q.push(2, 15, 5); // the kobold misses; Wen's readied swing hits for 8
  t.table.act(DM, { type: 'monsterTurn', next: false });
  assert.equal(t.ch(k.char).sheet.hp.cur, 12);
  assert.equal(t.cb().economy.wen.reaction, false);
  // acts: the chosen creature does anything on its turn
  const u = setup();
  const k2 = u.place(2, 1);
  u.q.push(20, 1, 5);
  u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k2.token] });
  assert.equal(u.table.act(DM, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'acts' }).errorKey, 'err.readyWho');
  assert.ok(u.table.act(DM, { type: 'ready', char: 'wen', action: 'w:0', trigger: 'acts', who: k2.token }).ok);
  u.turnTo(k2.char);
  u.q.push(15, 5, 2);
  u.table.act(DM, { type: 'move', token: k2.token, x: 2, y: 2 });
  assert.equal(u.ch(k2.char).sheet.hp.cur, 20, 'a DM nudge out of the fight economy is not acting');
  u.cb().economy[k2.char].moved = 5;
  u.table.act(DM, { type: 'notes', text: 'tick' });
  assert.equal(u.ch(k2.char).sheet.hp.cur, 12);
});

test('ready: a readied spell spends its slot now and holds concentration; broken concentration loses it', () => {
  const t = setup(s => Object.assign(s.characters.zib.sheet, { classId: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 10 }, spells: ['magic missile', 'bless'] }));
  t.tok('tz').x = 3;
  t.tok('tz').y = 3;
  const k = t.place(6, 3);
  t.q.push(1, 20, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.equal(t.cur(), 'zib');
  assert.ok(t.table.act(DM, { type: 'ready', char: 'zib', action: 'spell:magic missile', trigger: 'attacks' }).ok);
  assert.equal(t.ch('zib').resources?.slot1, 1);
  assert.ok(t.ch('zib').conditions.includes('concentrating'));
  assert.ok(t.ch('zib').effects?.some(e => e.held && e.spell === 'magic missile'));
  t.turnTo(k.char);
  t.q.push(2, 1, 1, 1); // the kobold misses; three darts of 1 + 1
  t.table.act(DM, { type: 'monsterTurn', next: false });
  assert.equal(t.ch(k.char).sheet.hp.cur, 20 - 6);
  assert.equal(t.ch('zib').resources?.slot1, 1, 'no second slot');
  assert.ok(!t.ch('zib').effects?.length);
  assert.ok(!t.ch('zib').conditions.includes('concentrating'));
  // readied again, then hurt: the CON save fails, the spell is lost
  t.turnTo('zib');
  assert.ok(t.table.act(DM, { type: 'ready', char: 'zib', action: 'spell:magic missile', trigger: 'reach' }).ok);
  damage({ ...t.ctx(), rng: () => 1 } as Ctx, t.ch('zib'), 3);
  t.table.act(DM, { type: 'notes', text: 'tick' });
  assert.equal(t.ch('zib').ready, undefined);
  assert.match(t.log(), /readied action is lost/);
});

/* ------------------------------------------------------------------- surprise */

test('surprise: the DM names the surprised; no move or action on their first turn, no reaction until it ends', () => {
  const t = setup();
  const k = t.place(2, 1);
  t.q.push(20, 1, 5);
  const r = t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token], surprised: ['tw'] });
  assert.deepEqual((r.data as { surprised: string[] }).surprised, ['Wen']);
  assert.ok(t.ch('wen').conditions.includes('surprised'));
  assert.equal(t.cb().economy.wen.action, false);
  assert.equal(t.cb().economy.wen.reaction, false);
  assert.equal(moveSpeed(t.ch('wen')), 0);
  assert.equal(t.use('wen', 'w:0', { targets: [k.token] }, P1).errorKey, 'err.actionUsed');
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 }).errorKey, 'err.tooFarLeft');
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.ch('wen').conditions.includes('surprised'));
  assert.equal(t.cb().economy.wen.reaction, true);
  // a surprised monster's turn: the engine does nothing with it
  const u = setup();
  const k2 = u.place(2, 1);
  u.q.push(1, 2, 20);
  u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k2.token], surprised: [k2.token] });
  const m = u.table.act(DM, { type: 'monsterTurn', next: false });
  assert.equal((m.data as { surprised?: boolean }).surprised, true);
  assert.equal(u.ch('wen').sheet.hp.cur, 12);
});

test('surprise: hidden attackers roll Stealth against each foe\'s passive Perception when the fight starts', () => {
  const t = setup();
  const k = t.place(4, 1);
  t.tok(k.token).hidden = true;
  t.q.push(18, 20, 1, 5); // the kobold's Stealth 18 + 2 = 20 against passive 10: Wen and Zib are surprised
  const r = t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.deepEqual((r.data as { surprised: string[] }).surprised, ['Wen', 'Zib']);
  assert.ok(t.table.state.log.some(e => e.key === 'log.ambushStealth' && e.secret));
  // a foe that isn't hidden: nobody is surprised
  const u = setup();
  const a = u.place(4, 1), b = u.place(5, 1);
  u.tok(a.token).hidden = true;
  const r2 = u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', a.token, b.token] });
  assert.equal((r2.data as { surprised?: string[] }).surprised, undefined);
});

/* ------------------------------------------------------------------ hide, help */

test('hide: refused while a foe sees you clearly; cover, a wall or dim light let you try', () => {
  const t = setup();
  t.place(6, 1);
  assert.equal(t.use('wen', 'act:hide').errorKey, 'err.hideSeen');
  t.table.act(DM, { type: 'walls', add: ['3,1'], low: true }); // a crate: half cover
  assert.ok(t.use('wen', 'act:hide').ok);
  t.table.act(DM, { type: 'walls', remove: ['3,1'] });
  assert.equal(t.use('wen', 'act:hide').errorKey, 'err.hideSeen');
  t.table.state.scenes.s1.light = 'dim';
  assert.ok(t.use('wen', 'act:hide').ok);
});

test('help: advantage only against the foe the helper distracted (picked), or on the next ability check', () => {
  const t = setup();
  Object.assign(t.tok('tz'), { x: 3, y: 2 });
  const a = t.place(3, 1), b = t.place(1, 2);
  const help = hotbarOf(t.table.state, 'zib').entries.find(e => e.id === 'act:help')!;
  assert.deepEqual(help.picks?.map(p => p.id), [a.token, 'check']);
  assert.ok(t.use('zib', 'act:help', { targets: ['tw'], item: a.token }).ok);
  assert.match(t.log(), /helps Wen \(advantage on their next attack against Kobold\)/);
  t.q.push(10, 10);
  t.use('wen', 'w:0', { targets: [b.token] });
  assert.doesNotMatch(t.table.state.log.filter(e => e.key === 'log.attack').at(-1)!.text, /helped/);
  assert.ok(t.ch('wen').conditions.includes('helped'), 'kept for the distracted foe');
  t.use('wen', 'w:0', { targets: [a.token] });
  assert.match(t.table.state.log.filter(e => e.key === 'log.attack').at(-1)!.text, /advantage: helped/);
  assert.ok(!t.ch('wen').conditions.includes('helped'));
  assert.equal(t.use('zib', 'act:help', { targets: ['tw'], item: b.token }).errorKey, 'err.helpFoeFar');
  // a check: the next ability check has advantage
  assert.ok(t.use('zib', 'act:help', { targets: ['tw'], item: 'check' }).ok);
  t.table.state.scenes.s1.light = 'dim';
  t.q.push(3, 15);
  t.use('wen', 'act:hide');
  assert.equal(t.events.filter(e => e.type === 'roll' && e.label === 'Stealth (Hide)').at(-1)?.type === 'roll' && (t.events.filter(e => e.type === 'roll' && e.label === 'Stealth (Hide)').at(-1) as { dice: number[] }).dice.length, 2);
  assert.ok(!t.ch('wen').conditions.includes('helped'));
});

/* ------------------------------------------------------------------ exhaustion */

test('exhaustion: levels stack with their effects; HP maximum halves at 4; a long rest takes one off; 6 is death', () => {
  const t = setup();
  const k = t.place(2, 1);
  assert.equal(t.table.act(P1, { type: 'setExhaustion', char: 'wen', level: 2 }).errorKey, 'err.notAllowed');
  t.table.act(DM, { type: 'setExhaustion', char: 'wen', level: 1 });
  assert.deepEqual(t.ch('wen').conditions, ['exhaustion:1']);
  assert.equal(speedOf(t.ch('wen')), 30);
  t.table.act(DM, { type: 'setExhaustion', char: 'wen', delta: 1 });
  assert.equal(speedOf(t.ch('wen')), 15);
  t.table.act(DM, { type: 'setExhaustion', char: 'wen', level: 3 });
  t.q.push(10, 10, 10);
  t.use('wen', 'w:0', { targets: [k.token] });
  assert.match(t.table.state.log.filter(e => e.key === 'log.attack').at(-1)!.text, /disadvantage: exhausted/);
  const r = t.table.act(DM, { type: 'setExhaustion', char: 'wen', level: 4 });
  assert.deepEqual((r.data as { hp: { max: number } }).hp.max, 6);
  assert.ok(t.ch('wen').sheet.hp.cur <= 6);
  t.table.act(DM, { type: 'setExhaustion', char: 'wen', level: 5 });
  assert.equal(speedOf(t.ch('wen')), 0);
  t.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(t.ch('wen').conditions, ['exhaustion:4']);
  t.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(t.ch('wen').conditions, ['exhaustion:3']);
  assert.deepEqual([t.ch('wen').sheet.hp.cur, t.ch('wen').sheet.hp.max], [12, 12]);
  t.table.act(DM, { type: 'setExhaustion', char: 'wen', level: 6 });
  assert.ok(t.ch('wen').conditions.includes('dead'));
  // an exhaustion-immune creature gains none
  const u = setup(s => (s.library.kob.condImmune = ['exhaustion']));
  const k2 = u.place(2, 1);
  u.table.act(DM, { type: 'setExhaustion', char: k2.char, level: 2 });
  assert.ok(!u.ch(k2.char).conditions.some(x => x.startsWith('exhaustion')));
});

/* ------------------------------------------------------------- dash, terrain, cover */

test('dash: Dash with the action and Cunning Action\'s Dash stack (three times the speed)', () => {
  const t = setup(s => Object.assign(s.characters.wen.sheet, { classId: 'rogue', level: 2 }));
  const k = t.place(9, 9);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.ok(t.use('wen', 'act:dash', {}, P1).ok);
  assert.equal(moveSpeed(t.ch('wen')), 60);
  assert.ok(t.use('wen', 'feat:cunning-dash', {}, P1).ok);
  assert.equal(moveSpeed(t.ch('wen')), 90);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 18, y: 1 }).ok, '85 ft');
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.ch('wen').conditions.some(x => x.startsWith('dashing')));
});

test('difficult terrain: the DM paints it (walls rough), moves and previews cost double, crawling through it 3x not 4x, Erase clears it', () => {
  const t = setup();
  const k = t.place(9, 9);
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] });
  assert.equal(t.table.act(P1, { type: 'walls', add: ['2,1'], rough: true }).errorKey, 'err.notAllowed');
  assert.deepEqual(t.table.act(DM, { type: 'walls', add: ['2,1', '3,1'], rough: true }).data, { rough: 2 });
  const sc = t.table.state.scenes.s1;
  assert.deepEqual(sc.rough, ['2,1', '3,1']);
  assert.deepEqual(sc.difficult?.slice().sort(), ['2,1', '3,1']);
  assert.ok(!sc.walls?.length, 'not walls');
  assert.equal(reachable(sc, { x: 1, y: 1 }, 1, 30).find(p => p.x === 3 && p.y === 1)?.ft, 15, 'the preview: one plain step, one into rough ground');
  assert.equal(moveCost(sc, [[1, 1], [2, 1], [3, 1]]), 20);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 3, y: 1 }).ok);
  assert.equal(t.cb().economy.wen.moved, 20);
  // prone, crawling: 5 ft of difficult terrain costs 15
  t.ch('wen').conditions.push('prone');
  t.cb().economy.wen.moved = 0;
  assert.equal(moveCost(sc, [[3, 1], [2, 1]], 1, true), 15);
  assert.equal(reachable(sc, { x: 3, y: 1 }, 1, 15, undefined, true).find(p => p.x === 2 && p.y === 1)?.ft, 15);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 2, y: 1 }).ok);
  assert.equal(t.cb().economy.wen.moved, 15);
  // flyers ignore rough ground like any difficult terrain (shared/monster-actions.ts flyScene)
  assert.equal(moveCost(flyScene(sc), [[1, 1], [2, 1], [3, 1]]), 10);
  // the erase brush takes it away (walls remove + doors)
  t.table.act(DM, { type: 'walls', remove: ['2,1', '3,1'], doors: true });
  assert.equal(t.table.state.scenes.s1.rough, undefined);
  assert.equal(t.table.state.scenes.s1.difficult, undefined);
});

test('cover on DEX saves: a crate between a cone\'s origin and the target is +2 on its save', () => {
  const t = setup(s => {
    Object.assign(s.characters.zib.sheet, { classId: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 10 }, spells: ['burning hands'] });
  });
  Object.assign(t.tok('tz'), { x: 1, y: 5 });
  const k = t.place(3, 5);
  t.table.act(DM, { type: 'walls', add: ['2,5'], low: true });
  const r = t.use('zib', 'spell:burning hands', { at: [3, 5] });
  assert.ok(r.ok, r.error ?? '');
  const save = t.events.filter(e => e.type === 'roll' && e.label === 'DEX save').at(-1) as { expr: string } | undefined;
  assert.equal(save!.expr, '1d20+2+2'); // DEX +2, cover +2
  assert.ok(k);
  // no crate: no cover
  t.table.act(DM, { type: 'walls', remove: ['2,5'] });
  t.table.act(DM, { type: 'rest', kind: 'long' });
  t.use('zib', 'spell:burning hands', { at: [3, 5] });
  const save2 = t.events.filter(e => e.type === 'roll' && e.label === 'DEX save').at(-1) as { expr: string };
  assert.equal(save2.expr, '1d20+2');
});
