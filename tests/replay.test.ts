// Fight replay: the table records a step after every action and at turn changes (server/replay.ts), the views
// list finished fights and fightFor filters them for players (server/view.ts), and the client turns a step
// into a state for the map renderer (shared/replay.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIGHTS_KEEP, FRAMES_KEEP, FRAMES_TOTAL } from '../server/replay.ts';
import { createTable } from '../server/table.ts';
import { fightFor, viewFor } from '../server/view.ts';
import { replayChar, replayState, stepEvents } from '../shared/replay.ts';
import type { Fight } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen and Zib against a kobold (and a hidden second one with `hidden`); the fight is on. */
function fight(o: { hidden?: boolean } = {}) {
  const s = makeState();
  s.players.p1.online = true;
  const table = createTable(s, { rng: () => 4 });
  assert.equal(table.act(P1, { type: 'claim', char: 'wen' }).ok, true);
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 4 }).data as { token: string; char: string };
  const sneak = o.hidden ? (table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 8, y: 6, hidden: true }).data as { token: string; char: string }) : undefined;
  assert.equal(table.act(DM, { type: 'startCombat' }).ok, true);
  return { table, kob, sneak };
}
const rec = (table: ReturnType<typeof createTable>) => table.state.fights!.at(-1)!;

test('replay: a fight is recorded step by step, from the initiative line to the end', () => {
  const { table, kob } = fight();
  const f = rec(table);
  assert.equal(f.end, undefined);
  assert.equal(f.scene, 's1');
  assert.equal(f.name, 'Cellar');
  assert.equal(f.frames.length, 1);
  assert.ok(f.frames[0].log.some(e => e.key === 'log.initiative'), 'the first step has the initiative line');
  assert.equal(f.frames[0].turn, table.state.combat!.order[0].tokenId);
  assert.deepEqual(Object.keys(f.cast).sort(), ['tw', 'tz', kob.token].sort());
  assert.equal(f.cast.tw.name, 'Wen');
  assert.equal(f.cast[kob.token].kind, 'npc');

  // an action that changes nothing and logs nothing adds no step
  table.act(DM, { type: 'ping', x: 1, y: 1 });
  assert.equal(rec(table).frames.length, 1);

  // the DM moves the kobold and hurts Zib: each is a step with the new position / HP
  table.act(DM, { type: 'move', token: kob.token, x: 5, y: 4 });
  assert.equal(rec(table).frames.at(-1)!.tokens.find(t => t.id === kob.token)!.x, 5);
  table.act(DM, { type: 'setHp', char: 'zib', hp: 3 });
  const zib = rec(table).frames.at(-1)!.tokens.find(t => t.id === 'tz')!;
  assert.deepEqual([zib.hp, zib.max], [3, 7]);

  // a turn change is a step with the new turn
  const n = rec(table).frames.length;
  table.act(DM, { type: 'nextTurn' });
  const after = rec(table).frames.slice(n);
  assert.ok(after.length >= 1);
  assert.equal(after.at(-1)!.turn, table.state.combat!.order[table.state.combat!.turn].tokenId);

  table.act(DM, { type: 'endCombat' });
  const done = rec(table);
  assert.ok(done.end, 'finished');
  assert.equal(done.frames.at(-1)!.turn, undefined);
  assert.ok(done.frames.at(-1)!.log.some(e => e.key === 'log.fightOver'));
  // each log line is in one step only
  const ns = done.frames.flatMap(fr => fr.log.map(e => e.n));
  assert.equal(new Set(ns).size, ns.length);
});

