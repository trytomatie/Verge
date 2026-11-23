import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dragFeet, hitDrawing, LIMITS, measureFeet, outlineOf, PALETTE, thinPoints } from '../shared/drawings.ts';
import type { GameEvent } from '../shared/protocol.ts';
import type { Drawing } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;
const pen = { type: 'draw', kind: 'pen', pts: [1, 1, 2, 2, 3, 2], color: PALETTE[2], width: 2 };

function setup() {
  const s = makeState();
  s.players.p2 = { id: 'p2', name: 'Ana' };
  const events: GameEvent[] = [];
  return { table: createTable(s, { onEvent: e => events.push(e) }), events };
}
const drawings = (t: ReturnType<typeof setup>['table']) => t.state.scenes.s1.drawings || [];

test('draw: players and the DM draw; owner and layer are set by the server', () => {
  const { table } = setup();
  const r = table.act(P1, { ...pen, owner: 'dm' });
  assert.ok(r.ok, String(r.error));
  assert.equal((r.data as { id: string }).id, drawings(table)[0].id);
  assert.deepEqual([drawings(table)[0].owner, drawings(table)[0].layer], ['p1', 'players']);
  assert.ok(table.act(DM, { ...pen, layer: 'dm' }).ok);
  assert.ok(table.act(AI, { type: 'draw', kind: 'text', pts: [4, 4], text: '  Trap here  ', color: PALETTE[0], width: 1 }).ok);
  assert.deepEqual(drawings(table).map(d => [d.owner, d.layer, d.text]), [['p1', 'players', undefined], ['dm', 'dm', undefined], ['dm', 'players', 'Trap here']]);
});

test('draw: validation refuses junk and keeps the state', () => {
  const { table } = setup();
  const bad: Record<string, unknown>[] = [
    { kind: 'blob' }, { pts: [1] }, { pts: [1, 'x'] }, { pts: [1, 99] }, { color: '#123456' }, { width: 40 },
    { kind: 'line', pts: [1, 1, 2, 2, 3, 3] }, { kind: 'text', pts: [1, 1], text: '   ' },
    { kind: 'template', pts: [1, 1, 2, 2], shape: 'blob', sizeFt: 20 }, { kind: 'template', pts: [1, 1, 2, 2], shape: 'cone', sizeFt: 9000 },
    { pts: Array.from({ length: LIMITS.penPoints * 2 + 2 }, () => 1) },
  ];
  for (const b of bad) assert.equal(table.act(DM, { ...pen, ...b }).errorKey, 'err.badDrawing', JSON.stringify(b));
  assert.equal(table.act(P1, { ...pen, layer: 'dm' }).errorKey, 'err.notAllowed');
  assert.equal(drawings(table).length, 0);
  const t = table.act(DM, { ...pen, kind: 'template', pts: [1, 1, 4, 1], shape: 'cone', sizeFt: 15.4, text: 'ignored' });
  assert.ok(t.ok);
  assert.deepEqual([drawings(table)[0].sizeFt, drawings(table)[0].text], [15, undefined]);
  assert.equal(table.act(DM, { ...pen, text: 'x'.repeat(500), kind: 'text', pts: [1, 1] }).ok, true);
  assert.equal(drawings(table)[1].text!.length, LIMITS.text);
});

test('draw: the item cap per scene and the DM switch for players', () => {
  const { table } = setup();
  for (let i = 0; i < LIMITS.perScene; i++) table.state.scenes.s1.drawings = [...drawings(table), { id: `d${i}`, owner: 'p1', layer: 'players', kind: 'line', pts: [0, 0, 1, 1], color: PALETTE[0], width: 1 }];
  assert.equal(table.act(P1, pen).errorKey, 'err.drawFull');
  assert.equal(table.act(DM, pen).errorKey, 'err.drawFull');
  table.act(DM, { type: 'clearDrawings', scope: 'all' });
  assert.ok(table.act(DM, { type: 'settings', patch: { noPlayerDraw: true } }).ok);
  assert.equal(table.act(P1, pen).errorKey, 'err.drawOff');
  assert.ok(table.act(DM, pen).ok);
});

