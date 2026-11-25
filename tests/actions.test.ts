// Action validation (shared/actions, server/validate.ts): every handler has a schema and every schema a
// handler; wrong types, oversize strings, unknown settings and control characters are refused or cleaned
// before a handler runs, whoever sends the action.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schemaOf } from '../shared/actions/index.ts';
import { clean } from '../shared/actions/base.ts';
import { createTable } from '../server/table.ts';
import { joinPlayer } from '../server/lobby.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
// raw actions, as a websocket or MCP client could send them (the Action type would refuse these at compile time)
const raw = (a: Record<string, unknown>) => a as never;

test('actions: every registered handler has a schema, and every schema a handler (undo / redo live in act())', () => {
  const handlers = new Set([...createTable(makeState()).handlerNames(), 'undo', 'redo']);
  const schemas = new Set(schemaOf.keys());
  assert.deepEqual([...handlers].filter(h => !schemas.has(h)), [], 'handlers without a schema');
  assert.deepEqual([...schemas].filter(s => !handlers.has(s)), [], 'schemas without a handler');
});

test('actions: wrong types are refused with err.badAction and change nothing', () => {
  const table = createTable(makeState());
  const before = JSON.stringify(table.state);
  const bad = (a: Record<string, unknown>, actor: typeof DM | typeof AI | typeof P1 = DM) => {
    const r = table.act(actor, raw(a));
    assert.equal(r.ok, false, JSON.stringify(a));
    assert.equal(r.errorKey, 'err.badAction', JSON.stringify(a));
    return r;
  };
  bad({ type: 'setHp', char: 'zib', hp: 'lots' });
  bad({ type: 'setHp', char: 'zib', hp: NaN });
  bad({ type: 'setHp', char: 'zib', delta: Infinity });
  bad({ type: 'setConditions', char: 'zib', conditions: 'stunned' });
  bad({ type: 'setConditions', char: 'zib', conditions: [{ x: 1 }] });
  bad({ type: 'move', token: 'tw', x: '3', y: 1 });
  bad({ type: 'say', text: 'x'.repeat(5000) }, P1);
  bad({ type: 'say', text: 42 }, P1);
  bad({ type: 'walls', add: Array.from({ length: 100_001 }, () => '1,1') });
  const r = bad({ type: 'settings', patch: { bogus: true } });
  assert.match(r.error!, /settings/);
  bad({ type: 'settings', patch: { prep: 'yes' } });
  bad({ type: 'settings', patch: { aiRole: 'god' } });
  bad({ type: 'settings', patch: { animMs: -5 } });
  bad({ type: 'setSheet', char: 'wen', patch: 'notes' });
  assert.equal(JSON.stringify(table.state), before);
  assert.equal(table.state.characters.zib.sheet.hp.cur, 7);
});

test('actions: not an action at all is refused; unknown types stay unknown', () => {
  const table = createTable(makeState());
  assert.equal(table.act(DM, raw({ type: 5 })).errorKey, 'err.badAction');
  assert.equal(table.act(DM, null as never).errorKey, 'err.badAction');
  assert.match(table.act(DM, raw({ type: 'fly' })).error!, /Unknown action/);
  assert.match(table.act(DM, raw({ type: 'toString' })).error!, /Unknown action/);
});

test('actions: legitimate variety still passes (known settings, fields the schema doesn\'t name are dropped)', () => {
  const table = createTable(makeState());
  assert.equal(table.act(DM, { type: 'settings', patch: { prep: true, enemyHp: 'bar', allowNames: ['Ana'], difficulty: 'hard' } }).ok, true);
  assert.equal(table.state.settings.enemyHp, 'bar');
  assert.equal(table.act(DM, { type: 'setHp', char: 'zib', hp: 3 }).ok, true);
  assert.equal(table.state.characters.zib.sheet.hp.cur, 3);
  assert.equal(table.act(DM, raw({ type: 'setConditions', char: 'zib', conditions: ['prone'], junk: { a: 1 } })).ok, true);
  assert.deepEqual(table.state.characters.zib.conditions, ['prone']);
  assert.equal(table.act(AI, raw({ type: 'ping', x: 1.5, y: 2, who: 'ignored' })).ok, true);
});

test('actions: control characters are stripped, so a player cannot forge a system log line', () => {
  const table = createTable(makeState());
  const forged = '\u0001log.dies\u0001{"name":"Zib"}';
  assert.equal(table.act(P1, { type: 'say', text: forged }).ok, true);
  const e = table.state.log.at(-1)!;
  assert.equal(e.kind, 'say');
  assert.equal(e.key, undefined);
  assert.equal(e.text, 'log.dies{"name":"Zib"}');
  // newlines and tabs stay; other control characters and DEL go
  assert.equal(clean('a\nb\tc\u0000d\u001be\u007ff\r'), 'a\nb\tcdef');
  // the DM side too, and nested strings (notes, free-form sheet patches)
  table.act(DM, { type: 'notes', text: 'x\u0001y' });
  assert.equal(table.state.notes, 'xy');
  table.act(DM, { type: 'setSheet', char: 'wen', patch: { notes: '\u0001log.dies', inventory: ['a\u0001b'] } });
  assert.equal(table.state.characters.wen.sheet.notes, 'log.dies');
  assert.deepEqual(table.state.characters.wen.sheet.inventory, ['ab']);
});

test('actions: login names lose their control characters too', () => {
  const s = makeState();
  assert.equal(joinPlayer(s, '\u0001log.dies\u0001Mo').name, 'log.diesMo');
});