test('replay: views list the finished fights only; the steps come from fightFor', () => {
  const { table } = fight();
  assert.equal(viewFor(table.state, DM).fightList, undefined, 'nothing while the fight is on');
  assert.equal(fightFor(table.state, rec(table).id, DM), undefined);
  table.act(DM, { type: 'endCombat' });
  for (const who of [DM, P1]) {
    const v = viewFor(table.state, who);
    assert.equal(v.fights, undefined, 'no steps in the state sent on every change');
    assert.equal(v.fightList!.length, 1);
    assert.equal(v.fightList![0].name, 'Cellar');
    assert.equal(v.fightList![0].rounds, 1);
  }
  assert.ok(fightFor(table.state, rec(table).id, P1));
  assert.equal(fightFor(table.state, 'nope', P1), undefined);
  // behind the curtain players get no fights
  table.act(DM, { type: 'settings', patch: { prep: true } });
  assert.equal(viewFor(table.state, P1).fightList, undefined);
  assert.equal(fightFor(table.state, rec(table).id, P1), undefined);
});

test('replay: players never get hidden creatures, secret lines or NPC HP numbers', () => {
  const { table, kob, sneak } = fight({ hidden: true });
  table.act(DM, { type: 'tactics', text: 'The hidden kobold waits for the gnome' }); // a secret line
  table.act(DM, { type: 'roll', expr: '1d20', secret: true, label: 'Sneak check' });
  table.act(DM, { type: 'move', token: sneak!.token, x: 8, y: 5 }); // the hidden one moves: nothing a player sees
  table.act(DM, { type: 'setHp', char: kob.char, hp: 2 });
  table.act(DM, { type: 'endCombat' });
  const id = rec(table).id;

  const dm = fightFor(table.state, id, DM)!;
  assert.ok(dm.cast[sneak!.token], 'the DM sees everything');
  assert.ok(dm.frames.some(fr => fr.log.some(e => e.secret)));
  assert.equal(dm.frames.at(-1)!.tokens.find(t => t.id === sneak!.token)!.see, 0);

  const pv = fightFor(table.state, id, P1)!;
  const text = JSON.stringify(pv);
  assert.equal(pv.cast[sneak!.token], undefined, 'never seen: not even its name');
  assert.ok(pv.frames.every(fr => fr.tokens.every(t => t.id !== sneak!.token)));
  assert.ok(!text.includes('gnome') && !text.includes('Sneak check'), 'no secret lines');
  assert.ok(!text.includes('"see"'));
  assert.ok(pv.frames.length < dm.frames.length, 'the hidden kobold\'s step is not a step for players');
  const k = pv.frames.at(-1)!.tokens.find(t => t.id === kob.token)!;
  assert.deepEqual([k.hp, k.max], [40, 100], 'NPC HP as a percentage');
  assert.deepEqual(pv.frames.at(-1)!.tokens.find(t => t.id === 'tz')!.hp, 7, 'PCs in full');
  table.act(DM, { type: 'settings', patch: { enemyHp: 'hidden' } });
  assert.equal(fightFor(table.state, id, P1)!.frames.at(-1)!.tokens.find(t => t.id === kob.token)!.max, 0);
});

test('replay: only the last fights are kept, each up to a number of steps; undo takes the end back', () => {
  const { table, kob } = fight();
  table.act(DM, { type: 'endCombat' });
  const first = rec(table).id;
  table.act(DM, { type: 'undo' });
  assert.equal(rec(table).end, undefined, 'undoing the end: the fight goes on recording');
  assert.equal(viewFor(table.state, DM).fightList, undefined);
  for (let i = 0; i < FRAMES_KEEP + 5; i++) table.act(DM, { type: 'move', token: kob.token, x: 5 + (i % 2), y: 4 });
  assert.equal(rec(table).frames.length, FRAMES_KEEP);
  table.act(DM, { type: 'endCombat' });
  assert.equal(rec(table).id, first);
  // a second long fight: both together are too many steps, so the older one goes
  table.act(DM, { type: 'startCombat' });
  for (let i = 0; i < FRAMES_TOTAL - FRAMES_KEEP + 5; i++) table.act(DM, { type: 'move', token: kob.token, x: 5 + (i % 2), y: 4 });
  assert.equal(table.state.fights!.length, 1);
  assert.notEqual(rec(table).id, first);
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'undo' });
  table.act(DM, { type: 'undo' }); // back before the second fight: the first one is there again
  assert.equal(rec(table).id, first);
  for (let i = 0; i < FIGHTS_KEEP + 1; i++) (table.act(DM, { type: 'startCombat' }), table.act(DM, { type: 'endCombat' }));
  assert.equal(table.state.fights!.length, FIGHTS_KEEP);
  assert.ok(!table.state.fights!.some(f => f.id === first), 'the oldest went');
});

