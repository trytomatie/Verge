// Background jobs (server/jobs.ts): adding, claiming (one worker per job, the next one by priority then age),
// finishing with checked refs, refusals, requeueStale, the cap, the DM-only view and events, and the link to
// the creature / map creator's "ask the AI" requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import { aiModeOf, claimJob, JOBS_KEEP, nextWaiting, requeueStale } from '../server/jobs.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup() {
  const evs: GameEvent[] = [];
  const table = createTable(makeState(), { onEvent: e => evs.push(e) });
  const add = (kind: string, brief: string, extra: Record<string, unknown> = {}, who: typeof DM | typeof AI = AI) =>
    (table.act(who, { type: 'jobAdd', kind, brief, ...extra }).data as { id: string }).id;
  return { table, evs, add };
}

test('jobs: add (DM side only, known kinds, a brief), ids count up, from says who asked', () => {
  const { table, add } = setup();
  assert.equal(table.act(P1, { type: 'jobAdd', kind: 'npc', brief: 'x' }).ok, false);
  assert.match(table.act(AI, { type: 'jobAdd', kind: 'dragon', brief: 'x' }).error!, /kind/);
  assert.match(table.act(AI, { type: 'jobAdd', kind: 'npc', brief: '  ' }).error!, /Describe/);
  assert.match(table.act(AI, { type: 'jobAdd', kind: 'npc', brief: 'x', priority: 'high' }).error!, /Priority/);
  assert.equal(add('npc', 'goblin chieftain'), 'j-1');
  assert.equal(add('map', 'a ruined chapel', {}, DM), 'j-2');
  assert.deepEqual(table.state.jobs!.map(j => [j.id, j.kind, j.from, j.status]), [['j-1', 'npc', 'ai', 'waiting'], ['j-2', 'map', 'dm', 'waiting']]);
  // no undo steps: undo has nothing to take back
  assert.equal(table.act(DM, { type: 'undo' }).ok, false);
});

test('jobs: claim takes the highest priority, then the oldest; a taken job is refused to a second worker', () => {
  const { table, add } = setup();
  assert.match(table.act(AI, { type: 'jobClaim', worker: 'h1' }).error!, /No waiting job/);
  add('npc', 'old');
  add('shop', 'urgent', { priority: 5 });
  add('quest', 'newer');
  assert.equal(nextWaiting(table.state)!.brief, 'urgent');
  assert.match(table.act(AI, { type: 'jobClaim' }).error!, /worker/);
  const a = table.act(AI, { type: 'jobClaim', worker: 'h1' });
  assert.equal((a.data as { id: string }).id, 'j-2');
  // the race: two helpers ask for the same job, the second is refused and the job stays the first's
  assert.equal(table.act(AI, { type: 'jobClaim', id: 'j-1', worker: 'h1' }).ok, true);
  const b = table.act(AI, { type: 'jobClaim', id: 'j-1', worker: 'h2' });
  assert.match(b.error!, /already taken by h1/);
  assert.equal(table.state.jobs![0].worker, 'h1');
  // without an id the next free one: j-3 (j-1 and j-2 are taken)
  assert.equal((table.act(AI, { type: 'jobClaim', worker: 'h2' }).data as { id: string }).id, 'j-3');
  assert.match(table.act(AI, { type: 'jobClaim', worker: 'h3' }).error!, /No waiting job/);
  assert.match(table.act(AI, { type: 'jobClaim', id: 'j-9', worker: 'h3' }).error!, /No job/);
  assert.equal(table.act(P1, { type: 'jobClaim', worker: 'me' }).ok, false);
  // pure helper agrees
  const s = structuredClone(table.state);
  assert.match(claimJob(s, 'j-1', 'x', 1) as string, /already taken/);
});

test('jobs: done needs text and real refs; failed needs a reason; finished jobs refuse more; events are secret', () => {
  const { table, evs, add } = setup();
  add('npc', 'goblin chieftain');
  table.act(AI, { type: 'jobClaim', worker: 'h1' });
  assert.match(table.act(AI, { type: 'jobDone', id: 'j-1', text: ' ' }).error!, /text/);
  assert.match(table.act(AI, { type: 'jobDone', id: 'j-1', text: 'Made him', refs: [{ type: 'library', id: 'nope' }] }).error!, /No library "nope"/);
  assert.match(table.act(AI, { type: 'jobDone', id: 'j-1', text: 'Made him', refs: [{ type: 'castle', id: 'x' }] }).error!, /Ref type/);
  const lib = Object.keys(table.state.library)[0];
  assert.equal(table.act(AI, { type: 'jobDone', id: 'j-1', text: 'Goblin chieftain Grakk, CR 2', refs: [{ type: 'library', id: lib }] }).ok, true);
  const j = table.state.jobs![0];
  assert.equal(j.status, 'ready');
  assert.deepEqual(j.result, { text: 'Goblin chieftain Grakk, CR 2', refs: [{ type: 'library', id: lib }] });
  assert.match(table.act(AI, { type: 'jobDone', id: 'j-1', text: 'again' }).error!, /already ready/);
  assert.match(table.act(AI, { type: 'jobFail', id: 'j-1', reason: 'x' }).error!, /already ready/);
  // the live DM may finish a job its helper never claimed
  add('item', 'a cursed ring');
  assert.match(table.act(AI, { type: 'jobFail', id: 'j-2', reason: '' }).error!, /why/);
  assert.equal(table.act(AI, { type: 'jobFail', id: 'j-2', reason: 'no such item' }).ok, true);
  assert.equal(table.state.jobs![1].error, 'no such item');
  const jobEvs = evs.filter(e => e.type === 'job');
  assert.deepEqual(jobEvs.map(e => e.type === 'job' && e.status), ['waiting', 'ready', 'waiting', 'failed']);
  for (const e of jobEvs) assert.equal(eventFor(table.state, e, { role: 'player', id: 'p1' }), null);
});

