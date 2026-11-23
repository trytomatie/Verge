// The DM's grant_spell: any spell to a PC, cast with its slots (always prepared, kept on level-ups) or innate.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildEntries } from '../shared/hotbar.ts';
import { statsOf } from '../shared/spells.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';
import { DM } from './classes/helper.ts';

test('grant_spell: slots for casters, innate for the rest, kept on level-ups', async () => {
  const hub = createHub();
  const table = createTable(makeState(), { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  const find = (n: string) => Object.values(table.state.characters).find(c => c.sheet.name === n)!;
  const bar = (n: string) => buildEntries(find(n));
  try {
    await call('create_pc', { cls: 'cleric', name: 'Priest', level: 3 });
    await call('create_pc', { cls: 'rogue', name: 'Thief' });

    // a cleric gets a wizard spell it has slots for: learned, always prepared, cast with a slot
    let out = await call('grant_spell', { char: 'Priest', spell: 'misty step' });
    assert.match(out, /Misty Step \(cast with level 2\+ slots/);
    let e = bar('Priest').find(x => x.id === 'spell:misty step');
    assert.ok(e && !e.disabled, 'on the bar and usable');
    assert.equal(e.slot, 2);
    assert.ok(find('Priest').sheet.spells.includes('Misty Step'));

    // it survives a level-up that rebuilds the prepared list
    await call('grant_level', { char: 'Priest', prepared: ['bless', 'cure wounds'] });
    assert.equal(find('Priest').sheet.level, 4);
    assert.ok(find('Priest').sheet.spells.includes('Misty Step'), 'kept through the level-up');
    assert.ok(bar('Priest').some(x => x.id === 'spell:misty step'));

    // a rogue has no slots: a leveled spell becomes 1x per long rest, a cantrip just works, per=0 is at will
    out = await call('grant_spell', { char: 'Thief', spell: 'Shield of Faith' });
    assert.match(out, /1x per long rest/);
    e = bar('Thief').find(x => x.id === 'spell:shield of faith');
    assert.ok(e && e.innate);
    assert.deepEqual(e.uses, { left: 1, max: 1 });
    await call('grant_spell', { char: 'Thief', spell: 'light' });
    assert.ok(bar('Thief').some(x => x.id === 'spell:light'));
    await call('grant_spell', { char: 'Thief', spell: 'detect magic', per: 0 });
    e = bar('Thief').find(x => x.id === 'spell:detect magic');
    assert.ok(e && e.innate && !e.uses);
    assert.ok(statsOf(find('Thief')).castAb, 'a casting ability for the granted spells');

    // re-granting replaces, unknown spells and non-PCs are refused
    await call('grant_spell', { char: 'Thief', spell: 'Shield of Faith', per: 3 });
    assert.deepEqual(bar('Thief').find(x => x.id === 'spell:shield of faith')?.uses, { left: 3, max: 3 });
    assert.equal(find('Thief').sheet.granted?.filter(g => g.key === 'shield of faith').length, 1);
    assert.match(await call('grant_spell', { char: 'Thief', spell: 'zzzz not a spell' }), /spell/i);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
