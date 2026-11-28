// Stage directions in spoken lines (shared/speech.ts): `*...*` parts are actions, shown apart from the speech by
// the clients (bubbles, the conversation window, the log); a line whose action names an emote plays it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionEmote, speechParts, spokenText } from '../shared/speech.ts';
import { createTable } from '../server/table.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { makeState } from './fixture.ts';

test('speech: plain text is one spoken part', () => {
  assert.deepEqual(speechParts('Rats again, is it?'), [{ text: 'Rats again, is it?', act: false }]);
  assert.deepEqual(speechParts(''), []);
});

test('speech: an action then speech, as the AI writes it', () => {
  assert.deepEqual(speechParts('*presses a hand to her healed side, not looking at you* ...I went down.'), [
    { text: 'presses a hand to her healed side, not looking at you', act: true },
    { text: '...I went down.', act: false },
  ]);
});

test('speech: quote marks around a whole spoken part go (the bubble shows speech already); quotes inside stay', () => {
  assert.deepEqual(speechParts('*coughs* "Kind. Wasted, but kind."'), [{ text: 'coughs', act: true }, { text: 'Kind. Wasted, but kind.', act: false }]);
  assert.deepEqual(speechParts('"What did he steal?"'), [{ text: 'What did he steal?', act: false }]);
  assert.deepEqual(speechParts('„Halt.“'), [{ text: 'Halt.', act: false }]);
  assert.deepEqual(speechParts('*steps in* "Token." I heard that.'), [{ text: 'steps in', act: true }, { text: '"Token." I heard that.', act: false }]);
  assert.deepEqual(speechParts('He said "no" and "yes"'), [{ text: 'He said "no" and "yes"', act: false }]);
  assert.deepEqual(speechParts('*shrugs* ""'), [{ text: 'shrugs', act: true }], 'only quotes: nothing spoken');
});

test('speech: several actions mixed in, in order; whitespace tidied', () => {
  assert.deepEqual(speechParts('Fine. *shrugs*  Whatever you say. *walks   off*'), [
    { text: 'Fine.', act: false },
    { text: 'shrugs', act: true },
    { text: 'Whatever you say.', act: false },
    { text: 'walks off', act: true },
  ]);
});

test('speech: an unclosed asterisk makes the rest an action; stray and doubled asterisks never show', () => {
  assert.deepEqual(speechParts('Listen. *leans in close'), [{ text: 'Listen.', act: false }, { text: 'leans in close', act: true }]);
  assert.deepEqual(speechParts('Wait *'), [{ text: 'Wait', act: false }]);
  assert.deepEqual(speechParts('**bold** words'), [{ text: 'bold words', act: false }], 'markdown bold: just text');
  assert.deepEqual(speechParts('***sighs*** Go.'), [{ text: 'sighs', act: true }, { text: 'Go.', act: false }]);
  assert.deepEqual(speechParts('***'), []);
  for (const s of ['*a', 'a*b', '**', '*x**y*', 'x * y * z']) assert.ok(speechParts(s).every(p => !p.text.includes('*') && p.text), s);
});

test('speech: only an action', () => {
  assert.deepEqual(speechParts('*nods*'), [{ text: 'nods', act: true }]);
  assert.equal(spokenText('*nods*'), '');
  assert.equal(spokenText('*nods* Fine. *sighs* Go.'), 'Fine. Go.');
});

test('speech: obvious actions map to emotes; others and spoken words do not', () => {
  assert.equal(actionEmote('*laughs* Good one.'), 'laugh');
  assert.equal(actionEmote('Bye! *waves*'), 'wave');
  assert.equal(actionEmote('*bows deeply* My lady.'), 'bow');
  assert.equal(actionEmote('*draws her bow*'), undefined, 'a bow is a weapon');
  assert.equal(actionEmote('I laugh at danger.'), undefined, 'spoken, not acted');
  assert.equal(actionEmote('*nods*'), undefined, 'no nod emote');
});

test('speech: the say handler keeps the text as written and plays a matching emote on the speaker', () => {
  const events: GameEvent[] = [];
  const table = createTable(makeState(), { onEvent: e => events.push(e) });
  const tok = Object.values(table.state.scenes[table.state.activeScene].tokens)[0];
  assert.equal(table.act({ role: 'ai' }, { type: 'say', token: tok.id, text: '*laughs* Not a chance.' }).ok, true);
  assert.equal(table.state.log.at(-1)!.text, '*laughs* Not a chance.');
  assert.deepEqual(events.map(e => e.type), ['say', 'emote']);
  assert.deepEqual(events[1], { type: 'emote', token: tok.id, emote: 'laugh' });
  events.length = 0;
  table.act({ role: 'ai' }, { type: 'say', token: tok.id, text: '*nods* Fine.' });
  assert.deepEqual(events.map(e => e.type), ['say'], 'no emote for a nod');
});
