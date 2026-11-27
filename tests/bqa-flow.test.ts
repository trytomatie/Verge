// Battle QA: the fight flow across the table and the AI tools. Who may act when, ending turns, death saves,
// the dead leaving the order, players leaving and coming back, claims mid-fight, the DM's hand on the map,
// gambits, the hotbar against what the engine accepts, save and reload mid-fight, scene switches, rests and
// potions, the player view, and the MCP fight tools (start_combat, next_turn, use_action, look_at_table...).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { migrate } from '../server/store.ts';
import { viewFor, eventFor } from '../server/view.ts';
import { aiTurn } from '../server/aidm.ts';
import { buildEntries, hotbarOf } from '../shared/hotbar.ts';
import { english, msg } from '../shared/i18n/index.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import { CONDITIONS } from '../shared/statblock.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Wen (p1, online, fighter) at 1,1; Zib unclaimed at 2,1; p2 online without a PC; a 20 HP kobold at 3,1.
 *  Dice from `q` (else the middle). Initiative order by the pushed rolls: Wen, Zib, kobold by default. */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Fighter 1' });
  s.characters.wen.player = 'p1';
  Object.assign(s.players.p1, { charId: 'wen', online: true });
  s.players.p2 = { id: 'p2', name: 'Bo', online: true };
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  const fight = (...inits: number[]) => {
    q.push(...(inits.length ? inits : [18, 12, 4]));
    const r = table.act(DM, { type: 'startCombat' });
    assert.ok(r.ok, String(r.error));
    return r;
  };
  const cb = () => table.state.combat!;
  const cur = () => table.state.scenes[table.state.activeScene].tokens[cb().order[cb().turn]?.tokenId]?.charId;
  const ch = (id: string) => table.state.characters[id];
  const log = () => table.state.log.map(e => e.text).join('\n');
  return { table, q, events, kob, fight, cb, cur, ch, log };
}

/* ------------------------------------------------------------------ who may act when */

test('players act only with the PC they play, only on its turn; the DM may act for anyone at any time', () => {
  const t = setup();
  t.fight();
  assert.equal(t.cur(), 'wen');
  // p2 has no PC: nothing of Wen's or Zib's
  assert.equal(t.table.act(P2, { type: 'use', char: 'wen', action: 'act:dodge' }).errorKey, 'err.notYourChar');
  assert.equal(t.table.act(P2, { type: 'use', char: 'zib', action: 'act:dodge' }).errorKey, 'err.notYourChar');
  assert.equal(t.table.act(P2, { type: 'nextTurn' }).errorKey, 'err.notYourTurn');
  assert.equal(t.table.act(P2, { type: 'move', token: 'tz', x: 2, y: 2 }).errorKey, 'err.notYourToken');
  // Wen's player on Wen's turn: yes
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).ok);
  assert.ok(t.table.act(P1, { type: 'nextTurn' }).ok);
  assert.equal(t.cur(), 'zib');
  // Wen off her turn: no action, no move, no ending Zib's turn
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' }).errorKey, 'err.notYourTurn');
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 }).errorKey, 'err.notYourTurn');
  assert.equal(t.table.act(P1, { type: 'nextTurn' }).errorKey, 'err.notYourTurn');
  assert.equal(t.table.act(P1, { type: 'creative', text: 'I throw sand' }).errorKey, 'err.notYourTurn');
  // the DM: for anyone, any time (Wen dodges on Zib's turn)
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'act:dash' }).ok);
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'act:dodge' }).ok);
  assert.equal(t.cur(), 'zib');
});

test('an unclaimed PC\'s turn: the AI plays and ends it, no player can; the AI never acts for a human\'s PC', () => {
  const t = setup(s => (s.settings.aiRole = 'full'));
  t.fight();
  t.table.act(P1, { type: 'nextTurn' });
  assert.equal(t.cur(), 'zib');
  assert.equal(aiTurn(t.table.state)?.name, 'Zib');
  assert.ok(t.table.act(AI, { type: 'use', char: 'zib', action: 'act:dodge' }).ok);
  assert.equal(t.table.act(P1, { type: 'nextTurn' }).errorKey, 'err.notYourTurn');
  assert.ok(t.table.act(AI, { type: 'nextTurn' }).ok);
  assert.equal(t.cur(), t.kob.char);
});

