import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { en } from '../shared/i18n/en.ts';
import { fixedRng, roll } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (p1's) at 1,1, Zib at 2,1, a 30 HP kobold placed where asked. Dice from `q` (middle when empty). */
function setup(mut?: (s: GameState) => void, kob: [number, number] = [5, 5]) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: kob[0], y: kob[1] }).data as { token: string; char: string };
  return { table, q, events, k };
}
const attackRolls = (events: GameEvent[]) => events.filter((e): e is Extract<GameEvent, { type: 'roll' }> => e.type === 'roll' && e.label.includes('->'));

test('rules: crit damage doubles dice, or max dice + a roll', () => {
  assert.deepEqual(roll('1d6+3', fixedRng([2]), { crit: true })!.dice, [2, 2]);
  const r = roll('1d6+3', fixedRng([2]), { crit: true, critMax: true })!;
  assert.deepEqual(r.dice, [2, 6]);
  assert.equal(r.total, 11);
  // through the engine: a natural 20 with the table rule on
  const { table, q, events, k } = setup(s => (s.settings.critRule = 'max'), [2, 2]);
  q.push(20, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
  const dmg = events.find((e): e is Extract<GameEvent, { type: 'roll' }> => e.type === 'roll' && e.label.endsWith('damage'))!;
  assert.deepEqual(dmg.dice, [2, 6]);
});

test('rules: flanking gives melee advantage only when switched on and an ally is opposite', () => {
  for (const on of [false, true]) {
    const { table, events, k } = setup(s => {
      s.settings.flanking = on;
      s.scenes.s1.tokens.tw = { ...s.scenes.s1.tokens.tw, x: 2, y: 3 };
      s.scenes.s1.tokens.tz = { ...s.scenes.s1.tokens.tz, x: 4, y: 3 };
    }, [3, 3]);
    assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok);
    assert.equal(attackRolls(events)[0].dice.length, on ? 2 : 1, `flanking ${on}`);
  }
  // an ally next to the target but not opposite: no flanking
  const { table, events, k } = setup(s => {
    s.settings.flanking = true;
    s.scenes.s1.tokens.tw = { ...s.scenes.s1.tokens.tw, x: 2, y: 3 };
    s.scenes.s1.tokens.tz = { ...s.scenes.s1.tokens.tz, x: 3, y: 4 };
  }, [3, 3]);
  table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(attackRolls(events)[0].dice.length, 1);
});

test('rules: players may end their turn unless the DM switched it off', () => {
  const { table, q } = setup(s => (s.settings.playerEndTurn = false));
  q.push(20, 1, 1); // Wen first
  table.act(DM, { type: 'startCombat' });
  const r = table.act(P1, { type: 'nextTurn' });
  assert.equal(r.errorKey, 'err.dmEndsTurns');
  assert.ok(table.act(DM, { type: 'nextTurn' }).ok);
});

test('rules: players roll their own initiative; the PC waits at the end until then', () => {
  const { table, q, k } = setup(s => {
    s.settings.playersRollInit = true;
    s.players.p1.online = true;
  });
  q.push(12, 8); // Zib 12+2, kobold 8+2
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  let order = table.state.combat!.order;
  assert.deepEqual(order.map(o => o.tokenId), ['tz', k.token, 'tw']);
  assert.ok(order[2].waiting);
  q.push(10); // 10+2 = 12: after Zib's 14, before the kobold's 10
  assert.ok(table.act(P1, { type: 'rollInitiative' }).ok);
  order = table.state.combat!.order;
  assert.deepEqual(order.map(o => [o.tokenId, o.init, !!o.waiting]), [['tz', 14, false], ['tw', 12, false], [k.token, 10, false]]);
  assert.equal(table.state.combat!.turn, 0, 'still Zib’s turn');
  assert.equal(table.act(P1, { type: 'rollInitiative' }).errorKey, 'err.initRolled');
  // default: the engine rolls for everyone
  const d = setup(s => (s.players.p1.online = true));
  d.table.act(DM, { type: 'startCombat' });
  assert.ok(d.table.state.combat!.order.every(o => !o.waiting));
});

test('view: enemy HP as percent, bar or hidden; death saves; damage numbers', () => {
  const { table, k } = setup(s => (s.characters.zib.deathSaves = { ok: 1, fail: 2 }), [3, 1]);
  const s = table.state;
  s.characters[k.char].sheet.hp.cur = 20; // 67%
  const hp = () => viewFor(s, P1).characters[k.char].sheet.hp;
  assert.deepEqual(hp(), { cur: 67, max: 100, temp: 0 });
  s.settings.enemyHp = 'bar';
  assert.deepEqual(hp(), { cur: 75, max: 100, temp: 0 });
  s.settings.enemyHp = 'hidden';
  assert.deepEqual(hp(), { cur: 0, max: 0, temp: 0 });
  assert.deepEqual(viewFor(s, P1).characters.zib.deathSaves, { ok: 1, fail: 2 });
  s.settings.deathSavesPublic = false;
  assert.equal(viewFor(s, P1).characters.zib.deathSaves, undefined);
  s.characters.wen.deathSaves = { ok: 0, fail: 1 };
  assert.deepEqual(viewFor(s, P1).characters.wen.deathSaves, { ok: 0, fail: 1 }, 'their own stays');
  const hit: GameEvent = { type: 'damage', token: k.token, amount: 7 };
  assert.deepEqual(eventFor(s, hit), hit);
  s.settings.showDamage = false;
  assert.deepEqual(eventFor(s, hit), { ...hit, amount: 0, noNum: true });
  assert.deepEqual(eventFor(s, { ...hit, heal: true }), { ...hit, heal: true }, 'healing still shows');
});

test('table rules: every toggle and choice has its en text', () => {
  const keys = ['showDamage', 'playerEndTurn', 'hitChance', 'deathSavesPublic', 'flanking', 'playersRollInit', 'dmCalcs', 'enemyHp', 'critRule']
    .flatMap(k => [`rules.${k}`, `rules.${k}.tip`]);
  keys.push('lobby.st.waiting', 'lobby.st.denied');
  assert.deepEqual(keys.filter(k => !Object.hasOwn(en, k)), []);
});
