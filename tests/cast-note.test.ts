// Cast notes (shared/spells/notes.ts): an open-ended spell (Minor Illusion, Message...) asks the caster what
// it makes or does; the note goes into the log and, from a player, into the DM queue to rule on. Also the
// AI paths: the AI player's `cast note=` (server/seat-mcp.ts) and the AI DM's `use_action note=` / `rule`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createSeatMcp } from '../server/seat-mcp.ts';
import { createSeatStore } from '../server/seats.ts';
import { createTable } from '../server/table.ts';
import { SPELLS } from '../shared/spells.ts';
import { cleanNote, NOTE_MAX, NOTE_SPELLS, noteAsk } from '../shared/spells/notes.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Zib is p1's wizard with an open-ended cantrip, a 1st-level one and an attack cantrip. */
function wizard(mut?: (s: GameState) => void) {
  const s = makeState();
  s.players.p1.charId = 'zib';
  s.characters.zib.player = 'p1';
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', abilities: { ...s.characters.zib.sheet.abilities, int: 16 }, spells: ['Minor Illusion', 'Fire Bolt', 'Silent Image', 'Magic Missile'] });
  mut?.(s);
  return createTable(s, { rng: () => 1 }); // every die a 1: a Fire Bolt misses, nothing dies between casts
}
const slots1 = (t: ReturnType<typeof wizard>) => t.state.characters.zib.resources?.['slot1'] ?? 0;

test('the list: every noted spell exists, and each question has an English and a German text', () => {
  const keys = Object.keys(NOTE_SPELLS);
  assert.ok(keys.length >= 40, `${keys.length} spells`);
  for (const k of keys) {
    assert.ok(SPELLS[k], `${k}: no such spell`);
    const ask = noteAsk(k)!;
    assert.ok(en[ask] && de[ask], `${k}: ${ask} texts`);
  }
  for (const k of ['minor illusion', 'mage hand', 'prestidigitation', 'thaumaturgy', 'druidcraft', 'message', 'silent image', 'major image', 'disguise self', 'illusory script', 'suggestion', 'phantasmal force', 'seeming', 'programmed illusion'])
    assert.ok(NOTE_SPELLS[k], `${k} is noted`);
  for (const k of ['fire bolt', 'magic missile', 'cure wounds', 'command']) assert.equal(noteAsk(k), undefined, `${k} needs no note`);
  assert.equal(en['note.ask.hand'], 'What does the hand do?');
});

test('cleanNote: one line, no control characters, capped', () => {
  assert.equal(cleanNote('  a dog\nbarks\u0007 '), 'a dog barks');
  assert.equal(cleanNote('x'.repeat(500)).length, NOTE_MAX);
  assert.equal(cleanNote(42), '');
  assert.equal(cleanNote(undefined), '');
});

test('a player casting Minor Illusion without a note is refused; nothing is spent', () => {
  const t = wizard();
  const r = t.act(P1, { type: 'use', char: 'zib', action: 'spell:minor illusion' });
  assert.equal(r.ok, false);
  assert.equal(r.errorKey, 'err.castNote');
  const before = slots1(t);
  assert.equal(t.act(P1, { type: 'use', char: 'zib', action: 'spell:silent image', at: [4, 4], note: '   ' }).errorKey, 'err.castNote');
  assert.equal(slots1(t), before, 'no slot used');
  assert.equal(t.state.queue.length, 0);
  assert.ok(t.act(P1, { type: 'use', char: 'zib', action: 'spell:silent image', at: [4, 4], note: 'a wall' }).ok);
  assert.equal(slots1(t), before + 1, 'with a note the slot is spent');
});

test('with a note: the log line carries it, and the DM queue gets it to rule on', () => {
  const t = wizard();
  const r = t.act(P1, { type: 'use', char: 'zib', action: 'spell:minor illusion', at: [4, 4], note: 'The sound of guards marching <b>closer</b>' });
  assert.ok(r.ok, String(r.error));
  const line = t.state.log.find(e => e.key === 'log.castNote');
  assert.ok(line, 'cast note line');
  assert.equal(line.who, 'Zib');
  assert.equal(line.params?.text, 'The sound of guards marching <b>closer</b>'); // stored as given; the client renders text only
  assert.equal(t.state.queue.length, 1);
  const q = t.state.queue[0];
  assert.equal(q.kind, 'cast');
  assert.equal(q.from, 'p1');
  assert.equal(q.text, 'Zib: Minor Illusion: The sound of guards marching <b>closer</b>');
  // the DM rules on it like a gambit: a check, and the queue item is gone
  const ok = t.act(DM, { type: 'rule', queue: q.id, allow: true, check: { skill: 'Deception', dc: 12 } });
  assert.ok(ok.ok, String(ok.error));
  assert.equal(t.state.queue.length, 0);
  assert.ok(t.state.log.some(e => e.ruling?.queue === q.id), 'the ruling is marked for the player');
});

test('a refused cast note costs no gambit charge back (none was spent); a long note is cut', () => {
  const t = wizard();
  t.act(P1, { type: 'use', char: 'zib', action: 'spell:minor illusion', at: [4, 4], note: 'y'.repeat(400) });
  const q = t.state.queue[0];
  assert.ok(q.text.endsWith('y'.repeat(NOTE_MAX)) && !q.text.endsWith('y'.repeat(NOTE_MAX + 1)));
  assert.ok(t.act(DM, { type: 'rule', queue: q.id, allow: false, text: 'Too big for a minor illusion' }).ok);
  assert.equal(t.state.queue.length, 0);
});

