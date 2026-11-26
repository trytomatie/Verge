// End to end: the app-run AI DM on the DM's AI tab (client/src/dm/AppDm.tsx, server/aidm.ts). A fake AI tool
// (tests/aidm/fake-dm.ts through the 'custom' adapter, set in ai-dm.json by hand like a DM would) runs: the DM
// switches it on, checks the tool, sees it listen, a DM chat line starts a run (its narration lands, the run
// count goes up), Wake starts another, the tokens card shows, the hourly limit is saved. Claude Code is picked
// once: the e2e server never starts a real AI tool (VERGE_NO_AI_CLI), so its check says test server.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;
const file = path.resolve('tests/e2e/.saves/ai-dm.json');
const runLog = path.resolve('test-results/aidm-runs.jsonl');
const setup = { enabled: false, cli: 'custom', command: [process.execPath, path.resolve('tests/aidm/fake-dm.ts'), runLog, 'narrate'], debounceMs: 200 };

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

test.afterAll(() => {
  if (fs.existsSync(path.dirname(file))) fs.writeFileSync(file, JSON.stringify({ ...setup, enabled: false })); // never left on for the other specs
});

test('AI tab: the app-run AI DM switches on, checks its tool, listens, runs on a DM chat line and on Wake', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  fs.mkdirSync(path.dirname(runLog), { recursive: true });
  fs.rmSync(runLog, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(setup));
  expect((await dmAct({ type: 'settings', patch: { aiRole: 'full' } })).ok).toBe(true);

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'AI', exact: true }).click({ timeout: 20_000 });
  await page.getByRole('radiogroup', { name: 'How the AI DM runs' }).getByRole('radio', { name: 'Run by this app' }).click();
  const card = page.getByTestId('app-dm');
  await expect(card).toBeVisible();
  const tool = card.getByRole('combobox', { name: 'AI tool' });
  await expect(tool).toHaveValue('custom');
  await expect(card).toContainText('fake-dm.ts');

  // Claude Code once: the test server never runs a real tool; the model field takes a model name
  await tool.selectOption('claude');
  await expect(card.getByRole('combobox', { name: 'Thinking' })).toBeVisible();
  const model = card.getByRole('textbox', { name: 'Model' });
  await model.fill('haiku');
  await model.press('Enter');
  await card.getByRole('button', { name: 'Check' }).click();
  await expect(card.locator('[data-check="testMode"]')).toContainText('never starts a real AI tool');
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).model).toBe('haiku');
  await tool.selectOption('custom');
  await card.getByRole('button', { name: 'Check' }).click();
  await expect(card.locator('[data-check="ok"]')).toContainText('The command from ai-dm.json is there');

  const cap = card.getByRole('spinbutton', { name: 'Most runs per hour' });
  await cap.fill('40');
  await cap.press('Enter');
  await card.getByRole('switch', { name: 'AI DM on' }).click();
  const status = card.locator('[data-slot="aidm-status"]');
  await expect(status.locator('[data-aidm="listening"]')).toBeVisible({ timeout: 10_000 });
  await expect(status).toContainText('of 40');
  await expect(page.locator('.ailink[data-link="app"]')).toContainText('Listening'); // the log panel's corner

  expect((await dmAct({ type: 'dmChat', text: 'Greet the party.' })).ok).toBe(true);
  await expect(status.locator('[data-runs="1"]')).toBeVisible({ timeout: 15_000 });
  await expect(status.locator('[data-aidm="listening"]')).toBeVisible({ timeout: 10_000 });
  await expect(status).toContainText('Last run: worked');
  await expect(page.getByText('The fake DM nods.').first()).toBeVisible();
  await expect(card.locator('[data-slot="aidm-usage"] [data-usage="session"]')).toContainText('1 runs');
  await expect(card.locator('[data-slot="aidm-usage"]')).toContainText('does not report tokens');

  await card.getByRole('button', { name: 'Wake AI DM' }).click();
  await expect(status.locator('[data-runs="2"]')).toBeVisible({ timeout: 15_000 });
  const runs = () => fs.readFileSync(runLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  await expect.poll(() => runs().length, { timeout: 10_000 }).toBe(2); // the count goes up when the run starts
  expect(runs()[1].why).toMatch(/pressed Wake/);
  await expect(status.locator('[data-aidm="listening"]')).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: 'test-results/aidm.png' });

  await card.getByRole('switch', { name: 'AI DM on' }).click();
  await expect(status).toHaveCount(0);
  await page.getByRole('radiogroup', { name: 'How the AI DM runs' }).getByRole('radio', { name: 'My own AI session' }).click();
  await expect(page.locator('[data-slot="start-line"]')).toContainText('Your rules come from the server');
  expect((await dmAct({ type: 'settings', patch: { aiRole: 'off' } })).ok).toBe(true);
  expect(errors).toEqual([]);
});