test('players may end their own turn unless the DM switched it off; the DM ending a player\'s turn is logged for them', () => {
  const t = setup(s => (s.settings.playerEndTurn = false));
  t.fight();
  assert.equal(t.table.act(P1, { type: 'nextTurn' }).errorKey, 'err.dmEndsTurns');
  assert.ok(t.table.act(DM, { type: 'nextTurn' }).ok);
  assert.match(t.log(), /ended Wen's turn|Wen's turn/);
  const turn = t.events.filter(e => e.type === 'turn').at(-1) as { ended?: string };
  assert.equal(turn.ended, 'tw');
});

test('out-of-turn: a player\'s reaction entry is not blocked by the turn, its other entries are', () => {
  const t = setup(s => Object.assign(s.characters.wen.sheet, { cls: 'Wizard 1', spells: ['Shield', 'Fire Bolt'] }));
  t.fight();
  t.table.act(P1, { type: 'nextTurn' });
  const hb = hotbarOf(t.table.state, 'wen');
  assert.ok(hb.entries.find(e => e.id === 'spell:fire bolt')?.disabled);
  const shield = hb.entries.find(e => e.id === 'spell:shield');
  assert.equal(shield?.cost, 'reaction');
  assert.ok(!shield?.disabled, 'a reaction may come on any turn');
});

/* --------------------------------------------------------------- death saves, the dead */

test('a death save ends the dying PC\'s turn; one per turn; not on someone else\'s turn; a 20 keeps the turn', () => {
  const t = setup();
  t.fight();
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.ok(t.ch('wen').conditions.includes('down'));
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).errorKey, 'err.downRollSave');
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 }).errorKey, 'err.isDown');
  t.q.push(12);
  const r = t.table.act(P1, { type: 'deathSave' });
  assert.ok(r.ok, String(r.error));
  assert.equal(t.cur(), 'zib', 'the roll ended her turn');
  assert.equal(t.table.act(P1, { type: 'deathSave' }).errorKey, 'err.deathSaveTurn');
  // round 2, her turn again: a 20 gets her up and she keeps the turn
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), 'wen');
  t.q.push(20);
  assert.ok(t.table.act(P1, { type: 'deathSave' }).ok);
  assert.equal(t.cur(), 'wen');
  assert.equal(t.ch('wen').sheet.hp.cur, 1);
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).ok);
});

test('a PC dead from three failed saves and a dead monster take no more turns; the round still counts', () => {
  const t = setup();
  t.fight();
  t.table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  t.ch('zib').deathSaves = { ok: 0, fail: 2 };
  t.table.act(P1, { type: 'nextTurn' });
  assert.equal(t.cur(), 'zib');
  t.q.push(3);
  const r = t.table.act(AI, { type: 'deathSave', char: 'zib' });
  assert.ok(r.ok, String(r.error));
  assert.ok(t.ch('zib').conditions.includes('dead'));
  assert.equal(t.cur(), t.kob.char);
  t.table.act(DM, { type: 'setHp', char: t.kob.char, hp: 0 });
  assert.ok(t.ch(t.kob.char).conditions.includes('dead'));
  // the dead kobold's turn: next goes to Wen in round 2, Zib skipped
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), 'wen');
  assert.equal(t.cb().round, 2);
  t.table.act(P1, { type: 'nextTurn' });
  assert.equal(t.cur(), 'wen', 'only Wen can still take a turn');
  assert.equal(t.cb().round, 3);
  // the dead stay out of the action
  assert.equal(t.table.act(AI, { type: 'use', char: 'zib', action: 'act:dodge' }).errorKey, 'err.isDead');
  assert.equal(t.table.act(AI, { type: 'deathSave', char: 'zib' }).errorKey, 'err.isDead');
});

/* ------------------------------------------------------- leaving, coming back, claims */

