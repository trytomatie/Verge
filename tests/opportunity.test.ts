// Opportunity attacks (server/rules/opportunity.ts): leaving a hostile's reach by moving.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (p1, online) at 1,1, a kobold at 2,1, Zib far away at 8,6. Wen's turn first. */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = true;
  s.scenes.s1.tokens.tz.x = 8;
  s.scenes.s1.tokens.tz.y = 6;
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string; char: string };
  q.push(20, 1, 5); // initiative in token order: Wen 20, Zib 1, kobold 5 (Wen, kobold, Zib)
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
  const st = () => table.state;
  const eco = (id: string) => st().combat!.economy[id];
  const tok = (id: string) => st().scenes.s1.tokens[id];
  return { table, q, kob, st, eco, tok };
}

test('opportunity: walking out of a monster\'s reach draws its attack, then the walk goes on', () => {
  const { table, q, kob, st, eco, tok } = setup();
  const hp = st().characters.wen.sheet.hp.cur;
  q.push(15, 3); // kobold dagger: hits AC 13, 3 + 2 damage
  const r = table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 });
  assert.ok(r.ok, r.error ?? "");
  assert.deepEqual([tok('tw').x, tok('tw').y], [1, 4]); // walked on after the attack
  assert.equal(eco(kob.char).reaction, false);
  assert.equal(st().characters.wen.sheet.hp.cur, hp - 5);
  assert.ok(st().log.some(e => e.key === 'log.oaAttack'));
});

test('opportunity: Disengage, a spent reaction or staying in reach draw nothing', () => {
  let t = setup();
  t.table.act(P1, { type: 'use', char: 'wen', action: 'act:disengage' });
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 });
  assert.equal(t.eco(t.kob.char).reaction, true);
  t = setup();
  t.st().combat!.economy[t.kob.char].reaction = false;
  const hp = t.st().characters.wen.sheet.hp.cur;
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 });
  assert.equal(t.st().characters.wen.sheet.hp.cur, hp);
  t = setup();
  t.table.act(P1, { type: 'move', token: 'tw', x: 2, y: 2 }); // still next to it
  assert.equal(t.eco(t.kob.char).reaction, true);
  // the DM moving someone whose turn it isn't (repositioning) provokes nothing either
  t = setup();
  t.table.act(DM, { type: 'move', token: 'tz', x: 3, y: 1 });
  t.table.act(DM, { type: 'move', token: 'tz', x: 8, y: 1 });
  assert.equal(t.eco(t.kob.char).reaction, true);
});

test('opportunity: a reach weapon (10 ft) triggers only when leaving 10 ft', () => {
  const t = setup(s => (s.library.kob.sheet.attacks = [{ name: 'Glaive', bonus: 4, damage: '1d10+2 slashing' }]));
  t.table.act(P1, { type: 'move', token: 'tw', x: 0, y: 1 }); // 10 ft away: still in reach
  assert.equal(t.eco(t.kob.char).reaction, true);
  t.q.push(15, 3);
  t.table.act(P1, { type: 'move', token: 'tw', x: 0, y: 5 });
  assert.equal(t.eco(t.kob.char).reaction, false);
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [0, 5]);
});

test('opportunity: a monster walking away from a player\'s PC pauses for the prompt; yes attacks, then it walks on', () => {
  const t = setup(s => (s.characters.wen.side = 'party'));
  t.table.act(P1, { type: 'nextTurn' }); // the kobold's turn
  const r = t.table.act(DM, { type: 'move', token: t.kob.token, x: 6, y: 1 });
  assert.ok(r.ok, r.error ?? "");
  const ask = t.st().characters.wen.ask;
  assert.equal(ask?.feature, 'opportunity');
  assert.deepEqual([t.tok(t.kob.token).x, t.tok(t.kob.token).y], [2, 1]); // waits where it leaves the reach
  const hp = t.st().characters[t.kob.char].sheet.hp.cur;
  t.q.push(15, 4); // shortsword: hits AC 12, 4 + 3
  assert.ok(t.table.act(P1, { type: 'react', char: 'wen', use: true }).ok);
  assert.equal(t.st().characters[t.kob.char].sheet.hp.cur, hp - 7);
  assert.equal(t.eco('wen').reaction, false);
  assert.deepEqual([t.tok(t.kob.token).x, t.tok(t.kob.token).y], [6, 1]);
});

