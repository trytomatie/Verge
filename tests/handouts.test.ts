import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { handoutTools } from '../server/handouts-mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

function setup() {
  const s = makeState();
  s.players.p2 = { id: 'p2', name: 'Ana' };
  return createTable(s);
}
const ids = (v: { handouts?: { id: string }[] }) => (v.handouts || []).map(h => h.id);

test('handouts: DM only, a text or an uploaded picture, validated', () => {
  const table = setup();
  assert.equal(table.act(P1, { type: 'handoutCreate', text: 'hi' }).ok, false);
  assert.match(table.act(DM, { type: 'handoutCreate', title: 'Empty' }).error!, /text or a picture/);
  for (const image of ['https://evil.example/x.png', '/c/../verge.config.json', '/c/maps/x.svg', 'javascript:alert(1)'])
    assert.match(table.act(DM, { type: 'handoutCreate', image }).error!, /uploaded file/, image);
  const r = table.act(DM, { type: 'handoutCreate', title: 'Wanted', image: '/c/maps/wanted-1a2b.png', text: 'Dead or alive' });
  assert.ok(r.ok, String(r.error));
  const h = table.state.handouts![0];
  assert.deepEqual([h.title, h.image, h.text, h.shown], ['Wanted', '/c/maps/wanted-1a2b.png', 'Dead or alive', undefined]);
  assert.equal((r.data as { id: string }).id, h.id);
  assert.equal(table.act(DM, { type: 'handoutCreate', text: 'x' }).ok && table.state.handouts![1].title, 'Handout');
});

test('handouts: players get only the ones shown to them, without the recipient list', () => {
  const table = setup();
  const a = (table.act(DM, { type: 'handoutCreate', title: 'Letter', text: 'Meet me at midnight' }).data as { id: string }).id;
  const b = (table.act(DM, { type: 'handoutCreate', title: 'Map', image: '/c/maps/m.jpg' }).data as { id: string }).id;
  assert.deepEqual(ids(viewFor(table.state, P1)), []); // not shown yet
  assert.match(table.act(DM, { type: 'handoutShow', id: a, to: ['nobody'] }).error!, /No such player/);
  assert.ok(table.act(DM, { type: 'handoutShow', id: a, to: ['p2'] }).ok);
  assert.ok(table.act(DM, { type: 'handoutShow', id: b }).ok); // everyone
  assert.deepEqual(ids(viewFor(table.state, P1)), [b]);
  assert.ok(!JSON.stringify(viewFor(table.state, P1)).includes('midnight'));
  const v2 = viewFor(table.state, P2);
  assert.deepEqual(ids(v2), [a, b]);
  assert.ok(v2.handouts!.every(h => !('to' in h)));
  assert.deepEqual(viewFor(table.state, DM).handouts![0].to, ['p2']);
  // showing again: a newer time (pops up again), to everyone now
  const before = table.state.handouts![0].shown!;
  table.act(DM, { type: 'handoutShow', id: a });
  assert.ok(table.state.handouts![0].shown! > before && table.state.handouts![0].to === undefined);
  assert.deepEqual(ids(viewFor(table.state, P1)), [a, b]);
  assert.ok(table.act(DM, { type: 'handoutRemove', id: a }).ok);
  assert.deepEqual(ids(viewFor(table.state, P1)), [b]);
  assert.equal(table.act(P1, { type: 'handoutRemove', id: b }).ok, false);
});

test('MCP handout: text to a PC by name, a picture file through the map store, refusals', () => {
  const table = setup();
  table.state.characters.wen.player = 'p2';
  table.state.players.p2.charId = 'wen';
  const run = (type: string, args: Record<string, unknown> = {}) => (r => (r.ok ? 'ok' : `Refused: ${r.error}`))(table.act({ role: 'ai' }, { type, ...args }));
  const stored: string[] = [];
  const [tool] = handoutTools({ run, st: () => table.state, storeMap: (b, name) => (stored.push(name), { url: '/c/maps/poster-1.png' }) });
  assert.equal(tool.fn({ title: 'Letter', text: 'Dear Wen', to: ['wen'] }), 'ok');
  assert.deepEqual([ids(viewFor(table.state, P1)).length, ids(viewFor(table.state, P2)).length], [0, 1]);
  assert.match(tool.fn({ text: 'x', to: ['Nobody'] }), /no player or claimed PC called "Nobody"/);
  assert.match(tool.fn({ image_path: 'C:/nope/missing.png' }), /no file at/);
  const file = path.join(os.tmpdir(), `verge-handout-${process.pid}.png`);
  fs.writeFileSync(file, 'png bytes');
  try {
    assert.equal(tool.fn({ title: 'Wanted', image_path: file }), 'ok');
  } finally {
    fs.rmSync(file);
  }
  assert.deepEqual(stored, ['Wanted']);
  assert.equal(table.state.handouts!.at(-1)!.image, '/c/maps/poster-1.png');
  assert.deepEqual(ids(viewFor(table.state, P1)), [table.state.handouts!.at(-1)!.id]);
  assert.equal(tool.fn({ remove: table.state.handouts![0].id }), 'ok');
  assert.equal(table.state.handouts!.length, 1);
});

test('handouts: create and show in one go (the AI tool)', () => {
  const table = setup();
  assert.ok(table.act({ role: 'ai' }, { type: 'handoutCreate', title: 'Note', text: 'For Ana', show: true, to: ['p2'] }).ok);
  assert.deepEqual([ids(viewFor(table.state, P1)).length, ids(viewFor(table.state, P2)).length], [0, 1]);
  assert.equal(table.act(DM, { type: 'handoutCreate', text: 'x', show: true, to: ['zz'] }).ok, false);
  assert.equal(table.state.handouts!.length, 1); // refused = rolled back
});

test('MCP handout: id= shows a prepared handout (campaign DM notes say "show handout h-x")', () => {
  const table = setup();
  table.state.handouts = [{ id: 'h-story', title: 'The levy at night', text: 'Torches on the terraces.', t: 1 }];
  const run = (type: string, args: Record<string, unknown> = {}) => (r => (r.ok ? 'ok' : `Refused: ${r.error}`))(table.act({ role: 'ai' }, { type, ...args }));
  const [tool] = handoutTools({ run, st: () => table.state });
  assert.deepEqual(ids(viewFor(table.state, P1)), []);
  assert.equal(tool.fn({ id: 'h-story' }), 'ok');
  assert.deepEqual(ids(viewFor(table.state, P1)), ['h-story']);
  assert.equal(table.state.handouts.length, 1); // shown, not copied
  assert.match(tool.fn({ id: 'h-nope' }), /No such handout/);
});
