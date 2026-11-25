// A hidden character that speaks gives itself away: its token is shown (players otherwise read words from nobody).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

test('a hidden token that speaks is revealed; a voice by name only (no token) changes nothing', () => {
  const s = makeState();
  s.scenes.s1.tokens.tz.hidden = true;
  s.scenes.s1.tokens.tw.hidden = true;
  const t = createTable(s);
  assert.ok(t.act(DM, { type: 'say', as: 'A voice', text: 'Who goes there?' }).ok);
  assert.equal(t.state.scenes.s1.tokens.tz.hidden, true);
  assert.ok(t.act(DM, { type: 'say', token: 'tz', text: 'Over here!' }).ok);
  assert.equal(t.state.scenes.s1.tokens.tz.hidden, false);
  assert.equal(t.state.scenes.s1.tokens.tw.hidden, true, 'only the speaker');
});
