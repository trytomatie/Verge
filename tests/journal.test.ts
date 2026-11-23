import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journalTools, questLines } from '../server/journal-mcp.ts';
import { pick } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

function setup() {
  const s = makeState();
  s.players.p2 = { id: 'p2', name: 'Ana' };
  return createTable(s);
}
function idOf(r: { data?: unknown; ok: boolean; error?: string }) {
  assert.ok(r.ok, r.error || '');
  return (r.data as { id: string }).id;
}

test('quests: DM side only, validated, objectives ticked by number or text, updates appended', () => {
  const table = setup();
  assert.equal(table.act(P1, { type: 'questAdd', title: 'x' }).ok, false);
  assert.match(table.act(DM, { type: 'questAdd', title: '  ' }).error!, /title/);
  const id = idOf(table.act(AI, { type: 'questAdd', title: 'Find the cat', giver: 'Mira', objectives: ['Search the cellar', 'Ask the baker', ''], rewards: '10 gp', dm: 'The cat is a wizard' }));
  const q = table.state.journal!.quests[0];
  assert.deepEqual([q.title, q.giver, q.status, q.objectives.map(o => o.text), q.rewards], ['Find the cat', 'Mira', 'active', ['Search the cellar', 'Ask the baker'], '10 gp']);
  assert.match(table.state.log.at(-1)!.text, /New quest: Find the cat/);
  assert.ok(table.act(DM, { type: 'questObjective', id, objective: 2 }).ok);
  assert.ok(table.act(DM, { type: 'questObjective', id, objective: 'cellar', state: 'failed' }).ok);
  assert.deepEqual(table.state.journal!.quests[0].objectives.map(o => o.state), ['failed', 'done']);
  assert.match(table.act(DM, { type: 'questObjective', id, objective: 'dragon' }).error!, /No such objective/);
  assert.match(table.act(DM, { type: 'questObjective', id, objective: 1, state: 'won' }).error!, /state/);
  const before = table.state.journal!.quests[0].changed;
  assert.ok(table.act(DM, { type: 'questUpdate', id, update: 'The baker saw it on the roof', status: 'completed', addObjectives: ['Climb up'] }).ok);
  const q2 = table.state.journal!.quests[0];
  assert.equal(q2.status, 'completed');
  assert.equal(q2.updates[0].text, 'The baker saw it on the roof');
  assert.equal(q2.objectives.length, 3);
  assert.ok(q2.changed > before);
  assert.match(table.state.log.at(-1)!.text, /Quest completed/);
  assert.match(table.act(DM, { type: 'questUpdate', id, status: 'lost' }).error!, /Status/);
  // a DM-only note change makes no noise
  const n = table.state.logN;
  table.act(DM, { type: 'questUpdate', id, dm: 'secret' });
  assert.equal(table.state.logN, n);
  // the DM can undo
  table.act(DM, { type: 'questRemove', id });
  assert.equal(table.state.journal!.quests.length, 0);
  table.act(DM, { type: 'undo' });
  assert.equal(table.state.journal!.quests.length, 1);
});

test('quests: hidden ones and DM notes never reach players; revealing announces it', () => {
  const table = setup();
  const open = idOf(table.act(DM, { type: 'questAdd', title: 'Open', dm: 'twist' }));
  const secret = idOf(table.act(DM, { type: 'questAdd', title: 'Secret', hidden: true }));
  assert.doesNotMatch(table.state.log.at(-1)!.text, /Secret/);
  const v = viewFor(table.state, P1);
  assert.deepEqual(v.journal!.quests.map(q => q.id), [open]);
  assert.equal(v.journal!.quests[0].dm, undefined);
  assert.doesNotMatch(JSON.stringify(v), /twist|Secret/);
  assert.equal(viewFor(table.state, DM).journal!.quests.length, 2);
  table.act(DM, { type: 'questReveal', id: secret });
  assert.deepEqual(viewFor(table.state, P1).journal!.quests.map(q => q.id), [open, secret]);
  assert.match(table.state.log.at(-1)!.text, /New quest: Secret/);
});

