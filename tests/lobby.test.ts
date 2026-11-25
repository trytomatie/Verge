import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { admitted, joinPlayer, leaveLobby, loginPlayer, requestJoin } from '../server/lobby.ts';
import { lobbyTools } from '../server/lobby-mcp.ts';
import { viewFor } from '../server/view.ts';
import { pickablePcs, stuckPlayers } from '../shared/lobby.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;

test('lobby: without approval names get in; with it new names wait in the queue, known ones go in', () => {
  const s = makeState();
  const a = joinPlayer(s, 'Anna');
  assert.ok(admitted(a));
  s.settings.approval = true;
  const b = joinPlayer(s, ' Bob ');
  assert.equal(b.name, 'Bob');
  assert.equal(b.lobby, 'waiting');
  assert.equal(s.queue.filter(q => q.kind === 'join' && q.from === b.id).length, 1);
  joinPlayer(s, 'bob'); // asking twice: still one request, same player
  assert.equal(s.queue.filter(q => q.kind === 'join').length, 1);
  assert.equal(Object.values(s.players).filter(p => p.name === 'Bob').length, 1);
  assert.ok(admitted(joinPlayer(s, 'chris')), 'known player (fixture) walks in');
  s.settings.allowNames = ['Dora'];
  assert.ok(admitted(joinPlayer(s, 'DORA')), 'always-allowed name');
});

test('lobby: DM approves (always), denies, kicks; the AI only when allowed', () => {
  const s = makeState();
  s.settings.approval = true;
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  const bob = joinPlayer(s, 'Bob'), eve = joinPlayer(s, 'Eve');
  const table = createTable(s);
  assert.equal(table.act(AI, { type: 'approve', player: bob.id }).ok, false, 'AI may not by default');
  assert.equal(table.act({ role: 'player', id: 'p1' }, { type: 'approve', player: bob.id }).ok, false);
  assert.ok(table.act(DM, { type: 'approve', player: bob.id, always: true }).ok);
  let st = table.state;
  assert.ok(admitted(st.players[bob.id]));
  assert.deepEqual(st.settings.allowNames, ['Bob']);
  assert.ok(!st.queue.some(q => q.from === bob.id));
  assert.ok(table.act(DM, { type: 'deny', player: eve.id }).ok);
  assert.equal(table.state.players[eve.id].lobby, 'denied');
  // a denied player who logs in again asks again
  joinPlayer(table.state, 'Eve');
  assert.equal(table.state.players[eve.id].lobby, 'waiting');
  table.state.settings.aiApproves = true;
  assert.ok(table.act(AI, { type: 'approve', player: eve.id }).ok);
  // kick: PC let go, back to needing approval, off the always list
  assert.ok(table.act(DM, { type: 'kick', player: 'p1' }).ok);
  st = table.state;
  assert.equal(st.players.p1.lobby, 'denied');
  assert.equal(st.characters.wen.player, undefined);
  assert.ok(table.act(DM, { type: 'kick', player: bob.id }).ok);
  assert.deepEqual(table.state.settings.allowNames, []);
  assert.equal(joinPlayer(table.state, 'Bob').lobby, 'waiting');
});

const requests = (s: { queue: { kind: string; from?: string }[] }) => s.queue.filter(q => q.kind === 'join');

test('lobby: one request per name, the newest login replaces older ones (a closed browser, a second try)', () => {
  const s = makeState();
  s.settings.approval = true;
  const a = loginPlayer(s, 'Anna') as ReturnType<typeof joinPlayer>;
  assert.equal(loginPlayer(s, 'anna', a.id), a, 'the same browser again (a reload): the same request');
  const b = loginPlayer(s, 'Anna') as ReturnType<typeof joinPlayer>; // another browser, no cookie
  assert.notEqual(b.id, a.id);
  assert.equal(s.players[a.id], undefined, 'the older waiting Anna is gone');
  assert.equal(b.lobby, 'waiting');
  assert.equal(b.claims, undefined, 'a new name, not a claim on the waiting one');
  assert.deepEqual(requests(s).map(q => q.from), [b.id]);
  // claims on a known name: also only the newest
  s.players.p1.online = false;
  const c1 = loginPlayer(s, 'Chris') as ReturnType<typeof joinPlayer>;
  const c2 = loginPlayer(s, 'Chris') as ReturnType<typeof joinPlayer>;
  const c3 = loginPlayer(s, 'Chris') as ReturnType<typeof joinPlayer>;
  assert.ok(!s.players[c1.id] && !s.players[c2.id] && s.players[c3.id]);
  assert.deepEqual(requests(s).map(q => q.from), [b.id, c3.id]);
  assert.ok(admitted(s.players.p1), 'the real Chris is untouched');
});

