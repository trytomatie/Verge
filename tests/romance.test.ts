// Relationships (server/romance.ts, shared/romance.ts, memory.ts handlers): the AI's speed limits per change
// and per day (or scene), stages per romance setting, the private moment, the stage check (success, setback,
// no second check), the human DM's bypass, traits in the AI's context, create_npc / update_npc fields, the
// party witness hint and old saves.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { memoryBlock, recallText } from '../server/memory.ts';
import { migrate } from '../server/store.ts';
import { stageRule } from '../shared/romance.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;

/** A table whose d20 shows `die.v`; Kobold placed (its memory is "lib:kob"). */
function setup(romance?: string, day?: number) {
  const die = { v: 10 };
  const t = createTable(makeState(), { rng: () => die.v });
  if (day) t.act(DM, { type: 'setTime', day });
  if (romance) t.act(DM, { type: 'memoryTraits', char: 'kob', romance });
  const feel = (delta: number, o: Record<string, unknown> = {}) => {
    const r = t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'wen', delta, ...o });
    assert.equal(r.ok, true, r.error || '');
    return r.data as { score: number; d: number; stage?: string; notes: string; advanced?: string; ready?: string; lost?: string };
  };
  const f = () => t.state.memory!['lib:kob'].feelings.wen;
  const nextDay = () => t.act(DM, { type: 'setTime', addDays: 1 });
  /** Gains +10 at a time, a new day whenever today's allowance is used, until the score is reached. */
  const grow = (to: number) => {
    let last = feel(0);
    for (let i = 0; i < 40 && f().score < to; i++) {
      last = feel(Math.min(10, to - f().score));
      if (!last.d) nextDay();
    }
    return last;
  };
  return { t, die, feel, f, nextDay, grow };
}

test('speed limits per change: +10 at most, -30 at most, clamped with the reason', () => {
  const { feel, t } = setup('open', 1);
  let r = feel(25);
  assert.equal(r.score, 10);
  assert.match(r.notes, /\+10 at most per change \(asked \+25\)/);
  assert.match(r.notes, /15 left today toward Wen/);
  r = feel(-50);
  assert.equal(r.score, -20);
  assert.match(r.notes, /-30 at most per change/);
  const sc = t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'wen', score: 90 }).data as { score: number };
  assert.equal(sc.score, -10, 'a score is a change too: +10');
});

test('the daily cap: +25 per in-game day toward one character, losses not capped per day', () => {
  const { feel, nextDay, t } = setup('open', 1);
  assert.equal(feel(10).score, 10);
  assert.equal(feel(10).score, 20);
  const r = feel(10);
  assert.equal(r.score, 25);
  assert.match(r.notes, /\+25 per day toward Wen: only 5 left today/);
  const none = feel(5);
  assert.equal(none.d, 0);
  assert.match(none.notes, /no more approval toward Wen today/);
  assert.equal(feel(-30).score, -5);
  assert.equal(feel(-30).score, -35, 'drops are not capped per day');
  nextDay();
  assert.equal(feel(10).score, -25, 'a new day, a new allowance');
  // the cap is per character felt about: Zib has a fresh one
  const z = t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'zib', delta: 10 });
  assert.equal((z.data as { score: number }).score, 10);
});

test('the daily cap without a day: per scene, a new scene starts it over', () => {
  const { feel, t } = setup('open');
  feel(10), feel(10);
  assert.equal(feel(10).score, 25);
  assert.match(feel(10).notes, /no more approval toward Wen in this scene/);
  t.state.activeScene = 's2';
  const r = feel(10);
  assert.equal(r.score, 35);
  assert.match(r.notes, /15 left in this scene/);
  assert.equal(t.state.memory!['lib:kob'].feelings.wen.visits, 2, 'two scene visits = known 1 day');
});