test('replay: a step as a state for the map renderer, and the hits between steps', () => {
  const { table, kob } = fight();
  table.act(DM, { type: 'move', token: kob.token, x: 3, y: 1 });
  table.act(DM, { type: 'setHp', char: 'wen', hp: 4 });
  table.act(DM, { type: 'endCombat' });
  const f = fightFor(table.state, rec(table).id, P1)!;
  const live = viewFor(table.state, P1);

  const s0 = replayState(live, f, 0);
  const sc0 = s0.scenes[s0.activeScene];
  assert.equal(sc0.tokens[kob.token].x, 6);
  assert.equal(s0.characters[replayChar('tw')].sheet.hp.cur, 10);
  assert.equal(s0.combat!.order[s0.combat!.turn].tokenId, f.frames[0].turn);
  assert.equal(s0.characters.wen, undefined, 'no live sheets: only what the replay knows');

  const last = f.frames.length - 1;
  const s1 = replayState(live, f, last);
  assert.equal(s1.scenes.s1.tokens[kob.token].x, 3);
  assert.equal(s1.characters[replayChar('tw')].sheet.hp.cur, 4);
  assert.equal(s1.combat!.turn, -1, 'after the end: nobody\'s turn');
  assert.deepEqual(replayState(live, f, 999).scenes.s1.tokens, s1.scenes.s1.tokens, 'clamped');

  const hit = f.frames.findIndex(fr => fr.tokens.find(t => t.id === 'tw')!.hp === 4);
  assert.deepEqual(stepEvents(f, f.frames[hit - 1], f.frames[hit], false), [{ type: 'damage', token: 'tw', amount: 6 }]);

  // the party moved on: the recorded map and the fog at the fight's end
  const gone: Fight = { ...f, fog: undefined };
  const elsewhere = { ...live, activeScene: 's2', scenes: {} };
  const s2 = replayState(elsewhere, gone, 0);
  assert.equal(s2.activeScene, 's1');
  assert.equal(s2.scenes.s1.grid.cols, 10);
  assert.equal(s2.scenes.s1.fog, undefined);
  const fogged = replayState(elsewhere, { ...f, fog: '' }, 0);
  assert.deepEqual(fogged.scenes.s1.fog, { revealed: [] });
});

test('replay: in the dark each player gets only what their own PCs saw then', () => {
  const s = makeState();
  s.scenes.s1.light = 'dark';
  s.characters.wen.sheet.inventory.push('Torch');
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.zib.player = 'p2';
  s.players.p2 = { id: 'p2', name: 'Dana', charId: 'zib' };
  s.scenes.s1.walls = [0, 1, 2, 3, 4, 5, 6, 7].map(y => `5,${y}`); // Zib behind a wall, away from the torch
  Object.assign(s.scenes.s1.tokens.tz, { x: 7, y: 1 });
  const table = createTable(s, { rng: () => 4 });
  const near = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string };
  const far = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }).data as { token: string };
  table.act(DM, { type: 'startCombat' });
  table.act(DM, { type: 'endCombat' });
  const f = rec(table);
  const first = f.frames[0].tokens;
  assert.deepEqual(first.find(t => t.id === near.token)!.see, ['p1'], 'Wen has the torch');
  assert.equal(first.find(t => t.id === far.token)!.see, 0);
  assert.equal(first.find(t => t.id === 'tz')!.see, undefined, 'PCs: everyone');
  assert.ok(fightFor(table.state, f.id, P1)!.cast[near.token]);
  assert.equal(fightFor(table.state, f.id, { role: 'player', id: 'p2' })!.cast[near.token], undefined);
});
