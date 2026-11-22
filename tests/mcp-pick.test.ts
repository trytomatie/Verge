import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pick } from '../server/mcp.ts';

test('the AI names things loosely: ids, names, dashes, prefixes, words inside', () => {
  const items = [{ id: 'spell:fire bolt', n: 'Fire Bolt' }, { id: 'w:0', n: 'Rusty longsword' }, { id: 'w:1', n: 'Light crossbow' }, { id: 'act:dash', n: 'Dash' }];
  const p = (q: string) => {
    const r = pick(items, q, x => x.id, x => x.n, 'entry');
    return typeof r === 'string' ? r : r.id;
  };
  assert.equal(p('spell:fire-bolt'), 'spell:fire bolt');
  assert.equal(p('fire bolt'), 'spell:fire bolt');
  assert.equal(p('longsword'), 'w:0');
  assert.equal(p('DASH'), 'act:dash');
  assert.equal(p('l'), 'w:1'); // the only name starting with l
  assert.match(p('bo'), /several/); // inside Fire Bolt and Light crossbow
  assert.match(p('greataxe'), /No entry/);
});