test('stages per romance setting: thresholds and days (open, slow default, fast)', () => {
  assert.deepEqual(stageRule('interested', 'open'), { score: 50, days: 2, moment: false, dc: 12 });
  assert.deepEqual(stageRule('interested', 'slow'), { score: 60, days: 4, moment: false, dc: 14 });
  assert.deepEqual(stageRule('romance', 'fast'), { score: 60, days: 3, moment: true, dc: 13 });
  assert.deepEqual(stageRule('friend', 'no'), { score: 30, days: 0, moment: false });
  assert.equal(stageRule('interested', 'no'), undefined);

  // open: friend at 30 by itself, interested waits for 2 days known, then a check
  const o = setup('open', 1);
  o.feel(10), o.feel(10), o.feel(5);
  o.nextDay();
  let r = o.feel(10);
  assert.equal(r.advanced, 'friend');
  assert.match(r.notes, /Kobold is now 'friend' toward Wen/);
  r = o.feel(10);
  assert.equal(r.score, 45);
  r = o.feel(5);
  assert.equal(r.score, 50);
  assert.match(r.notes, /not ready for 'interested' yet: needs known 1 of 2 days/);
  assert.equal(r.ready, undefined);
  o.nextDay();
  r = o.feel(1);
  assert.equal(r.ready, 'interested');
  assert.equal(o.f().stage, 'friend', 'the check comes first');

  // slow (no setting): friend only at 40
  const s = setup(undefined, 1);
  s.grow(35);
  assert.equal(s.f().stage, undefined);
  r = s.grow(40);
  assert.equal(s.f().stage, 'friend');

  // fast: friend at 20, interested at 40 after 1 day
  const f = setup('fast', 1);
  f.grow(20);
  assert.equal(f.f().stage, 'friend');
  f.grow(40);
  assert.equal(f.feel(0).ready, 'interested');
});

test("romance 'no' stops at friend: no check, the AI told why", () => {
  const { grow, feel, f, t } = setup('no', 1);
  grow(60);
  assert.equal(f().stage, 'friend');
  assert.match(feel(1).notes, /romance setting is 'no': never more than friend/);
  const r = t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' });
  assert.match(r.error!, /romance setting is 'no'/);
});

