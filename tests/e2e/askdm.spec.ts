// End to end: the AI DM asks the human DM (MCP ask_dm). Two questions queue up on the DM screen; "Later"
// moves to the next one, key 2 picks the second suggestion and the waiting ask_dm (wait:true) gets it; the
// postponed one stays in the DM queue, reopens from there and is answered with an own answer, which reaches
// the AI in wait_for_events. Both show in the AI DM chat thread.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;

/** A DM socket that sends one action and waits for its answer. */
async function dmAct(a: Record<string, unknown>) {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie: r.headers.get('set-cookie')!.split(';')[0] } });
  await new Promise(res => ws.on('open', res));
  const res = await new Promise<{ ok: boolean }>(done => {
    ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'res' && m.id === 1) done(m); });
    ws.send(JSON.stringify({ t: 'act', id: 1, a }));
  });
  ws.close();
  return res;
}

test('the AI DM asks; the DM answers in the popup (option 2 by key, an own answer after "Later")', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  expect((await dmAct({ type: 'settings', patch: { aiRole: 'full' } })).ok).toBe(true);
  const ai = new Client({ name: 'e2e', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await ai.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await expect(page.getByRole('tab', { name: 'Log' })).toBeVisible({ timeout: 20_000 });
  const since = /since[^:]*: (\d+:\d+)/.exec(await call('look_at_table'))![1];

  expect(await call('ask_dm', { question: 'Where do the goblins wait?', options: [{ label: 'At the door' }, { label: 'In the cellar' }] })).toMatch(/^Asked the DM \((q-\d+)\)/);
  const asking = call('ask_dm', {
    question: 'How many goblins should wait by the door?',
    context: 'You asked for "some goblins by the door".',
    options: [{ label: 'Three', description: 'An easy fight for the party' }, { label: 'Five', description: 'A hard fight at level 3' }, { label: 'Five and a boss' }],
    wait: true,
  });

  const dlg = page.getByRole('dialog', { name: 'Question from the AI DM' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Where do the goblins wait?');
  await expect(dlg).toContainText('1 of 2');
  await dlg.getByRole('button', { name: 'Later' }).click();
  await expect(dlg).toContainText('How many goblins should wait by the door?');
  await expect(dlg).toContainText('You asked for "some goblins by the door".');
  await expect(dlg.getByRole('listitem')).toHaveCount(3);
  await expect(dlg).toContainText('A hard fight at level 3');
  await page.waitForTimeout(500); // the window's fade-in
  await page.screenshot({ path: 'test-results/askdm.png' });
  await page.keyboard.press('2');
  expect(await asking).toMatch(/DM answered your question q-\d+ \("How many goblins should wait by the door\?"\): "Five" \(option 2\)/);
  await expect(dlg).toHaveCount(0); // the postponed one does not pop up again by itself

  // it waits in the DM queue; "Answer" reopens it; an own answer goes with Enter
  const card = page.locator('.ask-card', { hasText: 'Where do the goblins wait?' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Answer' }).click();
  await expect(dlg).toContainText('Where do the goblins wait?');
  await dlg.getByLabel('Own answer').fill('behind the bar, 2 of them');
  await page.keyboard.press('Enter');
  await expect(dlg).toHaveCount(0);
  await expect(card).toHaveCount(0);
  expect(await call('wait_for_events', { since, timeout_s: 5 })).toMatch(/DM answered your question q-\d+ \("Where do the goblins wait\?"\): "behind the bar, 2 of them" \(their own answer\)/);

  // the thread has both questions and both answers
  await page.getByRole('tab', { name: /AI DM/ }).click();
  await expect(page.locator('.chat-line.ai', { hasText: 'How many goblins should wait by the door?' })).toBeVisible();
  await expect(page.locator('.chat-line.dm', { hasText: 'behind the bar, 2 of them' })).toBeVisible();
  await expect(page.getByText('The AI DM has not answered yet.')).toHaveCount(0);

  await ai.close();
  expect((await dmAct({ type: 'settings', patch: { aiRole: 'off' } })).ok).toBe(true);
  expect(errors).toEqual([]);
});