test('a player who drops mid-turn and comes back keeps their turn and what is left of it', () => {
  const t = setup();
  t.fight();
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 3 }).ok);
  t.table.state.players.p1.online = false;
  t.table.state.players.p1.online = true;
  assert.equal(t.cur(), 'wen');
  assert.equal(t.cb().economy.wen.moved, 10);
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).ok);
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' }).errorKey, 'err.actionUsed');
});

test('claiming an unclaimed PC on its turn: the player plays the rest of it, the AI may no longer act for it', () => {
  const t = setup(s => (s.settings.aiRole = 'full'));
  t.fight();
  t.table.act(P1, { type: 'nextTurn' });
  assert.ok(t.table.act(AI, { type: 'move', token: 'tz', x: 2, y: 3 }).ok); // the AI walked Zib already
  assert.ok(t.table.act(P2, { type: 'claim', char: 'zib' }).ok);
  assert.equal(aiTurn(t.table.state), undefined);
  assert.ok(t.table.act(P2, { type: 'use', char: 'zib', action: 'act:dodge' }).ok);
  assert.ok(t.table.act(P2, { type: 'nextTurn' }).ok);
  // released mid-fight: the AI plays it again
  assert.ok(t.table.act(P2, { type: 'release' }).ok);
  assert.equal(t.table.act(P2, { type: 'use', char: 'zib', action: 'act:dodge' }).errorKey, 'err.notYourChar');
});

/* ------------------------------------------------------------- the DM's hand on the map */

test('the DM adds a creature mid-fight (joins, the turn stays), a hidden one joins when revealed; removing one keeps the turn', () => {
  const t = setup();
  t.fight();
  t.table.act(P1, { type: 'nextTurn' });
  const before = t.cb().order.length;
  const k2 = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 6 }).data as { token: string; char: string };
  assert.equal(t.cb().order.length, before + 1);
  assert.equal(t.cur(), 'zib');
  const k3 = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 7, y: 6, hidden: true }).data as { token: string };
  assert.ok(!t.cb().order.some(o => o.tokenId === k3.token));
  t.table.act(DM, { type: 'updateToken', token: k3.token, hidden: false });
  assert.ok(t.cb().order.some(o => o.tokenId === k3.token));
  assert.equal(t.cur(), 'zib');
  t.table.act(DM, { type: 'removeToken', token: k2.token });
  assert.ok(!t.cb().order.some(o => o.tokenId === k2.token));
  assert.equal(t.cur(), 'zib');
});

test('the DM drags a fighter by hand mid-fight: no movement spent, walls ignored by lifting; a player cannot walk past their speed', () => {
  const t = setup();
  t.fight();
  assert.ok(t.table.act(DM, { type: 'move', token: 'tw', x: 8, y: 6 }).ok);
  assert.equal(t.cb().economy.wen.moved, 0);
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 2, y: 6 }).errorKey, 'err.tooFarLeft');
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 3, y: 6 }).ok); // 25 ft
  assert.equal(t.cb().economy.wen.moved, 25);
});

/* --------------------------------------------------------------------- gambits */

test('a gambit in a fight: one charge, the ruling spends the action once; a refused one gives the charge back; ruled twice: refused', () => {
  const t = setup();
  t.fight();
  const r = t.table.act(P1, { type: 'creative', text: 'I kick the brazier over' });
  assert.ok(r.ok, String(r.error));
  const qid = (r.data as { queue: string }).queue;
  assert.equal(t.cb().economy.wen.creative, 1);
  t.q.push(15);
  const ok = t.table.act(DM, { type: 'rule', queue: qid, allow: true, check: { skill: 'athletics', dc: 10 } });
  assert.ok(ok.ok, String(ok.error));
  assert.equal(t.cb().economy.wen.action, false);
  assert.equal(t.cb().economy.wen.creative, 1);
  assert.ok(!t.table.act(DM, { type: 'rule', queue: qid, allow: true }).ok, 'the queue item is gone');
  // a bonus-cost gambit: action already gone, the bonus goes now
  const r2 = t.table.act(P1, { type: 'creative', text: 'I shout a warning' });
  assert.equal(t.cb().economy.wen.creative, 0);
  assert.equal(t.table.act(P1, { type: 'creative', text: 'again' }).errorKey, 'err.noGambits');
  t.table.act(DM, { type: 'rule', queue: (r2.data as { queue: string }).queue, allow: false });
  assert.equal(t.cb().economy.wen.creative, 1, 'refused: the charge comes back');
  assert.equal(t.cb().economy.wen.bonus, true, 'refused: nothing spent');
});