test('normal spells are unaffected: no note needed, a sent note is ignored, nothing queued', () => {
  const t = wizard();
  t.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 1 });
  const kob = Object.values(t.state.scenes.s1.tokens).find(x => x.charId !== 'wen' && x.charId !== 'zib')!;
  assert.ok(t.act(P1, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [kob.id] }).ok);
  assert.ok(t.act(P1, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [kob.id], note: 'whatever' }).ok);
  assert.equal(t.state.queue.length, 0);
  assert.ok(!t.state.log.some(e => e.key === 'log.castNote'));
});

test('the DM side may skip the note; a DM note is logged but not queued', () => {
  const t = wizard();
  assert.ok(t.act(DM, { type: 'use', char: 'zib', action: 'spell:minor illusion', at: [4, 4] }).ok);
  assert.ok(t.act(DM, { type: 'use', char: 'zib', action: 'spell:minor illusion', at: [4, 4], note: 'a barrel' }).ok);
  assert.equal(t.state.queue.length, 0);
  assert.equal(t.state.log.filter(e => e.key === 'log.castNote').length, 1);
});

test('a player only sees their own cast items (view.ts), like gambits', async () => {
  const { viewFor } = await import('../server/view.ts');
  const t = wizard();
  t.act(P1, { type: 'use', char: 'zib', action: 'spell:minor illusion', at: [4, 4], note: 'a crate' });
  t.state.players.p2 = { id: 'p2', name: 'Other' };
  assert.equal(viewFor(t.state, P1).queue.length, 1);
  assert.equal(viewFor(t.state, { role: 'player', id: 'p2' }).queue.length, 0);
});

/* ------------------------------------------------- the AI paths over MCP */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-castnote-'));
const hub = createHub();
const aiTable = wizard(s => {
  s.settings.aiRole = 'full';
  s.characters.zib.player = undefined;
  s.players.p1.charId = undefined; // Zib: an AI player's seat; Wen: unclaimed, the AI DM plays her
  Object.assign(s.characters.wen.sheet, { cls: 'Bard 1', abilities: { ...s.characters.wen.sheet.abilities, cha: 16 }, spells: ['Message', 'Vicious Mockery'] });
});
const store = createSeatStore(path.join(dir, 'ai-seats.json'));
const seats = createSeatMcp({ table: aiTable, hub, seats: store, campaign: () => 'test' });
const dmMcp = createMcp({ table: aiTable, hub, auth: { checkMcp: x => x === 'tok' } });
const server = http.createServer((req, res) => {
  const h = req.url?.startsWith('/mcp/player') ? seats : dmMcp;
  h(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let url = '';
let zibAi: Client, dmAi: Client;
async function connect(p: string, key: string) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url + p), { requestInit: { headers: { authorization: `Bearer ${key}` } } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await c.callTool({ name, arguments: args });
  return r.content.map((x: any) => x.text).join('\n') as string;
}

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const r: any = seats.api('POST', { op: 'add', char: 'zib', label: 'Codex' });
  zibAi = await connect('/mcp/player', r.seats.find((x: any) => x.char === 'zib').key);
  dmAi = await connect('/mcp', 'tok');
});
after(async () => {
  await zibAi.close();
  await dmAi.close();
  seats.stop();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AI player: look marks the spell "note:", cast refuses without one and takes note=', async () => {
  assert.match(await call(zibAi, 'look'), /Minor Illusion \([^)]*note: What does the illusion look or sound like\?/);
  assert.match(await call(zibAi, 'cast', { spell: 'Minor Illusion', at: [4, 4] }), /^Refused: Say what Minor Illusion does/);
  const out = await call(zibAi, 'cast', { spell: 'Minor Illusion', at: [4, 4], note: 'A locked chest that rattles' });
  assert.match(out, /says what Minor Illusion does: "A locked chest that rattles"/);
  const q = aiTable.state.queue.find(x => x.kind === 'cast');
  assert.ok(q && q.from === 'ai-zib' && q.text.includes('A locked chest that rattles'));
});

test('AI DM: look_at_table lists the spell to rule on, rule settles it; use_action passes a note', async () => {
  assert.match(await call(dmAi, 'look_at_table'), /spell to rule on from player Codex: "Zib: Minor Illusion: A locked chest that rattles"/);
  assert.match(await call(dmAi, 'hotbar', { char: 'Wen' }), /Message \[.*note: say what it makes or does/);
  const q = aiTable.state.queue.find(x => x.kind === 'cast')!;
  const r = await call(dmAi, 'rule', { queue: q.id, allow: true, text: 'The chest rattles; the guard looks over' });
  assert.doesNotMatch(r, /Refused/);
  assert.equal(aiTable.state.queue.length, 0);
  const said = await call(dmAi, 'use_action', { char: 'Wen', action: 'Message', targets: ['Zib'], note: 'Zib: run, now' });
  assert.match(said, /says what Message does: "Zib: run, now/);
  assert.equal(aiTable.state.queue.length, 0, 'the DM side queues nothing for itself');
});
