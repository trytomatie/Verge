// End to end: background jobs in the DM queue and the AI mode switch. The DM adds a job by hand, a connected
// AI takes and finishes it (with a ref to a library entry), the queue shows Waiting -> Working (helper-1) ->
// Ready and Open opens the NPC's card; Cancel and Retry work on another; "Make it a job" turns a chat line
// into a job. The AI page's mode switch defaults to Light, shows the light prompt, and switches to Budget.
import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;

test('jobs in the DM queue: add, work, ready, open; cancel, retry; make a chat line a job', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const ai = new Client({ name: 'e2e', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await ai.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;

  await page.goto(`/dm?key=${cfg.dmKey}`);
  // switch the AI on (the AI page's role picker)
  await page.getByRole('button', { name: 'AI', exact: true }).click({ timeout: 20_000 });
  await page.getByLabel('AI role').selectOption('full');
  await expect(page.getByText('AI: off')).toHaveCount(0);
  await page.getByRole('button', { name: 'New job' }).click({ timeout: 20_000 });
  await page.getByLabel('Kind').selectOption('npc');
  await page.getByLabel('Job description').fill('Grakk, a goblin chieftain for the cave');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const card = page.locator('.job', { hasText: 'Grakk, a goblin chieftain' });
  await expect(card).toBeVisible();
  await expect(card.locator('.job-status')).toHaveText('Waiting');
  await expect(card).toContainText('from you');
  const id = await card.getAttribute('data-job');

  // the AI's background helper takes it: Working (helper-1)
  expect(await call('job_take', { id, worker: 'helper-1' })).toMatch(/You have job/);
  await expect(card.locator('.job-status')).toHaveText('Working (helper-1)');
  const made = await call('create_npc', { name: 'Grakk', hp: 27, ac: 15 });
  const libId = /Created Grakk \(([^)]+)\)/.exec(made)?.[1];
  expect(libId, made).toBeTruthy();
  expect(await call('job_done', { id, text: 'Grakk, goblin boss CR 2', refs: [{ type: 'library', id: libId }] })).toMatch(/ready/);
  await expect(card.locator('.job-status')).toHaveText('Ready');
  await expect(card).toContainText('Grakk, goblin boss CR 2');
  await card.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByText('Grakk').first()).toBeVisible();

  // another one: Cancel, then Retry puts it back to Waiting
  await call('job_create', { kind: 'shop', brief: 'A smithy in Millbrook' });
  const shop = page.locator('.job', { hasText: 'A smithy in Millbrook' });
  await expect(shop).toContainText('from the AI');
  await shop.getByRole('button', { name: 'Cancel' }).click();
  await expect(shop.locator('.job-status')).toHaveText('Cancelled');
  await shop.getByRole('button', { name: 'Retry' }).click();
  await expect(shop.locator('.job-status')).toHaveText('Waiting');

  // a chat line becomes a job
  await page.getByRole('tab', { name: 'AI DM' }).click();
  const box = page.getByLabel('Message to the AI DM');
  await box.fill('a haunted mill on the river');
  await box.press('Enter');
  await page.locator('.chat-line.dm', { hasText: 'a haunted mill' }).getByRole('button', { name: 'Make it a job' }).click();
  await expect(page.locator('.job', { hasText: 'a haunted mill on the river' })).toBeVisible();
  await ai.close();
  expect(errors).toEqual([]);
});

test('AI page: the mode switch shows the Light rules, Budget its own, Heavy has its slot', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'AI', exact: true }).click({ timeout: 20_000 });
  const modes = page.getByRole('radiogroup', { name: 'AI mode' });
  await modes.getByRole('radio', { name: 'Light' }).click(); // the default (unit-tested); other specs may have switched it
  await expect(modes.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-mode-text=light]')).toContainText('hands bigger tasks to a helper');
  await expect(page.locator('.light-prompt')).toContainText('job_create');
  await modes.getByRole('radio', { name: 'Budget' }).click();
  await expect(modes.getByRole('radio', { name: 'Budget' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.light-prompt')).toContainText('Budget mode'); // the rules the server sends, folded away under the start line
  await expect(page.locator('.light-prompt')).not.toContainText('background helper');
  await modes.getByRole('radio', { name: 'Heavy' }).click();
  await expect(page.locator('[data-slot=heavy-prompts]')).toBeAttached();
  await modes.getByRole('radio', { name: 'Light' }).click();
});