test('erase and clear: players only their own, the DM everything (or one layer)', () => {
  const { table } = setup();
  table.act(P1, pen);
  table.act(P2, pen);
  table.act(DM, { ...pen, layer: 'dm' });
  table.act(DM, pen);
  const [a, b, dmOnly] = drawings(table);
  assert.equal(table.act(P1, { type: 'eraseDrawing', id: b.id }).errorKey, 'err.notYourDrawing');
  assert.equal(table.act(P1, { type: 'eraseDrawing', id: dmOnly.id }).errorKey, 'err.noDrawing'); // not even "not yours"
  assert.ok(table.act(P1, { type: 'eraseDrawing', id: a.id }).ok);
  assert.equal(table.act(P2, { type: 'clearDrawings', scope: 'all' }).errorKey, 'err.notAllowed');
  assert.deepEqual(table.act(P2, { type: 'clearDrawings', scope: 'mine' }).data, { removed: 1 });
  assert.equal(drawings(table).length, 2);
  table.act(P1, pen);
  assert.deepEqual(table.act(DM, { type: 'clearDrawings', scope: 'all', layer: 'dm' }).data, { removed: 1 });
  assert.deepEqual(table.act(DM, { type: 'clearDrawings', scope: 'mine' }).data, { removed: 1 }); // the DM's own players-layer one
  assert.ok(table.act(DM, { type: 'eraseDrawing', id: drawings(table)[0].id }).ok); // the DM erases a player's
  assert.equal(table.state.scenes.s1.drawings, undefined);
});

test('view: players never get the DM layer; the DM gets everything', () => {
  const { table } = setup();
  table.act(P1, pen);
  table.act(DM, { ...pen, layer: 'dm', kind: 'text', pts: [5, 5], text: 'Ambush from the north' });
  const pv = viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1;
  assert.deepEqual(pv.drawings!.map(d => d.layer), ['players']);
  assert.ok(!JSON.stringify(viewFor(table.state, { role: 'player', id: 'p2' })).includes('Ambush'));
  assert.equal(viewFor(table.state, DM).scenes.s1.drawings!.length, 2);
});

test('measure: 5e grid feet (diagonals count 5 ft), shared as an event', () => {
  assert.equal(measureFeet(0.5, 0.5, 3.5, 0.5), 15);
  assert.equal(measureFeet(0.5, 0.5, 3.5, 3.5), 15); // diagonal = straight
  assert.equal(measureFeet(0.2, 0.9, 0.8, 0.1), 0); // the same square
  assert.equal(measureFeet(1.5, 1.5, 4.5, 7.5, 10), 60);
  const { table, events } = setup();
  assert.ok(table.act(P1, { type: 'measure', from: [1.5, 1.5], to: [5.5, 3.5] }).ok);
  assert.deepEqual(events.at(-1), { type: 'measure', a: [1.5, 1.5], b: [5.5, 3.5], ft: 20, who: 'Chris' });
  assert.deepEqual(eventFor(table.state, events.at(-1)!), events.at(-1)); // players get it too (no token in it)
  assert.equal(table.act(P1, { type: 'measure', from: [1, 'x'], to: [1, 1] }).errorKey, 'err.badDrawing');
});

test('shapes: 5e templates, hit testing, pen thinning, template size from a drag', () => {
  const t = (shape: Drawing['shape'], sizeFt: number, pts = [2, 2, 5, 2]) => ({ id: 'x', owner: 'dm', layer: 'players' as const, kind: 'template' as const, pts, color: PALETTE[0], width: 1, shape, sizeFt });
  assert.deepEqual(outlineOf(t('sphere', 20)), { circle: [2, 2, 4] });
  assert.deepEqual(outlineOf(t('cube', 10, [2, 2, 1, 5])), { poly: [2, 2, 0, 2, 0, 4, 2, 4] }); // corner on the start, toward the pointer
  assert.deepEqual(outlineOf(t('cone', 15)), { poly: [2, 2, 5, 3.5, 5, 0.5] }); // as wide as it is long
  assert.deepEqual(outlineOf(t('line', 30)), { poly: [2, 2.5, 8, 2.5, 8, 1.5, 2, 1.5] }); // 5 ft wide
  assert.ok(hitDrawing(t('cone', 15), 4, 2, 0.1)); // inside a template
  assert.ok(!hitDrawing(t('cone', 15), 2, 4, 0.1));
  const line = { ...t('cone', 5), kind: 'line' as const, pts: [0, 0, 4, 0] };
  assert.ok(hitDrawing(line, 2, 0.2, 0.3) && !hitDrawing(line, 2, 1, 0.3));
  const ring = { ...line, kind: 'circle' as const, pts: [0, 0, 4, 4] };
  assert.ok(hitDrawing(ring, 4, 2, 0.2) && !hitDrawing(ring, 2, 2, 0.2)); // outline only
  assert.deepEqual(thinPoints([0, 0, 0.01, 0, 0.02, 0, 1, 1, 1.01, 1]), [0, 0, 1, 1, 1.01, 1]); // the last point stays
  assert.deepEqual([dragFeet(0.2, 0), dragFeet(3, 4), dragFeet(4.4, 0, 10)], [5, 25, 45]);
});
