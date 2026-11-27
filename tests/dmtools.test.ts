// Tools that keep the AI DM consistent (server/dmtools.ts and their MCP tools): NPC voices.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { addRuling, gambitRuling, hintLines, hintText, keywords, MAX_RULINGS, paceLine, similarRulings, sinceText, talksLike, tonesOf } from '../server/dmtools.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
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

test('NPC voices: create_npc and update_npc set it; say, talk and look_at_table show it; players never get it', async () => {
  assert.match(await call('create_npc', { name: 'Old Mags', side: 'neutral', voice: 'gruff, short sentences' }), /Created Old Mags/);
  const mags = Object.values(table.state.library).find(t => t.sheet.name === 'Old Mags')!;
  assert.equal(mags.voice, 'gruff, short sentences');
  // the kobold has none yet: update_npc gives it one (by name)
  assert.match(await call('update_npc', { npc: 'kobold', voice: 'hisses, calls everyone "softskin"' }), /talks: hisses/);
  assert.match(await call('update_npc', { npc: 'kobold' }), /Give voice/);
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5 });
  table.act(DM, { type: 'placeToken', libraryId: mags.id, x: 4, y: 4 });
  const s = table.state;
  const kob2 = Object.values(s.characters).find(c => c.sheet.name === 'Kobold 2')!;
  assert.equal(talksLike(s, { charId: kob2.id })?.voice, 'hisses, calls everyone "softskin"');
  assert.equal(talksLike(s, { name: 'Kobold 7' })?.name, 'Kobold'); // a numbered copy's name finds the template
  assert.equal(talksLike(s, { name: 'Wen' }), undefined);
  // no library entry (a companion made on the map): the sheet's "Voice:" line in its notes, else its role
  const w = Object.values(s.characters).find(c => c.sheet.name === 'Wen')!;
  const sheet0 = { ...w.sheet };
  w.sheet.role = 'Cousin, healer.';
  assert.equal(talksLike(s, { name: 'Wen' })?.voice, 'Cousin, healer.');
  w.sheet.notes = 'Iron body.\nVoice: slow, few words. "Behind me."\nMore.';
  assert.deepEqual(talksLike(s, { charId: w.id }), { name: 'Wen', voice: 'slow, few words. "Behind me."' });
  w.sheet = sheet0;
  // a placed copy also works for update_npc
  assert.match(await call('update_npc', { npc: 'Kobold 2', voice: 'hisses' }), /Updated Kobold/);

  assert.match(await call('say', { token: 'Kobold 2', text: 'Shiny!' }), /How Kobold talks: hisses/);
  assert.match(await call('say', { as: 'Old Mags', text: 'Pay up.' }), /How Old Mags talks: gruff/);
  assert.doesNotMatch(await call('say', { as: 'Narrator', text: 'Hm.' }), /talks:/);
  assert.match(await call('talk', { npc: 'Old Mags', token: 'Old Mags', line: 'What do you want?', options: [{ text: 'Beer.' }] }), /How Old Mags talks: gruff/);

  const look = await call('look_at_table');
  assert.match(look, /Talk: Old Mags said .*; talks: gruff, short sentences/);
  assert.equal(look.match(/talks: hisses/g)?.length, 1, 'two kobold copies, one voice line');
  assert.match(look, /- Old Mags .* talks: gruff/);
  assert.match(look, /\nPacing, time since: fight never; NPC talk <1 min \(0 log lines\); discovery never\n/); // the talk just now

  const pv = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.deepEqual(pv.library, {});
  assert.ok(!JSON.stringify(pv).includes('softskin') && !JSON.stringify(pv).includes('gruff'));
});

