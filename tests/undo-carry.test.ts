// Undo and redo keep the side channels (server/undo.ts): the DM <-> AI chat, AI memory, jobs, the AI's questions,
// topic notes and chat/roll log lines written after a step survive undoing that step; the step itself still goes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

test('undo after chat, memory and a job keeps them and still takes back the step', () => {
  const t = createTable(makeState());
  assert.ok(t.act(DM, { type: 'narrate', text: 'The door creaks.' }).ok);
  assert.ok(t.act(DM, { type: 'dmChat', text: 'Make the goblin nervous' }).ok);
  assert.ok(t.act(AI, { type: 'memoryRemember', char: 'wen', text: 'Wen fears the dark' }).ok);
  assert.ok(t.act(DM, { type: 'jobAdd', kind: 'other', brief: 'Write a riddle' }).ok);
  assert.ok(t.act(AI, { type: 'askDm', question: 'Is the goblin armed?', options: [{ label: 'Yes' }, { label: 'No' }] }).ok);
  assert.ok(t.act(DM, { type: 'say', text: 'Hello', as: 'Barkeep' }).ok);
  const chatN = t.state.chat!.length, logN = t.state.logN;
  assert.ok(t.act(DM, { type: 'undo' }).ok);
  assert.equal(t.state.narration, undefined); // the narration is gone
  assert.ok(!t.state.log.some(e => e.text === 'The door creaks.'));
  assert.equal(t.state.chat!.length, chatN); // the DM's chat line and the AI's question stay
  assert.equal(t.state.memory?.wen?.facts.length, 1);
  assert.equal(t.state.jobs?.length, 1);
  assert.equal(t.state.asks?.length, 1);
  assert.ok(t.state.log.some(e => e.kind === 'say' && e.text === 'Hello')); // spoken after the step: kept
  assert.ok(t.state.logN >= logN); // log numbers never repeat
  assert.equal(t.act(DM, { type: 'undo' }).ok, false); // NO_UNDO actions made no step of their own
});

test('redo brings the step back and keeps what came in between', () => {
  const t = createTable(makeState());
  t.act(DM, { type: 'notes', text: 'one' });
  t.act(DM, { type: 'undo' });
  t.act(AI, { type: 'aiReply', text: 'Noted' });
  t.act(AI, { type: 'memoryRemember', char: 'zib', text: 'Zib owes a debt' });
  assert.ok(t.act(DM, { type: 'redo' }).ok);
  assert.equal(t.state.notes, 'one');
  assert.equal(t.state.chat?.length, 1);
  assert.equal(t.state.memory?.zib?.facts.length, 1);
  t.act(DM, { type: 'undo' });
  assert.equal(t.state.notes || '', '');
  assert.equal(t.state.chat?.length, 1);
});

test('the undone step\'s own changes to shared parts go back, later ones stay', () => {
  const t = createTable(makeState());
  t.act(AI, { type: 'topicNote', topic: 'Inn', text: 'Rooms upstairs' });
  t.act(AI, { type: 'topicNote', topic: 'Goblins', text: 'They hate light' }); // NO_UNDO
  t.act(DM, { type: 'topicRemove', id: t.state.topics![0].id }); // a step (the first: a removed last one's id would be reused)
  t.act(AI, { type: 'topicNote', topic: 'Dragons', text: 'One sleeps below' }); // NO_UNDO, after it
  t.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a cave bear' }); // a step that also makes a job
  t.act(DM, { type: 'jobAdd', kind: 'other', brief: 'A song' });
  assert.equal(t.state.jobs?.length, 2);
  t.act(DM, { type: 'undo' }); // the request and its job go, the later job stays
  assert.equal(t.state.requests?.length || 0, 0);
  assert.deepEqual(t.state.jobs?.map(j => j.brief), ['A song']);
  t.act(DM, { type: 'undo' }); // the removed topic comes back, the later one stays
  assert.deepEqual(t.state.topics?.map(x => x.title), ['Inn', 'Goblins', 'Dragons']);
});

test('rolls and chat lines in the log survive; a step\'s own log line does not', () => {
  const t = createTable(makeState());
  t.state.players.p1 = { id: 'p1', name: 'Ann', charId: 'wen' };
  t.state.characters.wen.player = 'p1';
  t.act(DM, { type: 'setHp', char: 'zib', hp: 4 });
  t.act(P1, { type: 'roll', expr: '1d20', label: 'Perception' });
  t.act(DM, { type: 'undo' });
  assert.equal(t.state.characters.zib.sheet.hp.cur, 7);
  assert.ok(t.state.log.some(e => e.kind === 'roll' && e.text.includes('Perception')));
  const ns = t.state.log.map(e => e.n);
  assert.deepEqual(ns, [...ns].sort((a, b) => a - b));
});