test('gambit charges last the whole fight (not refilled each turn) and a new fight starts full', () => {
  const t = setup();
  t.fight();
  t.table.act(P1, { type: 'creative', text: 'one' });
  t.table.act(P1, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), 'wen');
  assert.equal(t.cb().economy.wen.creative, 1);
  t.table.act(DM, { type: 'endCombat' });
  t.fight();
  assert.equal(t.cb().economy.wen.creative, 2);
});

/* --------------------------------------------------------------------- hotbar vs engine */

test('hotbar: Stop concentrating stays usable off the turn, as the engine allows', () => {
  const t = setup(s => {
    Object.assign(s.characters.wen.sheet, { cls: 'Wizard 3', level: 3, spells: ['Hold Person'] });
  });
  t.fight();
  t.q.push(1); // the kobold fails its save
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'spell:hold person', targets: [t.kob.token] }).ok);
  t.table.act(P1, { type: 'nextTurn' });
  const e = hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'act:drop-conc');
  assert.ok(e, 'the entry is there');
  assert.ok(!e.disabled, `usable off the turn (was: ${e.disabled})`);
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:drop-conc' }).ok);
});

test('hotbar: spells that take a minute or more are greyed out in a fight (the engine refuses them), usable out of one', () => {
  const t = setup(s => Object.assign(s.characters.wen.sheet, { cls: 'Wizard 3', level: 3, spells: ['Find Familiar', 'Magic Missile'] }));
  const out = hotbarOf(t.table.state, 'wen').entries.find(e => e.id === 'spell:find familiar');
  assert.ok(out && !out.disabled);
  t.fight();
  const e = hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'spell:find familiar');
  assert.equal(e?.disabled, english(msg('err.castTimeFight')));
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'spell:find familiar', at: [5, 5] }).errorKey, 'err.castTimeFight');
  assert.ok(!hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'spell:magic missile')?.disabled);
});

test('hotbar: every entry shown usable on the turn spends what it says (action, bonus, free) - fighter, potion as a bonus action', () => {
  const t = setup(s => {
    s.settings.potionBonus = true;
    s.characters.wen.sheet.inventory.push('Potion of healing');
    s.characters.wen.sheet.hp.cur = 3;
    Object.assign(s.scenes.s1.tokens.tw, { x: 2, y: 2 }); // next to the kobold (Help needs an enemy within 5 ft)
    s.scenes.s1.light = 'dim'; // Hide works without cover
  });
  t.fight();
  const snap = JSON.stringify(t.table.state);
  for (const e of hotbarOf(t.table.state, 'wen').entries.filter(x => !x.disabled && x.id !== 'act:ready')) { // Ready goes through its own action (tests/bactions.test.ts)
    const tt = createTable(JSON.parse(snap), { rng: () => 10 });
    const targets = e.target === 'token' ? [e.ally ? 'tz' : t.kob.token] : undefined;
    const r = tt.act(P1, { type: 'use', char: 'wen', action: e.id, targets, item: e.options?.[0]?.id });
    assert.ok(r.ok, `${e.id}: ${r.error}`);
    const eco = tt.state.combat!.economy.wen;
    assert.equal(!eco.action, e.cost === 'action', `${e.id} action (${e.cost})`);
    assert.equal(!eco.bonus, e.cost === 'bonus', `${e.id} bonus (${e.cost})`);
  }
  const potion = buildEntries(t.ch('wen'), t.table.state).find(e => e.id === 'item:potion-healing');
  assert.equal(potion?.cost, 'bonus');
});

/* ------------------------------------------------------------ save and reload mid-fight */