test('opportunity: a player saying no lets it go; a monster turn waits and runs on after the answer', () => {
  const t = setup();
  t.table.act(P1, { type: 'nextTurn' }); // the kobold's turn
  t.table.act(DM, { type: 'move', token: t.kob.token, x: 6, y: 1 });
  t.table.act(P1, { type: 'react', char: 'wen', use: false });
  assert.equal(t.eco('wen').reaction, true);
  assert.deepEqual([t.tok(t.kob.token).x, t.tok(t.kob.token).y], [6, 1]);

  // a fleeing monster (tactics) provokes; the turn finishes once Wen has answered
  const u = setup();
  u.table.act(DM, { type: 'tactics', text: 'flee below 40' });
  u.table.act(P1, { type: 'nextTurn' });
  const r = u.table.act(DM, { type: 'monsterTurn', next: true });
  assert.equal((r.data as { waiting?: string }).waiting, 'reaction');
  assert.equal(u.st().combat!.turn, 1); // still the kobold's turn
  u.q.push(1); // Wen misses
  u.table.act(P1, { type: 'react', char: 'wen', use: true });
  assert.equal(u.st().combat!.turn, 2); // the monster turn ran on and passed the turn
});

test('opportunity: unanswered by the end of the turn = declined', () => {
  const t = setup();
  t.table.act(P1, { type: 'nextTurn' }); // the kobold's turn
  t.table.act(DM, { type: 'move', token: t.kob.token, x: 6, y: 1 });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.st().characters.wen.ask, undefined);
  assert.equal(t.eco('wen').reaction, true);
  assert.deepEqual([t.tok(t.kob.token).x, t.tok(t.kob.token).y], [2, 1]);
});

test('opportunity: an AI-run PC (no player online) takes it at once; "no opportunity attacks" tactics hold monsters back', () => {
  const t = setup(s => (s.players.p1.online = false));
  t.table.act(P1, { type: 'nextTurn' }); // the kobold's turn
  t.q.push(15, 4);
  t.table.act(DM, { type: 'move', token: t.kob.token, x: 6, y: 1 });
  assert.equal(t.eco('wen').reaction, false);
  const u = setup(s => (s.library.kob.tactics = 'no opportunity attacks'));
  u.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 });
  assert.equal(u.eco(u.kob.char).reaction, true);
});

test('opportunity: WASD steps trigger when crossing out of reach; walking up to attack another (approach) too', () => {
  const t = setup();
  t.q.push(1); // the kobold misses
  t.table.act(DM, { type: 'move', token: 'tw', x: 0.8, y: 1, free: true }); // (players have no WASD in a fight; the DM nudges) still on square 1,1
  assert.equal(t.eco(t.kob.char).reaction, true);
  t.table.act(DM, { type: 'move', token: 'tw', x: 0.4, y: 1, free: true }); // now on 0,1: out of reach
  assert.equal(t.eco(t.kob.char).reaction, false);
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [0.4, 1]);

  const u = setup();
  const far = u.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 1, y: 5 }).data as { token: string; char: string };
  u.table.act(DM, { type: 'joinFight', token: far.token });
  u.q.push(1, 15, 3); // the near kobold misses; Wen hits the far one
  const r = u.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [far.token] });
  assert.ok(r.ok, r.error ?? "");
  assert.equal(u.eco(u.kob.char).reaction, false);
  assert.ok(u.st().characters[far.char].sheet.hp.cur < 30);
});
