// End to end: heavy AI mode with three MCP sessions at once (dispatcher, live DM, a worker). The DM screen
// shows one dot per role next to the AI DM tab, and the AI page under Heavy lists each session with its
// role, worker name, status and what it does.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;

async function dmAct(a: Record<string, unknown>) {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  await new Promise(res => ws.on('open', res));
  const res = await new Promise<{ ok: boolean }>(done => {
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'res' && m.id === 1) done(m);
    });
    ws.send(JSON.stringify({ t: 'act', id: 1, a }));
  });
  ws.close();
  return res;
}

async function session(query: string) {
  const c = new Client({ name: 'e2e', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp${query}`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as any).content.map((x: any) => x.text).join('\n') as string;
  return { c, call };
}

test('heavy mode: the status shows the dispatcher, the live DM and a worker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  expect((await dmAct({ type: 'settings', patch: { aiRole: 'full', aiMode: 'heavy' } })).ok).toBe(true);
  const dispatch = await session('?role=dispatch');
  const live = await session('?role=live');
  const worker = await session('?role=worker&name=w1');
  await dispatch.call('look_at_table');
  await worker.call('list_npcs');
  const since = /since[^:]*: (\d+:\d+)/.exec(await live.call('look_at_table'))![1];
  const waiting = live.call('wait_for_events', { since, timeout_s: 12 });
  expect(await worker.call('narrate', { text: 'hi' })).toMatch(/^Not your job/);

  await page.goto(`/dm?key=${cfg.dmKey}`);
  const link = page.locator('.ailink[data-link="heavy"]');
  await expect(link).toBeVisible({ timeout: 20_000 });
  await expect(link.locator('[data-role="live"]')).toHaveAttribute('data-status', 'listening');
  await expect(link.locator('[data-role="dispatch"]')).toHaveAttribute('data-status', 'busy');
  await expect(link.locator('[data-role="worker"]')).toHaveAttribute('data-status', 'busy');
  await expect(link).toContainText('Dispatcher');
  await expect(link).toContainText('Live DM');

  // the AI page: one row per session with role, name and status
  await page.getByRole('button', { name: /^ai$/i }).click();
  const rows = page.locator('.ai-session:not([data-role="main"])'); // earlier specs may leave a role-less AI connected
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.ai-session[data-role="live"]')).toContainText('listening');
  await expect(page.locator('.ai-session[data-role="worker"]')).toContainText('Worker w1');
  await expect(page.locator('.ai-session[data-role="dispatch"]')).toContainText('Dispatcher');
  await expect(page.locator('.heavy-role')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/heavy.png' });

  await waiting;
  for (const s of [dispatch, live, worker]) await s.c.close();
  expect((await dmAct({ type: 'settings', patch: { aiMode: 'light', aiRole: 'off' } })).ok).toBe(true);
  expect(errors).toEqual([]);
});