test('save and reload mid-fight: the turn, round, economy, effects and concentration come back and play on', () => {
  const t = setup(s => Object.assign(s.characters.wen.sheet, { cls: 'Wizard 3', level: 3, spells: ['Hold Person'] }));
  t.fight();
  t.q.push(1);
  t.table.act(P1, { type: 'use', char: 'wen', action: 'spell:hold person', targets: [t.kob.token] });
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 });
  const saved = JSON.stringify(t.table.state);
  const back = migrate(JSON.parse(saved));
  const t2 = createTable(back, { rng: () => 20 });
  const cb = t2.state.combat!;
  assert.deepEqual([cb.round, cb.turn, cb.economy.wen.action, cb.economy.wen.moved], [1, 0, false, 5]);
  assert.ok(t2.state.characters[t.kob.char].conditions.includes('paralyzed'));
  assert.ok(t2.state.characters.wen.effects?.some(e => e.conc));
  assert.ok(t2.act(P1, { type: 'nextTurn' }).ok);
  assert.ok(t2.act(DM, { type: 'nextTurn' }).ok);
  // the held kobold's turn: the engine plays it (it can't act) and the end-of-turn save may break the hold
  const r = t2.act(DM, { type: 'monsterTurn', next: true });
  assert.ok(r.ok, String(r.error));
  assert.equal(t2.state.combat!.round, 2);
});

/* ------------------------------------------------------------ scenes, rests, items */

test('no scene switch, short or long rest during a fight; after it ends, both work', () => {
  const t = setup();
  t.fight();
  assert.equal(t.table.act(DM, { type: 'scene', id: 's2' }).error, 'End the fight first');
  assert.equal(t.table.act(AI, { type: 'scene', id: 's2' }).error, 'End the fight first');
  assert.equal(t.table.act(DM, { type: 'rest', kind: 'long' }).error, 'End the fight first');
  assert.equal(t.table.act(DM, { type: 'rest', kind: 'short' }).error, 'End the fight first');
  assert.equal(t.table.state.activeScene, 's1');
  t.table.act(DM, { type: 'endCombat' });
  assert.ok(t.table.act(DM, { type: 'rest', kind: 'long' }).ok);
  assert.ok(t.table.act(DM, { type: 'scene', id: 's2', now: true }).ok);
});

test('a potion is an action by default (bonus with the house rule); drinking it in a fight on the turn heals and uses it up', () => {
  const t = setup(s => {
    s.characters.wen.sheet.inventory.push('Potion of healing');
    s.characters.wen.sheet.hp.cur = 2;
  });
  t.fight();
  const e = buildEntries(t.ch('wen'), t.table.state).find(x => x.id === 'item:potion-healing');
  assert.equal(e?.cost, 'action');
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'item:potion-healing' }).ok);
  assert.ok(t.ch('wen').sheet.hp.cur > 2);
  assert.ok(!t.ch('wen').sheet.inventory.includes('Potion of healing'));
  assert.equal(t.cb().economy.wen.action, false);
});

/* ------------------------------------------------------------------- the player view */

test('player view in a fight: no hidden creature in the order or economy, no NPC stats or tactics, the turn of an unseen one is -1', () => {
  const t = setup();
  const hid = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 8, y: 6, hidden: true }).data as { token: string; char: string };
  t.q.push(18, 12, 4, 10);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', t.kob.token, hid.token] });
  t.table.act(DM, { type: 'tactics', text: 'the hidden one waits for the wizard' });
  const v = viewFor(t.table.state, { role: 'player', id: 'p1' });
  assert.ok(!v.combat!.order.some(o => o.tokenId === hid.token));
  assert.ok(!(hid.char in v.combat!.economy));
  assert.equal((v.combat as { tactics?: string }).tactics, undefined);
  assert.equal(v.characters[hid.char], undefined);
  assert.deepEqual(v.characters[t.kob.char].sheet.attacks, []);
  assert.equal(v.library && Object.keys(v.library).length, 0);
  // the hidden one's turn: players see no turn marker
  while (t.table.state.scenes.s1.tokens[t.cb().order[t.cb().turn].tokenId].id !== hid.token) t.table.act(DM, { type: 'nextTurn' });
  assert.equal(viewFor(t.table.state, { role: 'player', id: 'p1' }).combat!.turn, -1);
  const turnEv = t.events.filter(e => e.type === 'turn').at(-1)!;
  assert.equal(eventFor(t.table.state, turnEv, { role: 'player', id: 'p1' }), null);
  assert.ok(!t.table.state.log.filter(e => e.key === 'log.tactics').some(e => !e.secret));
});