test('note topics: note topic= makes and appends, look_at_table lists open ones with the newest line, read/close, DM-only', async () => {
  assert.match(await call('note', { text: 'General: the party owes Mags 3 gp.' }), /ok|DM notes/i);
  assert.match(await call('note', { topic: "The mayor's secret", text: 'He sold the town well to the cult.' }), /Noted in The mayor's secret \(t1\)/);
  assert.match(await call('note', { topic: "the mayor's  SECRET", text: 'Wen saw him at the well at night.' }), /\(t1\)/); // same topic, loose title
  await call('note', { topic: 'Missing cat', text: 'Mrs. Pell\'s cat is a tiger.' });
  assert.equal(table.state.topics?.length, 2);
  assert.match(await call('note', { topic: 'x', scene: 'Cellar', text: 'y' }), /not both/);

  // a long general note no longer hides old threads: topics are listed whatever the notes' length
  await call('note', { text: 'z'.repeat(2000) });
  let look = await call('look_at_table');
  assert.match(look, /Note topics \(read_topic for the full text\):\n  - The mayor's secret \(t1\): Wen saw him at the well at night\.\n  - Missing cat \(t2\)/);
  assert.match(look, /DM notes \(newest part\)/);

  const full = await call('read_topic', { topic: 'mayor' });
  assert.match(full, /sold the town well[\s\S]*at the well at night/);
  assert.match(await call('close_topic', { topic: 'cat' }), /Missing cat closed/);
  look = await call('look_at_table');
  assert.match(look, /Note topics \(read_topic for the full text\), 1 closed:/);
  assert.doesNotMatch(look, /Missing cat/);
  assert.match(await call('close_topic', { topic: 't2', open: true }), /open again/);
  assert.match(await call('read_topic', { topic: 'nope' }), /No topic "nope"/);

  // the human DM edits, renames and deletes; players can't and never see them
  assert.equal(table.act(DM, { type: 'topicEdit', id: 't2', title: 'The tiger', text: 'Found in the bakery.' }).ok, true);
  assert.equal(table.act(DM, { type: 'topicEdit', id: 't2', title: "THE MAYOR'S SECRET" }).ok, false); // no two topics with one title
  assert.equal(table.act(P1, { type: 'topicNote', topic: 'Mine', text: 'hi' }).ok, false);
  assert.equal(table.act(P1, { type: 'topicEdit', id: 't1', closed: true }).ok, false);
  const pv = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.equal(pv.topics, undefined);
  assert.ok(!JSON.stringify(pv).includes('cult'));
  assert.equal(table.act(DM, { type: 'topicRemove', id: 't2' }).ok, true);
  assert.deepEqual(table.state.topics?.map(x => x.id), ['t1']);
  // a fresh topic gets the next free number
  assert.match(await call('note', { topic: 'New thread', text: 'a' }), /\(t2\)/);
  table.act(DM, { type: 'notes', text: '' });
});

test('pacing: fights, NPC talk and discoveries are marked in time and log lines; look_at_table shows them', () => {
  const tb = createTable(makeState());
  const s = () => tb.state;
  assert.equal(paceLine(s()), ''); // nothing yet: no line
  tb.act(P1, { type: 'claim', char: 'wen' });
  tb.act(P1, { type: 'say', text: 'Hello?' }); // nobody addressed: not an NPC talk
  assert.equal(s().pace, undefined);
  tb.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 });
  const kob = Object.values(s().scenes.s1.tokens).find(t => s().characters[t.charId!]?.kind === 'npc')!;
  tb.act(P1, { type: 'say', text: 'Hi, little one', to: kob.id });
  const talkAt = s().pace!.talk!;
  assert.equal(talkAt.n, s().logN);
  tb.act(DM, { type: 'say', as: 'Kobold', text: 'Shiny!' }); // an NPC by name
  assert.ok(s().pace!.talk!.n > talkAt.n);
  tb.act(DM, { type: 'narrate', text: 'Rain.' });
  tb.act(DM, { type: 'questAdd', title: 'Rats' });
  assert.equal(s().pace!.find!.n, s().logN);
  tb.act(DM, { type: 'updateToken', token: kob.id, hidden: true });
  const found = s().pace!.find!;
  tb.act(DM, { type: 'updateToken', token: kob.id, hidden: false }); // a reveal is a discovery
  assert.ok(s().pace!.find!.t >= found.t);
  assert.equal(s().pace!.fight, undefined);
  tb.act(DM, { type: 'startCombat' });
  assert.match(paceLine(s()), /fight on now/);
  tb.act(DM, { type: 'endCombat' });
  const end = s().pace!.fight!;
  tb.act(DM, { type: 'narrate', text: 'Quiet.' });
  tb.act(DM, { type: 'narrate', text: 'Very quiet.' });
  const line = paceLine(s(), end.t + 42 * 60000);
  assert.match(line, /^Pacing, time since: fight 42 min \(2 log lines\); NPC talk \d+ min \(\d+ log lines\); discovery \d+ min/);
  assert.equal(sinceText(30000), '<1 min');
  assert.equal(sinceText(3 * 3600000), '3 h');
  assert.equal(viewFor(s(), { role: 'player', id: 'p1' }).pace, undefined);
});

