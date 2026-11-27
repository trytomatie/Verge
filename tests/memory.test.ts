// What characters remember (server/memory.ts, server/memory-mcp.ts): the handlers, the player view, save /
// load / export, library copies sharing their template's memory, the cap that folds old facts, the AI's
// context block when a character with memory talks, and the DM notes showing their newest part.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { campaignStore } from '../server/campaigns.ts';
import { load, makeSaver } from '../server/store.ts';
import { autoPin, autoTags, createMemoryContext, fold, MAX_FACTS, memoryBlock, recallText, sameNote, tail, talkersIn } from '../server/memory.ts';
import type { GameState, Memory } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => {
  mcp(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  table.act(P1, { type: 'claim', char: 'wen' });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('remember, feel, recall, forget over MCP; the AI\'s changes leave a secret log line for the DM', async () => {
  assert.match(await call('remember', { char: 'Zib', text: 'Wen gave her a silver locket', about: ['Wen'], pin: true }), /Zib remembers \[f1\]\* Wen gave her a silver locket/);
  assert.match(await call('remember', { char: 'zib', text: 'Promised to keep the map secret' }), /\[f2\]/);
  // the AI is held to the relationship rules (server/romance.ts; more in tests/romance.test.ts)
  assert.match(await call('feel', { char: 'Zib', toward: 'Wen', delta: 10, label: 'grateful' }), /Zib toward Wen: 10 \(grateful\)/);
  assert.match(await call('feel', { char: 'Zib', toward: 'Wen', delta: 200 }), /Zib toward Wen: 20 \(grateful\)\nNote: \+10 at most per change/, 'clamped, label kept');
  const capped = await call('feel', { char: 'Zib', toward: 'Wen', score: 40, label: 'romance' });
  assert.match(capped, /Zib toward Wen: 25 \(grateful\)/);
  assert.match(capped, /only 5 left in this scene/);
  assert.match(capped, /label "romance" not set/);
  assert.match(await call('feel', { char: 'Zib', toward: 'Wen', delta: 1, score: 3 }), /not both/);
  assert.match(await call('remember', { char: 'Zib', summary: 'Wen\'s quiet admirer' }), /Summary of Zib: Wen's quiet admirer/);
  const r = await call('recall', { char: 'Zib' });
  assert.match(r, /Summary: "Wen's quiet admirer"/);
  assert.match(r, /Feelings: Wen \+25 grateful/);
  assert.match(r, /\[f1\]\* \d{4}-\d\d-\d\d "Wen gave her a silver locket" \(about Wen\)/);
  assert.match(r, /\[f2\] .*Promised to keep the map secret/);
  assert.match(await call('forget', { char: 'Zib', fact: 'f2' }), /Zib forgot f2/);
  assert.match(await call('forget', { char: 'Zib', fact: 'f2' }), /no fact f2/);
  assert.doesNotMatch(await call('recall', { char: 'Zib' }), /map secret/);
  assert.match(await call('remember', { char: 'Nobody', text: 'x' }), /No character "Nobody"/);
  assert.match(await call('recall', { char: 'Wen' }), /Wen remembers nothing yet/);
  const lines = table.state.log.filter(e => e.text.startsWith('Memory:'));
  assert.ok(lines.length >= 3 && lines.every(e => e.secret), 'secret DM-only lines');
  assert.ok(lines.some(e => e.text === 'Memory: Zib remembers: Wen gave her a silver locket' && e.key === 'log.memory'));
  assert.ok(lines.some(e => /Memory: Zib → Wen: 10 \(\+10\), grateful/.test(e.text)));
  assert.ok(!viewFor(table.state, { role: 'player', id: 'p1' }).log.some(e => e.text.startsWith('Memory:')));
  // the DM's own edits through the card leave no log line
  const n = table.state.log.length;
  assert.equal(table.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Hates rain' }).ok, true);
  assert.equal(table.state.log.length, n);
  assert.equal(table.act(P1, { type: 'memoryRemember', char: 'zib', text: 'x' }).ok, false, 'players cannot write memories');
});

test('say / talk remember=: the speaker keeps the fact in the same call', async () => {
  const facts = () => table.state.memory?.zib?.facts || [];
  assert.match(await call('say', { token: 'tz', text: 'You owe me one.', remember: 'Wen owes her a favour' }), /Zib remembers \[f\d+\] \(pinned\) Wen owes her a favour/);
  assert.equal(facts().at(-1)?.text, 'Wen owes her a favour');
  assert.match(await call('say', { as: 'zib', text: 'Hm.', remember: 'Saw the cellar door open' }), /Zib remembers .*cellar door/, 'as= finds the character by name');
  const n = facts().length;
  const lone = await call('say', { as: 'A voice', text: 'Turn back.', remember: 'x' });
  assert.match(lone, /Not remembered: no one character or library NPC is called "A voice"/);
  assert.ok(table.state.log.some(e => /Turn back/.test(e.text)), 'the line is still said');
  assert.doesNotMatch(await call('say', { token: 'tz', text: 'Quiet now.' }), /remembers/, 'no remember, no fact');
  // a stand-in word instead of the line is refused and never reaches the log (session: "placeholder" to a tree)
  for (const text of ['placeholder', ' TODO ', '...']) assert.match(await call('say', { token: 'tz', text }), /^Refused: .*placeholder/);
  assert.match(await call('narrate', { text: 'Placeholder.' }), /^Refused/);
  assert.ok(!table.state.log.some(e => /^\W*(placeholder|todo|\.\.\.)\W*$/i.test(e.text)), 'nothing logged');
  assert.doesNotMatch(await call('say', { token: 'tz', text: 'The placeholder stone is gone.' }), /Refused/, 'the word inside a real line is fine');
  assert.equal(facts().length, n);
  const t = await call('talk', { npc: 'Zib', token: 'tz', line: 'Will you come back?', to: 'Wen', options: [{ text: 'Yes' }, { text: 'No' }], remember: 'Wen promised to come back' });
  assert.match(t, /Zib remembers \[f\d+\] \(pinned\) Wen promised to come back/);
  assert.deepEqual(facts().at(-1)?.about, ['wen'], 'talk: about the answering PC');
  await call('talk_end');
  // say to=: said to that PC ("Zib → Wen", which wakes an AI player), and the fact is about them
  assert.match(await call('say', { token: 'tz', text: 'Still owe me.', to: 'tw', remember: 'Wen still owes the favour' }), /Zib remembers .*still owes/);
  assert.deepEqual(facts().at(-1)?.about, ['wen'], 'say to=: about the PC spoken to');
  assert.equal(table.state.log.findLast(e => e.kind === 'say')?.who, 'Zib → Wen');
  assert.equal(facts().at(-1)?.pin, true, 'a debt pins itself');
  assert.match(await call('say', { token: 'tz', text: 'Tell her.', to: 'tw', remember: 'Told Wen her own real name', about: ['Zib'] }), /Zib remembers \[f\d+\] Told Wen/);
  assert.deepEqual(facts().at(-1)?.about, undefined, 'about= wins over to= (here: herself, which is no about)');
  assert.equal(facts().at(-1)?.pin, undefined, 'no promise, no pin');
  assert.match(await call('say', { token: 'tz', text: 'Hm.', remember: 'x', about: ['Nobody'] }), /Not remembered: about /);
  // as= another name than the token's character: the note (and the voice) follow the name, not Zib
  const n2 = facts().length;
  assert.match(await call('say', { token: 'tz', as: 'Orc soldier', text: 'Grr.', remember: 'x' }), /Not remembered: no one character or library NPC is called "Orc soldier"/);
  assert.equal(facts().length, n2);
  // tags ride along; a talk line with a promise and no remember= gets a reminder
  assert.match(await call('say', { token: 'tz', text: 'North.', remember: 'Saw the wagon go north', tags: ['wagon'] }), /Saw the wagon go north" ?#wagon|Saw the wagon go north #wagon/);
  const hint = await call('talk', { npc: 'Zib', token: 'tz', line: 'I promise you a share.', to: 'Wen', options: [{ text: 'Deal' }] });
  assert.match(hint, /This line has a promise or a debt in it/);
  assert.doesNotMatch(await call('talk', { npc: 'Zib', token: 'tz', line: 'Deal, then.', to: 'Wen', options: [{ text: 'Ok' }], remember: 'Promised Wen a share' }), /This line has a promise/);
  await call('talk_end');
  // say shows the speaker's memory block like talk, when it is news (here: changed outside the tools)
  table.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Breakfast is on her tomorrow', pin: true });
  const sb = await call('say', { token: 'tz', text: 'Morning.' });
  assert.match(sb, /Memory of Zib .*Breakfast is on her tomorrow/);
  assert.doesNotMatch(await call('say', { token: 'tz', text: 'Well?' }), /Memory of Zib/, 'once, not on every line');
  // a speaker without a token: a library NPC by name, like the remember tool (say as= and talk npc=)
  table.state.library['cellar-rat'] = { ...table.state.library.kob, id: 'cellar-rat', sheet: { ...table.state.library.kob.sheet, name: 'Cellar Rat' } }; // its own NPC: the later tests use the kobold
  assert.match(await call('say', { as: 'Cellar Rat', text: 'Squeak!', remember: 'The rogue threw bread at him' }), /Cellar Rat remembers \[f\d+\] The rogue threw bread/);
  assert.match(await call('talk', { npc: 'cellar', line: 'Squeak?', to: 'Wen', options: [{ text: 'No.' }], remember: 'Wen has nothing to eat' }), /Cellar Rat remembers .*nothing to eat/);
  assert.deepEqual(table.state.memory?.['lib:cellar-rat']?.facts.map(f => f.text), ['The rogue threw bread at him', 'Wen has nothing to eat']);
  // a word inside a name is not that NPC: an unnamed extra called "Rat" stays nobody
  assert.match(await call('say', { as: 'Rat', text: 'Squeak.', remember: 'x' }), /Not remembered: no one/);
  assert.equal(table.state.memory?.['lib:cellar-rat']?.facts.length, 2);
  await call('talk_end');
  delete table.state.library['cellar-rat'];
  delete table.state.memory!['lib:cellar-rat'];
});

test('an AI seat\'s own notes stay the player\'s: no new block for the DM, left out of it', () => {
  const t = createTable(makeState());
  t.act(P1, { type: 'claim', char: 'wen' });
  t.act(DM, { type: 'memoryRemember', char: 'wen', text: 'Owes Zib a favour' });
  const ctx = createMemoryContext();
  assert.equal(ctx.lines(t.state, ['wen']).length, 1);
  assert.equal(t.act(P1, { type: 'memoryRemember', char: 'wen', text: 'Round 3: stabbed a kobold' }).ok, true);
  assert.deepEqual(ctx.lines(t.state, ['wen']), [], 'a player note is no change for the DM context');
  assert.doesNotMatch(memoryBlock(t.state, 'wen'), /stabbed/, 'and not in the block');
  assert.match(memoryBlock(t.state, 'wen'), /Owes Zib a favour/);
  const t2 = createTable(makeState());
  t2.act(P1, { type: 'claim', char: 'wen' });
  t2.act(P1, { type: 'memoryRemember', char: 'wen', text: 'Only mine' });
  assert.equal(memoryBlock(t2.state, 'wen'), '', 'only player notes: no block at all');
  assert.deepEqual(createMemoryContext().lines(t2.state, ['wen']), []);
});

test('players never get memories; the DM does', () => {
  assert.ok(table.state.memory?.zib);
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).memory, undefined);
  assert.ok(viewFor(table.state, { role: 'dm' }).memory?.zib);
});

test('edit, pin and summary handlers; pins are kept (a runaway cap only)', () => {
  const t = createTable(makeState());
  t.act(DM, { type: 'memoryRemember', char: 'wen', text: 'Owes Zib a favour' });
  assert.equal(t.act(DM, { type: 'memoryEdit', char: 'wen', fact: 'f1', text: 'Owes Zib two favours', pin: true, about: ['zib'] }).ok, true);
  const m = t.state.memory!.wen;
  assert.deepEqual(m.facts[0], { ...m.facts[0], text: 'Owes Zib two favours', pin: true, about: ['zib'] });
  assert.equal(t.act(DM, { type: 'memoryEdit', char: 'wen', fact: 'f1', pin: false }).ok, true);
  assert.equal(t.state.memory!.wen.facts[0].pin, undefined);
  assert.equal(t.act(DM, { type: 'memoryEdit', char: 'wen', fact: 'f9', text: 'x' }).ok, false);
  assert.equal(t.act(DM, { type: 'memoryEdit', char: 'wen', fact: 'f1', text: '  ' }).ok, false);
  t.act(DM, { type: 'memorySummary', char: 'wen', summary: 'The party\'s rogue' });
  assert.equal(t.state.memory!.wen.summary, "The party's rogue");
  t.act(DM, { type: 'memorySummary', char: 'wen', summary: '' });
  assert.equal(t.state.memory!.wen.summary, undefined);
  t.act(DM, { type: 'memoryFeel', char: 'wen', toward: 'zib', score: -30, label: 'rival' });
  t.act(DM, { type: 'memoryFeel', char: 'wen', toward: 'zib', clear: true });
  assert.deepEqual(t.state.memory!.wen.feelings, {});
  for (let i = 0; i < 200; i++) t.act(DM, { type: 'memoryRemember', char: 'wen', text: `pin ${i}`, pin: true });
  assert.equal(t.state.memory!.wen.facts.filter(f => f.pin).length, 200, 'pins never fold away');
  assert.match(t.act(DM, { type: 'memoryRemember', char: 'wen', text: 'one more', pin: true }).error!, /200 pinned/);
});

test('tags: given ones cleaned, promise / debt / kept added by themselves; auto-pin skips kept promises and testimony', () => {
  const t = createTable(makeState());
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Saw the wagon leave', tags: ['Wagon', ' North Gate!', 'wagon'] });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Promised Wen a free round' });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Wen owes her five silver' });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Poured the free round she promised, keeping her word' });
  const f = t.state.memory!.zib.facts;
  assert.deepEqual(f.map(x => x.tags), [['wagon', 'north gate'], ['promise'], ['debt'], ['kept']]);
  assert.equal(t.act(DM, { type: 'memoryEdit', char: 'zib', fact: f[0].id, tags: [] }).ok, true);
  assert.equal(t.state.memory!.zib.facts[0].tags, undefined, 'tags: [] clears');
  assert.deepEqual(autoTags('Haruhiro swore to her the wagon left by the north gate'), [], 'testimony is no vow');
  assert.deepEqual(autoTags('Haruhiro swore to bring the wagon back'), ['promise']);
  assert.deepEqual(autoTags('Paid the party five silver each, keeping the promise'), ['kept']);
  assert.equal(autoPin(t.state, 'zib', 'Paid the party five silver each, keeping the promise'), false);
  assert.equal(autoPin(t.state, 'zib', 'She promised to look into it'), true);
});