test('jobs: cancel and retry are the human DM\'s; retry puts a job back to waiting', () => {
  const { table, add } = setup();
  add('scene', 'the bandit camp');
  table.act(AI, { type: 'jobClaim', worker: 'h1' });
  assert.equal(table.act(AI, { type: 'jobCancel', id: 'j-1' }).ok, false);
  assert.equal(table.act(DM, { type: 'jobCancel', id: 'j-1' }).ok, true);
  assert.equal(table.state.jobs![0].status, 'cancelled');
  assert.match(table.act(DM, { type: 'jobCancel', id: 'j-1' }).error!, /already cancelled/);
  assert.match(table.act(AI, { type: 'jobDone', id: 'j-1', text: 'late' }).error!, /already cancelled/);
  assert.equal(table.act(AI, { type: 'jobRetry', id: 'j-1' }).ok, false);
  assert.equal(table.act(DM, { type: 'jobRetry', id: 'j-1' }).ok, true);
  const j = table.state.jobs![0];
  assert.deepEqual([j.status, j.worker, j.claimedAt], ['waiting', undefined, undefined]);
  assert.match(table.act(DM, { type: 'jobRetry', id: 'j-1' }).error!, /already waiting/);
});

test('jobs: requeueStale puts long-claimed working jobs back, leaves fresh and finished ones', () => {
  const { table, add } = setup();
  add('npc', 'a');
  add('npc', 'b');
  add('npc', 'c');
  const s = table.state;
  claimJob(s, 'j-1', 'slow', 1000);
  claimJob(s, 'j-2', 'quick', 9000);
  claimJob(s, 'j-3', 'done', 1000);
  s.jobs![2].status = 'ready';
  const back = requeueStale(s, 10_000, 5000);
  assert.deepEqual(back.map(j => j.id), ['j-1']);
  assert.deepEqual(s.jobs!.map(j => [j.status, j.worker]), [['waiting', undefined], ['working', 'quick'], ['ready', 'done']]);
  assert.equal(s.jobs![0].updated, 10_000);
});

test('jobs: finished ones are capped, open ones always kept; DM-only in the view; mode defaults to light', () => {
  const { table, add } = setup();
  add('npc', 'keep me');
  for (let i = 0; i < JOBS_KEEP + 5; i++) {
    const id = add('other', `job ${i}`);
    table.act(AI, { type: 'jobFail', id, reason: 'x' });
  }
  const list = table.state.jobs!;
  assert.equal(list.filter(j => j.status === 'failed').length, JOBS_KEEP);
  assert.equal(list[0].brief, 'keep me');
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).jobs, undefined);
  assert.ok(viewFor(table.state, { role: 'dm' }).jobs);
  assert.equal(aiModeOf(table.state), 'light');
  table.act(DM, { type: 'settings', patch: { aiMode: 'budget' } });
  assert.equal(aiModeOf(table.state), 'budget');
});

test('jobs: the creators\' "ask the AI" requests show as jobs; answering either finishes both', () => {
  const { table } = setup();
  const r = (table.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a bog lurker' }).data as { id: string }).id;
  const req = table.state.requests!.find(x => x.id === r)!;
  const job = table.state.jobs!.find(j => j.id === req.job)!;
  assert.deepEqual([job.kind, job.brief, job.from, job.status], ['npc', 'a bog lurker', 'dm', 'waiting']);
  // the old way: create_npc request=... marks the job ready with a ref to the new library entry
  const made = table.act(AI, { type: 'libraryAdd', request: r, npc: { sheet: { name: 'Bog Lurker', hp: { cur: 20, max: 20 }, ac: 13 } } });
  assert.equal(made.ok, true, String(made.error));
  assert.equal(job.status, 'ready');
  assert.deepEqual(job.result, { text: 'Made Bog Lurker', refs: [{ type: 'library', id: 'bog-lurker' }] });
  // the job way: job_done on a scene request's job marks the request done
  const r2 = (table.act(DM, { type: 'aiRequest', kind: 'scene', text: 'a ruined chapel' }).data as { id: string }).id;
  const req2 = table.state.requests!.find(x => x.id === r2)!;
  assert.equal(table.state.jobs!.find(j => j.id === req2.job)!.kind, 'map');
  table.act(AI, { type: 'jobDone', id: req2.job, text: 'Chapel', refs: [{ type: 'scene', id: 's1' }] });
  assert.deepEqual([req2.status, req2.result], ['done', 's1']);
  // the DM cancels a request's job: the request fails; retry opens both again
  const r3 = (table.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a frog' }).data as { id: string }).id;
  const req3 = table.state.requests!.find(x => x.id === r3)!;
  table.act(DM, { type: 'jobCancel', id: req3.job });
  assert.equal(req3.status, 'failed');
  table.act(DM, { type: 'jobRetry', id: req3.job });
  assert.equal(req3.status, 'open');
});