test('player hints: talk, tone, NPCs and kinds of play are counted for players only; a line per player; off drops them', () => {
  const tb = createTable(makeState());
  const s = () => tb.state;
  tb.act(P1, { type: 'claim', char: 'wen' });
  tb.act(DM, { type: 'libraryAdd', npc: { name: 'Seraphine', side: 'neutral' } });
  const sera = Object.values(s().library).find(t => t.sheet.name === 'Seraphine')!;
  tb.act(DM, { type: 'placeToken', libraryId: sera.id, x: 3, y: 1 });
  const tok = Object.values(s().scenes.s1.tokens).find(t => s().characters[t.charId!]?.libraryId === sera.id)!;
  tb.act(P1, { type: 'say', text: 'You look lovely tonight.', to: tok.id });
  tb.act(P1, { type: 'say', text: 'Care for a date with a halfling?', to: tok.id });
  tb.act(P1, { type: 'say', text: 'Hello everyone' }); // not to an NPC: not counted
  for (const line of ['Well?', 'And now?']) {
    tb.act(DM, { type: 'talk', npc: 'Seraphine', token: tok.id, line, to: 'wen', options: [{ text: 'Only if you wink at me, darling.' }, { text: 'Tell me the truth.', skill: 'insight', dc: 12 }] });
    assert.equal(tb.act(P1, { type: 'talkReply', choice: 0 }).ok, true);
  }
  tb.act(P1, { type: 'roll', expr: '1d20+3', label: 'Perception' });
  tb.act(P1, { type: 'roll', expr: '1d20+3', label: 'Investigation' });
  tb.act(P1, { type: 'roll', expr: '1d20', label: 'd20' }); // says nothing
  tb.act(P1, { type: 'creative', text: 'swing on the chandelier' });
  tb.act(DM, { type: 'roll', expr: '1d20', label: 'Stealth' }); // the DM's rolls are not a player's
  const h = s().hints!.p1;
  assert.deepEqual(h.styles, { talk: 4, search: 2, tricks: 1 });
  assert.equal(h.npcs.Seraphine, 4);
  assert.equal(h.tones.flirt, 4);
  assert.equal(hintText(h), 'likes talking, flirting; talks most to Seraphine'); // 7 actions: too few for "rarely"
  tb.act(P1, { type: 'roll', expr: '1d20+3', label: 'Persuasion' });
  assert.equal(hintText(h), 'likes talking, flirting; talks most to Seraphine; rarely fights, sneaks');
  assert.deepEqual(hintLines(s()), ['Player hints (play to what they enjoy):', '  Chris (Wen): likes talking, flirting; talks most to Seraphine; rarely fights, sneaks']);
  assert.equal(viewFor(s(), { role: 'player', id: 'p1' }).hints, undefined);
  assert.equal(hintText({ styles: { talk: 2 }, tones: {}, npcs: {} }), ''); // too little to go on

  // tones by words and skills
  assert.deepEqual(tonesOf('Thank you, friend'), ['kind']);
  assert.deepEqual(tonesOf('Where is the key?'), ['ask']);
  assert.deepEqual(tonesOf('Hand it over or else.', 'Intimidation'), ['threaten']);
  assert.deepEqual(tonesOf('We are the king\'s men.', 'Deception'), ['lie']);

  // switched off: dropped, nothing new noted, nothing shown
  tb.act(DM, { type: 'settings', patch: { playerHints: false } });
  assert.equal(s().hints, undefined);
  tb.act(P1, { type: 'say', text: 'Hi again', to: tok.id });
  assert.equal(s().hints, undefined);
  assert.deepEqual(hintLines(s()), []);
  tb.act(DM, { type: 'settings', patch: { playerHints: true } });
  tb.act(P1, { type: 'say', text: 'Hi again', to: tok.id });
  assert.equal(s().hints!.p1.styles.talk, 1);
});

test('player hints: fights and sneaking through the action bar', () => {
  const tb = createTable(makeState());
  tb.state.scenes.s1.light = 'dim'; // Hide works without cover
  tb.act(P1, { type: 'claim', char: 'wen' });
  tb.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 2 });
  const kob = Object.values(tb.state.scenes.s1.tokens).find(t => tb.state.characters[t.charId!]?.kind === 'npc')!;
  tb.act(DM, { type: 'startCombat' });
  while (tb.state.combat && tb.state.characters[tb.state.scenes.s1.tokens[tb.state.combat.order[tb.state.combat.turn].tokenId].charId!].id !== 'wen') tb.act(DM, { type: 'nextTurn' });
  assert.equal(tb.act(P1, { type: 'use', char: 'wen', action: 'act:hide' }).ok, true);
  assert.equal(tb.state.hints?.p1.styles.sneak, 1);
  tb.act(DM, { type: 'restoreEconomy', char: 'wen' });
  assert.equal(tb.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [kob.id] }).ok, true);
  assert.equal(tb.state.hints?.p1.styles.fight, 1);
});

