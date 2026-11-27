import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TALK_GAP_MS, TALK_QUEUE_MAX, TalkQueue } from '../client/src/map/talkqueue.ts';

test('talk queue: a line said while another types waits for it, then for a short beat', () => {
  const q = new TalkQueue<string>();
  assert.equal(q.offer('wen', 0), true); // nobody talking: starts at once
  q.started(0, 1000); // types for 1 s
  assert.equal(q.offer('ostric', 200), false); // said meanwhile: waits
  assert.equal(q.offer('zib', 300), false);
  assert.equal(q.next(900), undefined); // still typing
  assert.equal(q.next(1000 + TALK_GAP_MS - 1), undefined); // the beat to read it
  assert.equal(q.next(1000 + TALK_GAP_MS), 'ostric'); // in the order they were said
  q.started(1000 + TALK_GAP_MS, 500);
  assert.equal(q.next(1000 + TALK_GAP_MS + 100), undefined);
  assert.equal(q.next(1000 + 2 * TALK_GAP_MS + 500), 'zib');
  assert.equal(q.size, 0);
});

test('talk queue: a free floor starts at once; a new line never jumps the ones waiting', () => {
  const q = new TalkQueue<string>();
  q.started(0, 100);
  assert.equal(q.offer('a', 50), false);
  // the floor is free again, but 'a' still waits for its frame: 'b' queues behind it
  assert.equal(q.offer('b', 100 + TALK_GAP_MS + 1), false);
  assert.equal(q.next(100 + TALK_GAP_MS + 1), 'a');
});

test('talk queue: a long burst keeps the newest lines', () => {
  const q = new TalkQueue<number>();
  q.started(0, 10_000);
  for (let i = 0; i < TALK_QUEUE_MAX + 3; i++) q.offer(i, 1);
  assert.equal(q.size, TALK_QUEUE_MAX);
  assert.equal(q.next(20_000), 3); // the three oldest were dropped
});