test('lobby: a request leaves the queue when its page closes and comes back when it connects again', () => {
  const s = makeState();
  s.settings.approval = true;
  const a = joinPlayer(s, 'Anna');
  assert.equal(leaveLobby(s, a.id), true);
  assert.equal(requests(s).length, 0, 'no Let in for a closed browser');
  assert.equal(s.players[a.id].lobby, 'waiting', 'a reload still finds them');
  assert.equal(leaveLobby(s, a.id), false);
  assert.equal(requestJoin(s, a), true);
  assert.equal(requestJoin(s, a), false, 'never twice');
  assert.equal(requests(s).length, 1);
  assert.equal(leaveLobby(s, 'p1'), false, 'players at the table have no request');
  assert.equal(requestJoin(s, s.players.p1), false);
});

test('lobby: a second Let in is refused, so "joins the table" is logged once', () => {
  const s = makeState();
  s.settings.approval = true;
  const a = joinPlayer(s, 'Anna');
  const table = createTable(s);
  assert.ok(table.act(DM, { type: 'approve', player: a.id }).ok);
  assert.equal(table.act(DM, { type: 'approve', player: a.id }).ok, false);
  assert.equal(table.state.log.filter(l => l.key === 'log.approved').length, 1);
});

test('lobby: a player let in with nothing to pick and no permission to create is stuck (the DM gets a notice)', () => {
  const s = makeState();
  const pcs = Object.values(s.characters).filter(c => c.kind === 'pc');
  for (const c of pcs) delete s.characters[c.id]; // a new campaign: no PCs
  s.settings.allowCreate = false;
  const anna = joinPlayer(s, 'Anna');
  anna.online = true;
  s.players.seat1 = { id: 'seat1', name: 'Claude', seat: true, online: true };
  s.settings.approval = true;
  joinPlayer(s, 'Bob').online = true; // still waiting: not the DM's problem yet
  assert.deepEqual(stuckPlayers(s).map(p => p.name), ['Anna'], 'not offline players, AI seats or the lobby');
  s.settings.allowCreate = true;
  assert.deepEqual(stuckPlayers(s), [], 'may create one');
  s.settings.allowCreate = false;
  const wen = pcs[0];
  s.characters[wen.id] = { ...wen, player: undefined };
  assert.deepEqual(pickablePcs(s).map(c => c.id), [wen.id]);
  assert.deepEqual(stuckPlayers(s), [], 'a free PC to pick');
  s.players.p1.online = true;
  s.characters[wen.id].player = 'p1'; // Chris plays it and is here
  assert.deepEqual(pickablePcs(s), []);
  assert.deepEqual(stuckPlayers(s).map(p => p.name), ['Anna'], 'Chris has his PC; Anna has nothing');
  s.players.p1.online = false;
  assert.deepEqual(stuckPlayers(s), [], "an offline player's PC can be taken over");
});

test('lobby: players never see who waits in the lobby', () => {
  const s = makeState();
  s.settings.approval = true;
  const bob = joinPlayer(s, 'Bob');
  const v = viewFor(s, { role: 'player', id: 'p1' });
  assert.ok(!v.players[bob.id]);
  assert.ok(v.players.p1);
  assert.ok(viewFor(s, DM).players[bob.id], 'the DM sees them');
});

test('lobby MCP: approve_player / deny_player by name; campaign tools go through the api', () => {
  const s = makeState();
  s.settings.approval = true;
  s.settings.aiRole = 'full';
  const bob = joinPlayer(s, 'Bob');
  const table = createTable(s);
  const run = (type: string, args: Record<string, unknown> = {}) => {
    const r = table.act(AI, { type, ...args });
    return r.ok ? 'ok' : `Refused: ${r.error}`;
  };
  const calls: string[] = [];
  const tools = lobbyTools({
    run,
    st: () => table.state,
    campaigns: {
      list: () => [{ id: 'a', name: 'Alpha', seed: true, builtIn: true, saved: false }, { id: 'b', name: 'Beta', seed: false, builtIn: false, saved: true }, { id: 'c', name: 'Gem', seed: true, builtIn: false, saved: false }],
      active: () => 'a',
      create: (n, tp) => (calls.push(`create ${n} ${tp}`), { id: 'gamma' }),
      switchTo: id => (calls.push(`switch ${id}`), { id }),
    },
  });
  const tool = (n: string) => tools.find(x => x.name === n)!.fn;
  assert.match(tool('approve_player')({ player: 'bob' }), /Refused/);
  table.state.settings.aiApproves = true;
  assert.equal(tool('approve_player')({ player: 'bob' }), 'ok');
  assert.ok(admitted(table.state.players[bob.id]));
  assert.match(tool('deny_player')({ player: 'nobody' }), /No player/);
  assert.equal(tool('list_campaigns')({}), '- Alpha (a) ACTIVE built-in\n- Beta (b) custom (save only)\n- Gem (c) custom');
  assert.match(tool('switch_campaign')({ campaign: 'bet' }), /Switched to Beta/);
  assert.match(tool('create_campaign')({ name: 'Gamma', template: 'a' }), /Created Gamma \(gamma\)/);
  assert.deepEqual(calls, ['switch b', 'create Gamma a']);
});