test('many pins: the block shows the newest two and the tags; recall tag= reads only those', () => {
  const t = createTable(makeState());
  t.act(P1, { type: 'claim', char: 'wen' });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Promised Wen a free round', pin: true, about: ['wen'] });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Saw the wagon leave north', pin: true, tags: ['wagon'] });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'The wagon had a hooded driver', pin: true, tags: ['wagon'] });
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'Hates rain' });
  const b = memoryBlock(t.state, 'zib');
  assert.doesNotMatch(b, /free round/, 'only the newest two pins');
  assert.match(b, /\(3 pinned; by tag: wagon 2, promise 1; recall tag=<tag or PC> reads them\)/);
  const r = recallText(t.state, 'zib', 'wagon');
  assert.match(r, /tag "wagon" \(2 of 4 facts/);
  assert.match(r, /hooded driver" #wagon/);
  assert.doesNotMatch(r, /free round|Hates rain/);
  assert.match(recallText(t.state, 'zib', 'Wen'), /free round" \(about Wen\) #promise/, 'a PC name finds what is about them');
  assert.match(recallText(t.state, 'zib', 'nothing'), /\(0 of 4 facts.*\nTags: wagon 2, other 1, promise 1/);
  assert.match(recallText(t.state, 'zib'), /tags: wagon 2, other 1, promise 1/);
  // a fact from before tags: its words still give it promise / debt
  delete t.state.memory!.zib.facts[0].tags;
  assert.match(recallText(t.state, 'zib', 'promise'), /free round/);
  assert.deepEqual(autoTags("Nobody can promise what's down there"), [], 'a promise nobody makes');
  assert.deepEqual(autoTags("I can't promise, but I'll try"), []);
});

test('sameNote: the same note in other words', () => {
  assert.equal(sameNote('The Alterna reward is owed through Britney\'s book', 'Reward owed through Britney\'s book for Alterna'), true);
  assert.equal(sameNote('Promised Merry to turn back at the last lamp', 'Britney pays five silver each for the square'), false);
  assert.equal(sameNote('Hi', 'hi'), true);
});

test('copies of a library NPC share the template\'s memory, even with no copy on the map', async () => {
  const a = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { char: string; token: string };
  const b = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5 }).data as { char: string; token: string };
  assert.match(await call('remember', { char: table.state.characters[a.char].sheet.name, text: 'Wen spared his life' }), /Kobold remembers/);
  assert.ok(table.state.memory?.['lib:kob']);
  assert.match(await call('recall', { char: b.char }), /Memory of Kobold \(library NPC: every copy shares it\)[\s\S]*Wen spared his life/);
  table.act(DM, { type: 'removeToken', token: a.token });
  table.act(DM, { type: 'removeToken', token: b.token });
  assert.match(await call('recall', { char: 'Kobold' }), /Wen spared his life/, 'found through the library by name');
  assert.match(await call('look_at_table'), /Memory \(recall <name> to read\): .*Zib \(\d+ facts, feels 1\).*Kobold \(1 facts\)/);
});