test('player view: a hidden fighter is not named in the initiative line players get (the DM\'s line has it), nor when it joins', () => {
  const t = setup();
  const hid = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 8, y: 6, hidden: true }).data as { token: string; char: string };
  t.q.push(18, 12, 4, 10);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', t.kob.token, hid.token] });
  const mine = viewFor(t.table.state, { role: 'player', id: 'p1' }).log.map(e => e.text).join('\n');
  assert.match(mine, /Initiative: Wen 20, Zib 14, Kobold 6$/m);
  assert.doesNotMatch(mine, /Kobold 2/);
  assert.match(viewFor(t.table.state, DM).log.map(e => e.text).join('\n'), /Initiative: .*Kobold 2 12/);
  // a hidden creature the DM adds to the running fight joins unseen
  const late = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7, hidden: true }).data as { token: string };
  assert.ok(t.table.act(DM, { type: 'joinFight', token: late.token }).ok);
  assert.doesNotMatch(viewFor(t.table.state, { role: 'player', id: 'p1' }).log.map(e => e.text).join('\n'), /Kobold 3/);
});

test('player view: another player\'s reaction prompt (the held hit) stays theirs; your own and your battle extra\'s show', () => {
  const t = setup(s => {
    s.characters.zib.player = 'p2';
    s.players.p2.charId = 'zib';
  });
  t.fight();
  t.ch('zib').ask = { spell: 'shield', text: 'Use Shield?' } as never;
  assert.equal(viewFor(t.table.state, { role: 'player', id: 'p1' }).characters.zib.ask, undefined);
  assert.ok(viewFor(t.table.state, { role: 'player', id: 'p2' }).characters.zib.ask);
  t.ch('wen').ask = { spell: 'shield', text: 'Use Shield?' } as never;
  assert.ok(viewFor(t.table.state, { role: 'player', id: 'p1' }).characters.wen.ask);
});

test('no new scene can be switched to mid-fight either (scene add with activate), and a scene change waiting from before stays waiting', () => {
  const t = setup();
  t.fight();
  assert.equal(t.table.act(DM, { type: 'sceneAdd', name: 'Ambush', activate: true }).error, 'End the fight first');
  assert.equal(t.table.state.activeScene, 's1');
  t.table.act(DM, { type: 'endCombat' });
  // asked before the fight: the players' Ready doesn't switch while a fight is on
  t.table.state.players.p1.online = true;
  assert.ok(t.table.act(DM, { type: 'scene', id: 's2' }).ok);
  assert.ok(t.table.state.sceneChange);
  t.fight();
  assert.ok(t.table.act(P1, { type: 'sceneReady' }).ok);
  assert.equal(t.table.state.activeScene, 's1');
});

/* ------------------------------------------------------------------- log keys */

test('fight log keys built at run time exist in English and German', () => {
  const keys = ['log.dash', 'log.dodge', 'log.disengage', ...['all', 'action', 'bonus', 'reaction', 'move', 'gambit'].map(w => `restore.${w}`), 'frag.success', 'frag.failure', ...CONDITIONS.map(c => `cond.${c}`)];
  for (const k of keys) {
    assert.ok(k in en, `en: ${k}`);
    assert.ok(k in de, `de: ${k}`);
  }
});

/* ------------------------------------------------------------- the AI's fight tools (MCP) */

