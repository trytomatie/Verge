// End to end: streaming on Twitch without Twitch (the server runs with VERGE_NO_TWITCH=1). The DM opens the
// Stream tab, Connect is refused in test mode, the test chat plays viewers: !join fills the name pool, a vote
// started from the tab counts a typed number, a full chaos meter waits for the DM's OK and goes to the AI DM.
// The OBS overlay (/overlay, no login, transparent) shows the vote with counts and a timer, the meter and the
// complication; ?widgets= picks parts. Players never get the stream.
import { expect, test, type Page } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;

/** A DM socket for quick setup: act() sends an action and waits for its answer. */
async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean; error?: string; data?: unknown }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string; data?: unknown }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    close: () => ws.close(),
  };
}

async function openStreamTab(page: Page) {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'Stream', exact: true }).click();
  await expect(page.getByTestId('stream-panel')).toBeVisible({ timeout: 20_000 });
}

/** Types a chat line in the Stream tab's test chat as a viewer. */
async function chat(page: Page, viewer: string, line: string) {
  await page.getByLabel('Viewer name').fill(viewer);
  await page.getByLabel('Chat line').fill(line);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByLabel('Chat line')).toHaveValue('');
}

test('the Stream tab: test mode refuses Twitch, the test chat runs the commands, a vote, the chaos meter with the DM\'s OK', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'streamConfig', cfg: { cmdCooldownS: 0, chaosMin: 2, chaosPct: 0, chaosApproval: true } });
  await openStreamTab(page);
  await expect(page.getByTestId('stream-status')).toHaveText('Not connected');
  // no real Twitch from tests: Connect is refused, the channel is kept
  await page.getByLabel('Channel name').fill('verge_test_channel');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/switched off on this server \(test mode\)/)).toBeVisible();
  await expect(page.getByTestId('stream-status')).toHaveText('Not connected');

  // !join: the name pool
  await chat(page, 'Kat_92', '!join');
  await expect(page.getByTestId('stream-recent')).toContainText('Kat_92: !join · joined the name pool');
  await expect(page.getByTestId('stream-pool')).toHaveText('1 name waiting: Kat_92');

  // a vote from the tab; a typed number counts
  await page.getByLabel('Question').fill('Which door?');
  await page.getByLabel('Options, one per line (2 to 5)').fill('Left\nRight');
  await page.getByLabel('Seconds', { exact: true }).fill('120');
  await page.getByRole('button', { name: 'Start the vote' }).click();
  const vote = page.getByTestId('stream-vote');
  await expect(vote).toContainText('Which door?');
  await chat(page, 'bob', '2');
  await expect(vote).toContainText('2. Right: 1 vote');
  await expect(vote).toContainText(/1\d\d s left/);

  // the chaos meter: two viewers fill it; it waits for the DM
  await chat(page, 'ann', '!chaos');
  await expect(page.getByTestId('stream-meter')).toHaveText('Meter: 1 of 2');
  await chat(page, 'cat', '!chaos');
  const pending = page.getByTestId('stream-pending');
  await expect(pending).toContainText('Waiting for you:');
  const what = (await pending.locator('span').nth(1).textContent())!; // one from the list, picked at random
  expect(what.length).toBeGreaterThan(5);
  await expect(page.getByTestId('stream-meter')).toContainText('Resting for');
  await pending.getByRole('button', { name: 'Send to the AI DM' }).click();
  await expect(pending).toBeHidden();
  await expect(page.getByText(`Last one: ${what}`)).toBeVisible();

  // the word filter drops a line
  await page.getByTestId('stream-filter').fill('placeholderword');
  await page.getByLabel('Chat line').click(); // leaving the field saves it
  await chat(page, 'eve', '!suggest a placeholderword idea');
  await expect(page.getByTestId('stream-recent')).toContainText('dropped by the word filter');
  dm.close();
  expect(errors).toEqual([]);
});

test('the overlay: no login, transparent, the vote with counts and a timer, the meter, the complication; widgets pick parts', async ({ browser }) => {
  const dm = await dmSocket();
  // the vote from the test above may still run: end it, then a fresh one
  await dm.act({ type: 'streamVoteEnd', cancel: true });
  await dm.act({ type: 'streamConfig', cfg: { chaosApproval: false, chaosCooldownS: 0, chaosMin: 3, chaosPct: 0, cmdCooldownS: 0 } });
  expect((await dm.act({ type: 'streamVote', question: 'Fight or flee?', options: ['Fight', 'Flee', 'Talk'], seconds: 200 })).ok).toBe(true);
  await dm.act({ type: 'streamChat', name: 'v1', text: '1' });
  await dm.act({ type: 'streamChat', name: 'v2', text: '3' });
  await dm.act({ type: 'streamChat', name: 'v3', text: '3' });
  await dm.act({ type: 'streamChat', name: 'v4', text: '!chaos' });

  const ctx = await browser.newContext(); // no cookies: a browser source in OBS
  const page = await ctx.newPage();
  await page.goto('/overlay');
  const vote = page.getByTestId('ov-vote');
  await expect(vote).toContainText('Fight or flee?');
  await expect(page.getByTestId('ov-count-1')).toHaveText('1');
  await expect(page.getByTestId('ov-count-3')).toHaveText('2');
  await expect(page.getByTestId('ov-timer')).toHaveText(/^1\d\ds$/);
  await expect(page.getByTestId('ov-chaos')).toContainText('1/3');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  // pixel boxes at a whole-number scale
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--s').trim())).toBe('2px');
  // the meter fills: a complication shows (no approval this time)
  await dm.act({ type: 'streamChat', name: 'v5', text: '!chaos' });
  await dm.act({ type: 'streamChat', name: 'v6', text: '!chaos' });
  await expect(page.getByTestId('ov-complication')).toBeVisible();
  // live counts
  await dm.act({ type: 'streamChat', name: 'v1', text: '2' });
  await expect(page.getByTestId('ov-count-2')).toHaveText('1');
  await expect(page.getByTestId('ov-count-1')).toHaveText('0');

  // only some widgets, bigger
  await page.goto('/overlay?widgets=vote&scale=3');
  await expect(page.getByTestId('ov-vote')).toBeVisible();
  await expect(page.getByTestId('ov-chaos')).toHaveCount(0);
  await expect(page.getByTestId('ov-complication')).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--s').trim())).toBe('3px');

  // the public data has no DM-only parts
  const json = await (await page.request.get('/api/overlay')).text();
  for (const x of ['placeholderword', 'filter', 'pending', 'suggestions', 'ignored', 'pool']) expect(json).not.toContain(x);
  await dm.act({ type: 'streamVoteEnd', cancel: true });
  await ctx.close();
  dm.close();
});