test('rulings: word overlap finds the similar ones', () => {
  const s = makeState();
  assert.deepEqual([...keywords('Climbing the tavern walls: Athletics DC 12')].sort(), ['athletic', 'climb', 'tavern', 'wall']);
  addRuling(s, 'climbing the tavern wall: Athletics DC 12');
  addRuling(s, 'a thrown torch sets spilled oil alight: 2d6 fire');
  addRuling(s, 'swinging from the chandelier: Acrobatics DC 14');
  assert.deepEqual(similarRulings(s, 'Wen climbs the wall of the inn').map(r => r.id), ['u1']);
  assert.deepEqual(similarRulings(s, 'I throw my torch into the oil').map(r => r.id), ['u2']);
  assert.deepEqual(similarRulings(s, 'I sing a song'), []);
  assert.deepEqual(similarRulings(s, 'the and of'), []); // only filler words
  assert.equal(gambitRuling('Wen: kick the barrel down the stairs', { allow: true, check: { skill: 'athletics', dc: 12 }, damage: '1d6' }), 'Gambit "kick the barrel down the stairs": athletics DC 12, 1d6 damage on success');
  assert.equal(gambitRuling('Zib: eat the moon', { allow: false, text: 'Too far away' }), 'Gambit "eat the moon": refused (Too far away)');
  for (let i = 0; i < MAX_RULINGS + 5; i++) addRuling(s, `r ${i}`);
  assert.equal(s.rulings!.length, MAX_RULINGS); // the oldest went first
  assert.equal(addRuling(s, '   '), undefined);
});

test('rulings: rule saves a gambit, a new gambit shows similar past rulings, ruling + search_rulings, DM deletes, players never see them', async () => {
  // a gambit ruled: saved by itself
  table.act(P1, { type: 'creative', text: 'climb the tavern wall to reach the window' });
  let q = table.state.queue.find(x => x.kind === 'creative')!;
  const ruled = await call('rule', { queue: q.id, allow: true, check: { skill: 'athletics', dc: 12 } });
  assert.match(ruled, /Saved as ruling u1\./);
  assert.match(table.state.rulings!.at(-1)!.text, /^Gambit "climb the tavern wall to reach the window": athletics DC 12$/);
  assert.equal(table.state.rulings!.at(-1)!.gambit, true);

  // the AI's own call
  const saved = await call('ruling', { text: 'climbing a slick wall in the rain: Athletics DC 15' });
  assert.match(saved, /Saved ruling u2\.\nEarlier rulings like it: \[u1\] Gambit "climb the tavern wall/);
  assert.match(await call('ruling', { text: '  ' }), /Refused/);
  await call('ruling', { text: 'a thrown torch sets spilled oil alight: 2d6 fire' });

  // a new, similar gambit: wait_for_events and look_at_table show the past calls
  const since = /since[^:]*: (\d+:\d+)/.exec(await call('look_at_table'))![1];
  table.act(P1, { type: 'creative', text: 'I climb up the wall of the stable' });
  const ev = await call('wait_for_events', { since, timeout_s: 2 });
  assert.match(ev, /Past rulings like it: \[u2\] climbing a slick wall .* \| \[u1\]/);
  assert.doesNotMatch(ev, /torch/);
  q = table.state.queue.find(x => x.kind === 'creative')!;
  assert.match(await call('look_at_table'), new RegExp(`  Past rulings like ${q.id}: \\[u2\\]`));
  const again = await call('rule', { queue: q.id, allow: true, check: { skill: 'athletics', dc: 12 } });
  assert.match(again, /Saved as ruling u4\.\nEarlier rulings like it: \[u2\].*\[u1\]/);

  assert.match(await call('search_rulings', { query: 'oil fire' }), /^\[u3\] a thrown torch/);
  assert.match(await call('search_rulings', {}), /^\[u4\][\s\S]*\[u1\]/); // newest first
  assert.match(await call('search_rulings', { query: 'dragon' }), /No ruling like "dragon" \(4 saved\)/);

  // the human DM deletes; players can't and never see them
  assert.equal(table.act(P1, { type: 'ruling', text: 'I win' }).ok, false);
  assert.equal(table.act(P1, { type: 'rulingRemove', id: 'u1' }).ok, false);
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).rulings, undefined);
  assert.equal(table.act(DM, { type: 'rulingRemove', id: 'u3' }).ok, true);
  assert.deepEqual(table.state.rulings!.map(r => r.id), ['u1', 'u2', 'u4']);
});