/** A table with the AI DM in full mode over real MCP: Wen (p1, online), Zib unclaimed, a kobold at 3,1. */
async function withMcp(mut?: (s: GameState) => void) {
  const s = makeState();
  s.settings.aiRole = 'full';
  s.characters.wen.player = 'p1';
  Object.assign(s.players.p1, { charId: 'wen', online: true });
  s.players.p2 = { id: 'p2', name: 'Bo', online: true };
  mut?.(s);
  const hub = createHub();
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => hub.push('event', { event: e }) });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  const mcp = createMcp({ table, hub, auth: { checkMcp: tk => tk === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'bqa', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map(c => c.text).join('\n');
  const close = async () => {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  };
  const cur = () => {
    const cb = table.state.combat!;
    return table.state.scenes.s1.tokens[cb.order[cb.turn].tokenId].charId;
  };
  return { table, hub, q, kob, call, close, cur };
}

test('MCP use_action plays an unclaimed PC like a player: only on its turn, one action per turn (the engine leaves the DM side free)', async () => {
  const m = await withMcp();
  try {
    m.q.push(18, 12, 4); // Wen, Zib, kobold
    await m.call('start_combat');
    assert.equal(m.cur(), 'wen');
    assert.match(await m.call('use_action', { char: 'Zib', action: 'Dodge' }), /^Refused: Not your turn/);
    assert.ok(!m.table.state.characters.zib.conditions.includes('dodging'));
    await m.call('next_turn');
    assert.equal(m.cur(), 'zib');
    assert.match(await m.call('use_action', { char: 'Zib', action: 'Dodge' }), /dodges/);
    assert.match(await m.call('use_action', { char: 'Zib', action: 'Dash' }), /^Refused: .*action/i);
    assert.match(await m.call('use_action', { char: 'Wen', action: 'Dodge' }), /played by Chris: never act for them/);
  } finally {
    await m.close();
  }
});

test('MCP death_save: never for a human\'s PC; for a PC the AI plays only on its turn', async () => {
  const m = await withMcp();
  try {
    m.q.push(18, 12, 4);
    await m.call('start_combat');
    m.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
    m.table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
    assert.match(await m.call('death_save', { char: 'Wen' }), /played by Chris: never act for them/);
    assert.equal(m.table.state.characters.wen.deathSaves, undefined);
    assert.match(await m.call('death_save', { char: 'Zib' }), /^Refused: /);
    assert.equal(m.table.state.characters.zib.deathSaves, undefined, 'not on Wen\'s turn');
    m.table.act(DM, { type: 'nextTurn' });
    assert.equal(m.cur(), 'zib');
    assert.match(await m.call('death_save', { char: 'Zib' }), /Death save/);
    assert.equal(m.cur(), m.kob.char, 'the save ended Zib\'s turn');
  } finally {
    await m.close();
  }
});

test('MCP look_at_table fight line: a PC still to roll shows "?", the dead are marked; next_turn and end_combat answer plainly', async () => {
  const m = await withMcp(s => (s.settings.playersRollInit = true));
  try {
    const start = await m.call('start_combat');
    assert.match(start, /Wen \?/);
    let look = await m.call('look_at_table');
    assert.match(look, /order: .*Wen \?/);
    assert.doesNotMatch(look, /order: .*Wen 0/);
    m.table.act(DM, { type: 'setHp', char: m.kob.char, hp: 0 });
    look = await m.call('look_at_table');
    assert.match(look, /order: .*Kobold \d+ \(dead\)/);
    assert.match(look, /Party: .*Zib \(zib, lvl 1\) - unclaimed -> you play it/);
    assert.match(await m.call('next_turn'), /"round":/);
    assert.match(await m.call('end_combat'), /The fight is over/);
    assert.equal(await m.call('next_turn'), 'Refused: No fight');
  } finally {
    await m.close();
  }
});

test('MCP in a fight: set_side turns a fighter, set_hp kills a monster on its turn (skipped after), rest and scene are refused', async () => {
  const m = await withMcp();
  try {
    m.q.push(4, 12, 18); // kobold first
    await m.call('start_combat');
    assert.equal(m.cur(), m.kob.char);
    assert.match(await m.call('rest', { kind: 'short' }), /Refused: End the fight first/);
    assert.match(await m.call('scene', { id: 'Bakery' }), /Refused: End the fight first/);
    assert.equal(m.table.state.activeScene, 's1');
    await m.call('act', { type: 'setSide', args: { char: m.kob.char, side: 'neutral' } });
    assert.match(await m.call('monster_turn', { next: false }), /waits/, 'a neutral kobold has nobody to fight');
    await m.call('act', { type: 'setSide', args: { char: m.kob.char, side: 'enemy' } });
    assert.match(await m.call('set_hp', { char: 'Kobold', hp: 0 }), /Kobold dies/);
    await m.call('next_turn');
    await m.call('next_turn');
    await m.call('next_turn');
    assert.notEqual(m.cur(), m.kob.char);
    assert.match(await m.call('monster_turn', { token: 'Kobold' }), /Refused: /);
  } finally {
    await m.close();
  }
});

test('MCP wait_for_events in a fight: a player\'s death save and the new turn reach the AI', async () => {
  const m = await withMcp();
  try {
    m.q.push(18, 12, 4);
    await m.call('start_combat');
    const since = /since[^:]*: (\d+:\d+)/.exec(await m.call('look_at_table'))![1];
    m.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
    m.q.push(14);
    assert.ok(m.table.act(P1, { type: 'deathSave' }).ok);
    const news = await m.call('wait_for_events', { since, timeout_s: 1 });
    assert.match(news, /Death save: success/);
    assert.match(news, /Turn: Zib/);
  } finally {
    await m.close();
  }
});

/* ------------------------------------------------------------------ AI grants in a fight */

test('AI grants: the AI\'s heal of a dead human PC is refused; a heal that waited while the PC died is not given when allowed', () => {
  const t = setup(s => (s.settings.aiRole = 'full'));
  t.fight();
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.ok(t.table.act(AI, { type: 'setHp', char: 'wen', delta: 5 }).ok);
  const q = t.table.state.queue.find(x => x.kind === 'aiGrant')!;
  assert.ok(q, 'the heal waits for a player');
  t.ch('wen').conditions = ['dead']; // three failed saves while the card waits
  const d = t.table.act(P2, { type: 'aiGrantDecide', id: q.id, ok: true });
  assert.ok(d.ok, String(d.error));
  assert.ok(t.ch('wen').conditions.includes('dead'), 'still dead');
  assert.equal(t.ch('wen').sheet.hp.cur, 0);
  assert.ok(!t.table.state.queue.some(x => x.id === q.id), 'the card is gone');
  assert.match(t.log(), /Wen died meanwhile/);
  // a new heal for the dead PC: refused at once, also with the DM's "AI may give" switch on
  assert.match(String(t.table.act(AI, { type: 'setHp', char: 'wen', delta: 5 }).error), /Wen is dead/);
  t.table.state.settings.aiGrants = true;
  assert.match(String(t.table.act(AI, { type: 'setHp', char: 'wen', hp: 8 }).error), /Wen is dead/);
  assert.ok(t.ch('wen').conditions.includes('dead'));
  assert.ok(t.table.act(AI, { type: 'setHp', char: 'wen', hp: 0 }).ok, 'lowering is still fine');
  // the human DM still can
  assert.ok(t.table.act(DM, { type: 'setHp', char: 'wen', hp: 8 }).ok);
  assert.ok(!t.ch('wen').conditions.includes('dead'));
});

test('AI grants in a fight: damage to a human PC goes through at once; a heal waits, shown to the other player only', () => {
  const t = setup(s => (s.settings.aiRole = 'full'));
  t.fight();
  assert.ok(t.table.act(AI, { type: 'setHp', char: 'wen', delta: -4 }).ok);
  assert.equal(t.ch('wen').sheet.hp.cur, 6);
  t.table.act(AI, { type: 'setHp', char: 'wen', delta: 3 });
  assert.equal(t.ch('wen').sheet.hp.cur, 6);
  const q = t.table.state.queue.find(x => x.kind === 'aiGrant')!;
  assert.ok(viewFor(t.table.state, { role: 'player', id: 'p2' }).queue.some(x => x.id === q.id));
  assert.ok(!viewFor(t.table.state, { role: 'player', id: 'p1' }).queue.some(x => x.id === q.id));
  assert.equal(t.table.act(P1, { type: 'aiGrantDecide', id: q.id, ok: true }).ok, false);
  assert.ok(t.table.act(P2, { type: 'aiGrantDecide', id: q.id, ok: true }).ok);
  assert.equal(t.ch('wen').sheet.hp.cur, 9);
});
