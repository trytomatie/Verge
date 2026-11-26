// Stop concentrating: a free hotbar entry while a concentration spell runs; it ends the spell and its conditions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

test('a player drops their own concentration: the spell ends, the entry goes away', () => {
  const s = makeState();
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 17', level: 17, spells: ['Eyebite'] });
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  const table = createTable(s, { rng: () => 1 });
  table.act(P1, { type: 'claim', char: 'zib' });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 1 }).data as { token: string; char: string };
  const zib = () => table.state.characters.zib;
  assert.ok(!buildEntries(zib(), table.state).some(e => e.id === 'act:drop-conc'));
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:eyebite', targets: [k.token] });
  assert.ok(table.state.characters[k.char].conditions.includes('asleep'));
  assert.ok(buildEntries(zib(), table.state).some(e => e.id === 'act:drop-conc' && e.cost === 'free'));
  const r = table.act(P1, { type: 'use', char: 'zib', action: 'act:drop-conc' });
  assert.ok(!('error' in r && r.error), JSON.stringify(r));
  assert.ok(!zib().effects?.some(e => e.conc));
  assert.ok(!zib().conditions.some(x => x.startsWith('concentrating')));
  assert.ok(!table.state.characters[k.char].conditions.includes('asleep'));
  assert.ok(!buildEntries(zib(), table.state).some(e => e.id === 'act:drop-conc'));
  assert.match(table.state.log.map(e => e.text).join('\n'), /Zib stops concentrating on Eyebite/);
});