test('the stage check: success advances; romance needs a private moment', () => {
  const { t, die, grow, feel, f, nextDay } = setup('open', 1);
  grow(50);
  nextDay(), nextDay();
  assert.equal(feel(0).ready, 'interested');
  assert.match(t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen', skill: 'juggling' }).error!, /Unknown skill/);
  die.v = 15;
  const ok = t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen', skill: 'performance' });
  assert.deepEqual({ ...(ok.data as object), key: undefined }, { key: undefined, ok: true, total: 15, dc: 12, stage: 'interested', score: 50 });
  assert.equal(f().stage, 'interested');
  assert.ok(t.state.log.some(e => /15/.test(e.text) && e.who === 'Wen' && !e.secret), 'the roll is public');
  // romance: 70, 5 days known, and a moment
  grow(70);
  for (let i = 0; i < 5; i++) nextDay();
  let r = feel(1);
  assert.match(r.notes, /not ready for 'romance' yet: needs a private moment/);
  assert.match(t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' }).error!, /private moment/);
  const m = t.act(AI, { type: 'memoryMoment', char: 'kob', toward: 'wen', text: 'They talked by the fire all night' });
  assert.equal((m.data as { ready?: string }).ready, 'romance');
  assert.equal(f().moment, 'They talked by the fire all night');
  assert.ok(t.state.memory!['lib:kob'].facts.some(x => x.text === 'Private moment with Wen: They talked by the fire all night'));
  die.v = 20;
  assert.equal((t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' }).data as { dc: number }).dc, 15);
  assert.equal(f().stage, 'romance');
  assert.match(t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' }).error!, /last stage/);
});

test('a failed check is a setback (-10), and the stage then comes without a second check', () => {
  const { t, die, grow, feel, f, nextDay } = setup('open', 1);
  grow(52);
  nextDay(), nextDay();
  die.v = 2;
  const r = t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' });
  assert.deepEqual({ ok: (r.data as any).ok, score: (r.data as any).score }, { ok: false, score: 42 });
  assert.deepEqual(f().checked, ['interested']);
  assert.equal(f().stage, 'friend');
  assert.ok(t.state.memory!['lib:kob'].facts.some(x => /pulled back \(not yet\)/.test(x.text)));
  assert.match(t.state.log.at(-1)!.text, /Memory: Kobold → Wen: not yet \(42\)/);
  assert.match(t.act(AI, { type: 'memoryStageCheck', char: 'kob', toward: 'wen' }).error!, /made already/);
  assert.equal(feel(5).stage, 'friend');
  const back = feel(3);
  assert.equal(back.advanced, 'interested', 'back at 50: no second check');
  assert.equal(f().stage, 'interested');
  // a deep drop (10 under the line) loses the stage; climbing back needs no check either
  assert.equal(feel(-15).lost, 'interested');
  assert.equal(f().stage, 'friend');
});

test('stage labels: the AI cannot set them, other labels stay free; the human DM is not limited', () => {
  const { t, feel, f } = setup('open', 1);
  let r = feel(5, { label: 'romance' });
  assert.match(r.notes, /label "romance" not set/);
  assert.equal(f().label, undefined);
  r = feel(0, { label: 'Freundin' });
  assert.match(r.notes, /label "Freundin" not set/);
  feel(0, { label: 'owes a debt' });
  assert.equal(f().label, 'owes a debt');
  assert.match(t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'wen', stage: 'romance' }).error!, /stage follows/);
  // the DM: any score, any label, the stage and the moment set directly
  assert.equal(t.act(DM, { type: 'memoryFeel', char: 'kob', toward: 'wen', score: 90, label: 'romance', stage: 'romance', moment: 'set by the DM' }).ok, true);
  assert.deepEqual({ score: f().score, label: f().label, stage: f().stage, moment: f().moment }, { score: 90, label: 'romance', stage: 'romance', moment: 'set by the DM' });
  t.act(DM, { type: 'memoryFeel', char: 'kob', toward: 'wen', score: -100, stage: '' });
  assert.deepEqual({ score: f().score, stage: f().stage }, { score: -100, stage: undefined });
  assert.equal(t.act(DM, { type: 'memoryFeel', char: 'kob', toward: 'wen', stage: 'spouse' }).ok, false);
});

test('traits: set, cleared, shown in the AI context block with the rule; default slow for NPCs', () => {
  const { t } = setup();
  t.act(DM, { type: 'memoryRemember', char: 'kob', text: 'Met Wen at the gate' });
  assert.match(memoryBlock(t.state, 'lib:kob'), /Romance: slow \(not set\)\. Approval changes must follow these/);
  assert.equal(t.act(AI, { type: 'memoryTraits', char: 'kob', romance: 'maybe' }).ok, false);
  t.act(AI, { type: 'memoryTraits', char: 'kob', romance: 'open', likes: 'honesty, music', dislikes: 'flattery', boundaries: "won't court a thief" });
  const b = memoryBlock(t.state, 'lib:kob');
  assert.match(b, /Romance: open\. Likes: honesty, music\. Dislikes: flattery\. Boundaries: won't court a thief\. Approval changes must follow these \(flattery to someone who dislikes it loses approval/);
  assert.match(recallText(t.state, 'lib:kob'), /Romance: open/);
  t.act(DM, { type: 'memoryTraits', char: 'kob', likes: '' });
  assert.equal(t.state.memory!['lib:kob'].traits!.likes, undefined);
  // a PC's memory shows no traits line unless it has traits
  t.act(DM, { type: 'memoryRemember', char: 'wen', text: 'x' });
  assert.doesNotMatch(memoryBlock(t.state, 'wen'), /Romance/);
  // traits alone count as a memory (the block shows them)
  const u = setup();
  u.t.act(DM, { type: 'memoryTraits', char: 'kob', romance: 'fast' });
  assert.match(memoryBlock(u.t.state, 'lib:kob'), /Romance: fast/);
  // recall lists stage details per feeling
  t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'wen', delta: 5 });
  assert.match(recallText(t.state, 'lib:kob'), /Wen: known 0 days, moment no/);
});

test('old saves: stage labels grandfathered with their checks done; others get since and visits', () => {
  const s = makeState();
  s.time = { day: 4 };
  s.memory = {
    'lib:kob': { name: 'Kobold', facts: [], feelings: { wen: { score: 40, label: 'romance' }, zib: { score: 45 } }, n: 0, changed: 0 },
    zib: { name: 'Zib', facts: [], feelings: { wen: { score: 10, label: 'rival' } }, n: 0, changed: 0 },
  };
  const m = migrate(JSON.parse(JSON.stringify(s)) as GameState).memory!;
  assert.deepEqual(m['lib:kob'].feelings.wen, { score: 40, label: 'romance', stage: 'romance', checked: ['interested', 'romance'], since: 4, visits: 1 });
  assert.deepEqual(m['lib:kob'].feelings.zib, { score: 45, stage: 'friend', since: 4, visits: 1 });
  assert.deepEqual(m.zib.feelings.wen, { score: 10, label: 'rival', since: 4, visits: 1 });
  // a grandfathered romance is not lost by a small drop (only a drop across the line loses a stage)
  const t = createTable(migrate(JSON.parse(JSON.stringify(s)) as GameState));
  t.act(AI, { type: 'memoryFeel', char: 'kob', toward: 'wen', delta: -5 });
  assert.equal(t.state.memory!['lib:kob'].feelings.wen.stage, 'romance');
});

/* ------------------------------------------------------------------------ over MCP */

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table, hub, auth: { checkMcp: tk => tk === 'tok' } });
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
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP: create_npc and update_npc take romance, likes, dislikes, boundaries', async () => {
  const c = await call('create_npc', { name: 'Mira', side: 'neutral', romance: 'slow', likes: 'honesty, music', dislikes: 'flattery', boundaries: "won't court a thief" });
  assert.match(c, /Created Mira \(\w+\).*romance: slow, likes: honesty, music, dislikes: flattery, boundaries: won't court a thief/);
  const id = Object.values(table.state.library).find(x => x.sheet.name === 'Mira')!.id;
  assert.deepEqual(table.state.memory![`lib:${id}`].traits, { romance: 'slow', likes: 'honesty, music', dislikes: 'flattery', boundaries: "won't court a thief" });
  assert.equal((table.state.library[id] as unknown as Record<string, unknown>).romance, undefined, 'not on the template itself');
  assert.match(await call('update_npc', { npc: 'Mira', romance: 'open', likes: '' }), /Updated Mira .*romance: open, likes: \(cleared\)/);
  assert.deepEqual(table.state.memory![`lib:${id}`].traits, { romance: 'open', dislikes: 'flattery', boundaries: "won't court a thief" });
  // a companion without a library entry: traits only
  assert.match(await call('update_npc', { npc: 'Zib', romance: 'fast' }), /Updated Zib; romance: fast/);
  assert.match(await call('update_npc', { npc: 'Zib', voice: 'x' }), /no library entry/);
  assert.match(await call('recall', { char: 'Mira' }), /Romance: open\. Dislikes: flattery/);
});