test('too many facts: the oldest unpinned ones fold into "earlier", pinned ones stay', () => {
  const t = createTable(makeState());
  t.act(DM, { type: 'memoryRemember', char: 'zib', text: 'First kiss with Wen', pin: true });
  for (let i = 1; i <= MAX_FACTS + 5; i++) t.act(DM, { type: 'memoryRemember', char: 'zib', text: `fact ${i}` });
  const m = t.state.memory!.zib;
  assert.equal(m.facts.length, MAX_FACTS);
  assert.equal(m.facts[0].text, 'First kiss with Wen');
  assert.equal(m.earlier, 'fact 1; fact 2; fact 3; fact 4; fact 5; fact 6');
  assert.equal(m.facts.at(-1)!.id, `f${MAX_FACTS + 6}`);
  // earlier keeps its newest part
  const big: Memory = { name: 'X', facts: Array.from({ length: MAX_FACTS + 100 }, (_, i) => ({ id: `f${i}`, t: i, text: `a long remembered thing number ${i}` })), feelings: {}, n: 0, changed: 0 };
  fold(big);
  assert.ok(big.earlier!.length <= 800 && big.earlier!.startsWith('...') && big.earlier!.endsWith('number 99'));
});

test('memories survive save / load (migrated) and campaign export / import', () => {
  const s = makeState();
  s.memory = { 'lib:kob': { name: 'Kobold', facts: [{ id: 'f7', t: 1, text: 'Saw the fire-stone' }], feelings: { wen: { score: 20 } }, n: 0, changed: 3 } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-mem-'));
  const saver = makeSaver('t', dir, 1);
  saver.save(s);
  saver.flush();
  const back = load('t', dir);
  assert.equal(back.memory!['lib:kob'].facts[0].text, 'Saw the fire-stone');
  assert.equal(back.memory!['lib:kob'].n, 7, 'migrate: a new fact never reuses an id');
  const t = createTable(back);
  t.act(DM, { type: 'memoryRemember', char: 'kob', text: 'new' });
  assert.equal(t.state.memory!['lib:kob'].facts.at(-1)!.id, 'f8');

  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-mem-camps-'));
  const c = campaignStore(saves);
  const made = c.create('Mem') as { id: string };
  const st: GameState = c.read(made.id);
  st.memory = s.memory;
  fs.writeFileSync(path.join(saves, made.id, 'state.json'), JSON.stringify(st));
  const exp = c.exportOf(made.id);
  assert.ok(typeof exp !== 'string');
  const r = c.importFrom(JSON.parse(JSON.stringify(exp))) as { id: string };
  assert.equal(c.read(r.id).memory!['lib:kob'].feelings.wen.score, 20);
});

test('context block: when a character with memory speaks or is spoken to, wait_for_events shows it once', async () => {
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 4 }).data as { char: string; token: string };
  const kname = table.state.characters[k.char].sheet.name;
  // (the AI read this memory with recall above, so it shows only after a change)
  table.act(DM, { type: 'memoryRemember', char: k.char, text: 'Likes shiny things' });
  // Wen talks to the kobold (the bar's Talk action: say {to})
  let since = sinceOf(await call('look_at_table'));
  setTimeout(() => table.act(P1, { type: 'say', text: 'Remember me?', to: k.token }), 30);
  let evs = await call('wait_for_events', { since, timeout_s: 5 });
  assert.match(evs, new RegExp(`player Chris \\(as Wen → ${kname}\\) says: "Remember me\\?"`));
  assert.match(evs, /Memory of Kobold \(recall for all\): .*remembers: \[f1\] "Wen spared his life"; \[f2\] "Likes shiny things"/);
  // once per conversation: not again for the next line
  since = sinceOf(evs);
  setTimeout(() => table.act(P1, { type: 'say', text: 'Hello?', to: k.token }), 30);
  evs = await call('wait_for_events', { since, timeout_s: 5 });
  assert.doesNotMatch(evs, /Memory of Kobold/);
  // changed (by the human DM): shown again
  table.act(DM, { type: 'memoryFeel', char: k.char, toward: 'wen', score: 50, label: 'grateful' });
  since = sinceOf(evs);
  setTimeout(() => table.act(P1, { type: 'say', text: 'Friends?', to: k.token }), 30);
  evs = await call('wait_for_events', { since, timeout_s: 5 });
  assert.match(evs, /Memory of Kobold .*feels: Wen \+50 grateful/);
  // the talk tool shows the memory of the one answering (Wen has none) and of a new conversation's speaker
  table.act(DM, { type: 'memoryRemember', char: 'wen', text: 'Hates kobolds' });
  const tk = await call('talk', { npc: kname, token: k.token, line: 'You came back!', to: 'Wen', options: [{ text: 'I did.' }, { text: 'Leave.' }] });
  assert.match(tk, /Memory of Kobold/);
  assert.match(tk, /Memory of Wen .*Hates kobolds/);
  // the player's answer in that conversation: already shown, nothing new
  since = sinceOf(await call('look_at_table'));
  setTimeout(() => table.act(P1, { type: 'talkReply', choice: 0 }), 30);
  evs = await call('wait_for_events', { since, timeout_s: 5 });
  assert.match(evs, /player Chris \(as Wen\) says: "I did\."/);
  assert.doesNotMatch(evs, /Memory of/);
  // the NPC's next line is the same conversation (Talk.conv): no block again, though each line has a new id
  const firstConv = table.state.talk!.conv;
  const tk2 = await call('talk', { npc: kname, token: k.token, line: 'Stay a while.', to: 'Wen', options: [{ text: 'Fine.' }] });
  assert.equal(table.state.talk!.conv, firstConv);
  assert.doesNotMatch(tk2, /Memory of/);
  table.act(DM, { type: 'talkEnd' });
  // after it ends, a new talk is a new conversation: shown again
  const tk3 = await call('talk', { npc: kname, token: k.token, line: 'Back again?', to: 'Wen', options: [{ text: 'Yes.' }] });
  assert.notEqual(table.state.talk!.conv, firstConv);
  assert.match(tk3, /Memory of Kobold/);
  table.act(DM, { type: 'talkEnd' });
});

