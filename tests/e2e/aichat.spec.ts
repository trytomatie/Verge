// End to end: the DM's chat with the AI DM. The DM opens the "AI DM" tab next to the Log, types an
// instruction (digits included: typing must not fire a tool hotkey) and sends it with Enter; a connected AI
// sees it in wait_for_events (the status shows "AI listening" meanwhile), answers with reply_dm, and the
// answer shows in the thread, also after a reload.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

/** A DM socket: act() sends an action and waits for its answer; state() is the latest state. */
async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('the DM tells the AI DM what to do; the AI hears it and answers in the thread', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'full' } })).ok).toBe(true);
  const ai = new Client({ name: 'e2e', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await ai.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await expect(page.getByRole('tab', { name: 'Log' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 }); // the Log is the default tab
  await page.getByRole('tab', { name: 'AI DM' }).click();
  await expect(page.getByText(/Tell the AI DM what to do/)).toBeVisible();

  // the AI waits for news: the status says it listens
  const since = /since[^:]*: (\d+:\d+)/.exec(await call('look_at_table'))![1];
  const waiting = call('wait_for_events', { since, timeout_s: 20 });
  await expect(page.locator('.ailink')).toHaveText(/AI listening/);

  const tokensBefore = (await dm.state()).scenes[(await dm.state()).activeScene]?.tokens;
  const box = page.getByLabel('Message to the AI DM');
  await box.click();
  await page.keyboard.type('spawn 3 goblins by the door');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('');
  await expect(page.locator('.chat-line.dm', { hasText: 'spawn 3 goblins by the door' })).toBeVisible();
  await expect(page.getByText('The AI DM has not answered yet.')).toBeVisible();
  expect(await waiting).toMatch(/DM tells you \(an instruction from the human DM.*\): "spawn 3 goblins by the door"/);
  expect(Object.keys((await dm.state()).scenes[(await dm.state()).activeScene]?.tokens || {})).toEqual(Object.keys(tokensBefore || {})); // "3" armed no tool slot

  expect(await call('reply_dm', { text: 'Three goblins by the door, hidden until you open it.' })).toBe('Sent to the DM.');
  await expect(page.locator('.chat-line.ai', { hasText: 'Three goblins by the door' })).toBeVisible();
  await expect(page.getByText('The AI DM has not answered yet.')).toHaveCount(0);

  // stored in the campaign: still there after a reload; on the Log tab a badge counts a new reply
  await page.reload();
  await expect(page.getByRole('tab', { name: 'AI DM' })).toBeVisible();
  await call('reply_dm', { text: 'One more thing: they carry a map.' });
  await expect(page.getByRole('tab', { name: /^AI DM\s*1$/ })).toBeVisible();
  await page.getByRole('tab', { name: /AI DM/ }).click();
  await expect(page.locator('.chat-line')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/aichat.png' });

  await ai.close();
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off' } })).ok).toBe(true);
  dm.close();
  expect(errors).toEqual([]);
});