test('MCP: feel explains the limits, the ready check and who could witness it; moment and stage_check', async () => {
  table.act(DM, { type: 'setTime', day: 1 });
  table.act(DM, { type: 'memoryTraits', char: 'kob', romance: 'open' });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { char: string };
  table.act(DM, { type: 'memoryFeel', char: 'zib', toward: 'wen', score: 35, label: 'fond' });
  let r = await call('feel', { char: 'Kobold', toward: 'Wen', delta: 40 });
  assert.match(r, /Kobold toward Wen: 10\nNote: \+10 at most per change \(asked \+40\); 15 left today toward Wen\./);
  assert.match(r, /Party on this scene who could witness it: Zib \(toward Kobold none, toward Wen \+35\)\. They react only if they are there to witness it or can reasonably find out/);
  assert.doesNotMatch(await call('feel', { char: 'Kobold', toward: 'Wen', delta: 3 }), /witness/, 'a small change: no hint');
  // to 50 over days (the human DM moves the day on)
  for (let d = 0; d < 6 && table.state.memory!['lib:kob'].feelings.wen.score < 50; d++) {
    await call('feel', { char: 'Kobold', toward: 'Wen', delta: 10 });
    await call('feel', { char: 'Kobold', toward: 'Wen', delta: 10 });
    table.act(DM, { type: 'setTime', addDays: 1 });
  }
  r = await call('feel', { char: 'Kobold', toward: 'Wen', delta: 1 });
  assert.match(r, /Ready for 'interested': when the moment fits, ask Wen for a Persuasion \(or Performance \/ Insight, fitting the moment\) check DC 12: stage_check/);
  const sc = await call('stage_check', { char: 'Kobold', toward: 'Wen', skill: 'persuasion' });
  assert.match(sc, /^(Success \(\d+ vs DC 12\): Kobold is now 'interested' toward Wen[\s\S]*Party on this scene|Failure \(\d+ vs DC 12\): a setback, Kobold toward Wen is now \d+\. Play it in character as a "not yet")/);
  assert.match(await call('moment', { char: 'Kobold', toward: 'Wen', text: 'A walk on the walls at dusk' }), /Kobold and Wen shared a private moment\./);
  assert.ok(table.state.characters[k.char]);
});
