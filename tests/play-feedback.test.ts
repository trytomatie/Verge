// What the table tells people in play: an attack's popup says hit / miss / crit and the damage (server/rules/core.ts
// attackRoll), the curtain (settings.prep) locks what players do on the map (server/table.ts), and the DM ending an
// online player's turn is said in the log and to that player, with one warning press first on the DM screen when the
// player hasn't acted (shared/hotbar.ts idlePlayerTurn, client/src/dm/nextturn.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { eventFor } from '../server/view.ts';
import { idlePlayerTurn } from '../shared/hotbar.ts';
import { holdTurn } from '../client/src/dm/nextturn.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (played by p1, online) at 1,1, a kobold next to her at 0,2. Dice come from `q` in order (the middle of
 *  the die when empty). `sent`: the events as p1's browser gets them, serialized once the action went through. */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = true;
  s.settings.prep = false;
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const sent: GameEvent[] = [];
  const table = createTable(s, {
    rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)),
    onEvent: e => void events.push(e),
    seeEvent: e => {
      const mine = eventFor(table.state, e, P1);
      return () => void (mine && sent.push(JSON.parse(JSON.stringify(mine))));
    },
  });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 0, y: 2 }).data as { token: string; char: string };
  return { table, q, events, sent, kob };
}
test('next turn: the DM (or the AI DM) ending an online player\'s turn says so in the log and to the player', () => {
  const { table, q, events } = setup();
  q.push(15, 10, 5); // Wen, Zib (no player), kobold
  table.act(DM, { type: 'startCombat' });
  const n = table.state.logN;
  assert.equal(table.act(DM, { type: 'nextTurn' }).ok, true);
  const line = table.state.log.find(e => e.n > n && e.key === 'log.dmEndedTurn')!;
  assert.equal(line.text, "The DM ended Wen's turn");
  assert.ok(!line.secret, 'everyone sees it');
  assert.deepEqual(events.filter(e => e.type === 'turn').at(-1), { type: 'turn', token: 'tz', name: 'Zib', ended: 'tw' });
  // Zib has no player: no line; nor when a player ends their own turn
  const n2 = table.state.logN;
  table.act(DM, { type: 'nextTurn' }); // Zib -> kobold
  table.act(AI, { type: 'nextTurn' }); // kobold -> round 2, Wen
  table.act(P1, { type: 'nextTurn' }); // Wen ends her own turn
  assert.equal(table.state.log.filter(e => e.n > n2 && e.key === 'log.dmEndedTurn').length, 0);
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // back to Wen
  assert.equal(table.act(AI, { type: 'nextTurn' }).ok, true, 'the AI DM is never asked anything');
  assert.equal(table.state.log.filter(e => e.n > n2 && e.key === 'log.dmEndedTurn').length, 1);
  // an offline player's PC (the AI plays it): no line
  table.state.players.p1.online = false;
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // Wen again
  const n3 = table.state.logN;
  table.act(DM, { type: 'nextTurn' });
  assert.equal(table.state.log.filter(e => e.n > n3 && e.key === 'log.dmEndedTurn').length, 0);
});

test('next turn on the DM screen: an online player\'s untouched turn asks once; after they acted, or a second press, it goes', () => {
  const { table, q } = setup();
  q.push(15, 10, 5);
  table.act(DM, { type: 'startCombat' });
  assert.equal(idlePlayerTurn(table.state)?.id, 'wen');
  assert.equal(holdTurn(table.state, 1000), 'Wen', 'first press: a warning');
  assert.equal(holdTurn(table.state, 3000), undefined, 'second press within a few seconds: end it');
  assert.equal(holdTurn(table.state, 4000), 'Wen', 'armed only once');
  assert.equal(holdTurn(table.state, 20000), 'Wen', 'too late: it warns again');
  table.act(P1, { type: 'move', token: 'tw', x: 2, y: 2 });
  assert.equal(idlePlayerTurn(table.state), undefined, 'moved: the DM may end it at once');
  assert.equal(holdTurn(table.state, 21000), undefined);
  table.act(DM, { type: 'nextTurn' }); // Zib: no player
  assert.equal(holdTurn(table.state, 22000), undefined);
});

test('curtain: while it is down players cannot act on the map (a clear refusal); the DM can, chat still works', () => {
  const { table, q, kob } = setup(s => (s.settings.prep = true));
  q.push(15, 10, 5);
  assert.equal(table.act(DM, { type: 'startCombat' }).ok, true, 'the DM still runs the table');
  for (const a of [
    { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] },
    { type: 'creative', char: 'wen', text: 'Throw flour in its eyes' },
    { type: 'nextTurn' },
    { type: 'move', token: 'tw', x: 3, y: 3 },
    { type: 'emote', token: 'tw', emote: 'wave' },
  ]) {
    const r = table.act(P1, a);
    assert.equal(r.ok, false, a.type);
    assert.equal(r.errorKey, 'err.curtain', a.type);
    assert.match(r.error!, /curtain down/);
  }
  assert.equal(table.act(P1, { type: 'say', text: 'Ready when you are' }).ok, true);
  table.act(DM, { type: 'settings', patch: { prep: false } });
  q.push(10, 4);
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] }).ok, true, 'curtain up: the bar works again');
});

const rolls = (evs: GameEvent[]) => evs.filter((e): e is Extract<GameEvent, { type: 'roll' }> => e.type === 'roll');

test('attack popup: the roll says hit and the damage, or miss, or crit; the player gets it too', () => {
  const { table, q, sent, kob } = setup();
  q.push(15, 10, 5); // initiative: Wen first
  table.act(DM, { type: 'startCombat' });
  q.push(10, 4); // 15 vs AC 12, 4+3 damage
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] }).ok, true);
  const [atk, dmg] = rolls(sent).slice(-2);
  assert.equal(atk.label, 'Shortsword -> Kobold');
  assert.equal(atk.res, 'hit');
  assert.equal(atk.dmg, 7);
  assert.equal(dmg.res, undefined, 'the damage roll is no attack');
  const again = (...dice: number[]) => {
    table.act(DM, { type: 'restoreEconomy', char: 'wen', what: 'action' });
    q.push(...dice);
    const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.token] });
    assert.equal(r.ok, true, r.error || '');
  };
  again(2); // 7: miss
  const miss = rolls(sent).at(-1)!;
  assert.deepEqual([miss.label, miss.res, miss.dmg], ['Shortsword -> Kobold', 'miss', undefined]);
  again(20, 3, 5); // crit: 2d6+3
  const crit = rolls(sent).at(-2)!;
  assert.deepEqual([crit.res, crit.dmg], ['crit', 11]);
});