test('notes: players write only their own; private ones stay private (even from the DM), shared ones the party sees', () => {
  const table = setup();
  assert.equal(table.act(DM, { type: 'noteAdd', text: 'x' }).ok, false);
  assert.equal(table.act(P1, { type: 'noteAdd', text: ' ' }).errorKey, 'err.noteEmpty');
  const mine = idOf(table.act(P1, { type: 'noteAdd', title: 'Hunch', text: 'The mayor lies' }));
  const shared = idOf(table.act(P1, { type: 'noteAdd', text: 'Meet at the well', shared: true }));
  assert.equal(table.act(P2, { type: 'noteUpdate', id: mine, text: 'hacked' }).errorKey, 'err.notYourNote');
  assert.equal(table.act(DM, { type: 'noteUpdate', id: mine, remove: true }).errorKey, 'err.notYourNote');
  const ids = (who: typeof P1 | typeof P2 | typeof DM) => viewFor(table.state, who).journal!.notes.map(n => n.id);
  assert.deepEqual(ids(P1), [mine, shared]);
  assert.deepEqual(ids(P2), [shared]);
  assert.deepEqual(ids(DM), [shared]);
  assert.doesNotMatch(JSON.stringify(viewFor(table.state, DM)), /mayor/);
  assert.ok(table.act(P1, { type: 'noteUpdate', id: mine, shared: true }).ok);
  assert.deepEqual(ids(P2), [mine, shared]);
  assert.ok(table.act(P1, { type: 'noteUpdate', id: shared, remove: true }).ok);
  assert.deepEqual(ids(P1), [mine]);
});

test('people & places: a library NPC talking is suggested once; approving fills the entry from the library', () => {
  const table = setup();
  table.state.library.kob.description = 'A twitchy kobold';
  const t = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { token: string };
  table.act(DM, { type: 'say', text: 'Shiny!', token: t.token });
  table.act(DM, { type: 'say', text: 'Again', token: t.token });
  assert.deepEqual(table.state.journal!.suggest, [{ libraryId: 'kob', name: 'Kobold' }]);
  assert.equal(viewFor(table.state, P1).journal!.suggest, undefined);
  const e = idOf(table.act(DM, { type: 'journalEntry', kind: 'person', libraryId: 'kob' }));
  const entry = table.state.journal!.entries[0];
  assert.deepEqual([entry.id, entry.title, entry.text, table.state.journal!.suggest!.length], [e, 'Kobold', 'A twitchy kobold', 0]);
  table.act(DM, { type: 'say', text: 'Hi', token: t.token });
  assert.equal(table.state.journal!.suggest!.length, 0); // known already
  const place = idOf(table.act(DM, { type: 'journalEntry', kind: 'place', title: 'The Bakery', text: 'Warm', hidden: true }));
  assert.deepEqual(viewFor(table.state, P1).journal!.entries.map(x => x.id), [e]);
  table.act(DM, { type: 'journalEntry', id: place, hidden: false });
  assert.deepEqual(viewFor(table.state, P1).journal!.entries.map(x => x.id), [e, place]);
  assert.equal(table.act(P1, { type: 'journalEntry', kind: 'place', title: 'x' }).ok, false);
  assert.match(table.act(DM, { type: 'journalEntry', kind: 'monster', title: 'x' }).error!, /Kind/);
});

test('recap: answers the DM\'s aiRequest, read_log starts after the last recap', () => {
  const table = setup();
  const st = () => table.state;
  const run = (type: string, args: Record<string, unknown> = {}) => {
    const r = table.act(AI, { type, ...args });
    return r.ok ? JSON.stringify(r.data ?? 'ok') : `Refused: ${r.error}`;
  };
  const tools = Object.fromEntries(journalTools({ run, st, pick }).map(x => [x.name, x.fn]));
  table.act(DM, { type: 'narrate', text: 'The party enters the bakery.' });
  assert.match(tools.read_log({}), /enters the bakery/);
  const req = (table.act(DM, { type: 'aiRequest', kind: 'recap', text: 'End of session' }).data as { id: string }).id;
  assert.doesNotMatch(tools.journal_entry({ kind: 'recap', text: '' }), /^"/);
  assert.match(tools.journal_entry({ kind: 'recap', text: 'We found the bakery.', request: req }), /"id"/);
  assert.equal(table.state.requests![0].status, 'done');
  const recap = table.state.journal!.entries[0];
  assert.deepEqual([recap.kind, recap.title], ['recap', 'Session 1']);
  assert.ok(viewFor(table.state, P1).journal!.entries.some(e => e.id === recap.id));
  assert.doesNotMatch(tools.read_log({}), /enters the bakery/); // already recapped
  // quest tools by title, and look_at_table lines
  tools.add_quest({ title: 'Find the cat', objectives: ['Cellar', 'Roof'] });
  assert.match(tools.complete_objective({ quest: 'cat', objective: 'roof' }), /"open":1/);
  assert.match(tools.update_quest({ quest: 'Find the cat', update: 'Mira paid', reveal: true }), /ok/);
  assert.match(questLines(table.state).join('\n'), /Find the cat: 1\[ \] Cellar; 2\[x\] Roof/);
  assert.match(tools.update_quest({ quest: 'dragon' }), /quest/);
});