test('a fact cut at its length limit never keeps half an emoji', () => {
  const text = 'x'.repeat(299) + '😀 and more';
  assert.equal(table.act(DM, { type: 'memoryRemember', char: 'zib', text }).ok, true);
  const f = table.state.memory!.zib.facts.at(-1)!.text;
  assert.equal(f, 'x'.repeat(299), 'the emoji that would be cut in half is dropped');
  assert.doesNotMatch(tail('😀' + 'y'.repeat(20), 20), /^\.\.\.[\uDC00-\uDFFF]/);
});

test('talkersIn and the context tracker without MCP: speaker by name, "A → B", talkReply; again after a while', () => {
  const s = makeState();
  s.memory = { zib: { name: 'Zib', facts: [{ id: 'f1', t: 1, text: 'x' }], feelings: {}, n: 1, changed: 1 } };
  const say = (who: string, token?: string) => ({ n: 1, t: 0, kind: 'event', event: { type: 'say', who, text: 'hi', ms: 1, token } });
  assert.deepEqual(talkersIn(s, [say('Wen → Zib', 'tw')]), ['zib']);
  assert.deepEqual(talkersIn(s, [say('Zib')]), ['zib']);
  assert.deepEqual(talkersIn(s, [say('Wen', 'tw')]), [], 'Wen has no memory');
  s.talk = { id: 'k1', npc: 'Zib', line: 'hm', options: [] };
  assert.deepEqual(talkersIn(s, [{ n: 2, t: 0, kind: 'action', action: { type: 'talkReply', choice: 0 } }]), ['zib']);
  let now = 0;
  const ctx = createMemoryContext(() => now, 1000);
  assert.equal(ctx.lines(s, ['zib']).length, 1);
  assert.equal(ctx.lines(s, ['zib']).length, 0);
  now = 2000;
  assert.equal(ctx.lines(s, ['zib']).length, 1, 'again after a long while');
  s.talk = { id: 'k2', npc: 'Zib', line: 'hm', options: [] };
  assert.equal(ctx.lines(s, ['zib']).length, 1, 'a new conversation');
  ctx.seen(s, 'zib');
  s.memory.zib.changed++;
  assert.equal(ctx.lines(s, ['zib']).length, 1, 'changed');
  assert.ok(memoryBlock(s, 'zib').length < 600);
});

test('look_at_table shows the newest part of long DM and scene notes', async () => {
  const old = 'OLDEST line about the start\n' + 'filler words here\n'.repeat(60);
  table.act(DM, { type: 'notes', text: old + 'NEWEST: Wen and Zib kissed at the fire' });
  table.act(DM, { type: 'notes', scene: 's1', text: old + 'NEWEST scene fact' });
  const t = await call('look_at_table');
  assert.match(t, /DM notes \(newest part\): \.\.\.filler[\s\S]*NEWEST: Wen and Zib kissed at the fire/);
  assert.match(t, /Scene notes \(newest part\): \.\.\.[\s\S]*NEWEST scene fact/);
  assert.doesNotMatch(t, /OLDEST/);
  assert.equal(tail('short', 10), 'short');
  assert.equal(tail('abcdefghij', 8), '...fghij');
  assert.equal(tail('aaaa\nbbbbbbbbbb', 14), '...bbbbbbbbbb', 'starts at a line break when one is near');
});
