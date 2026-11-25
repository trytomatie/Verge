// End to end: the DM's table controls. Invite players (top bar popup: links, password behind Show, Copy invite),
// the Saved indicator, the curtain's name, the Windows app's Open to players / Stop table (window.vergeDesk faked),
// the connection-lost banner (the socket dropped by the test), and the DM link page.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('Invite players: the popup shows the link, the password behind Show, and Copy invite copies both', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const bar = page.locator('.dmtopbar');
  await bar.getByRole('button', { name: 'Invite players' }).click();
  const pop = page.getByRole('dialog', { name: 'Invite players' });
  const { lanUrl } = await (await page.request.get('/api/session')).json();
  const link = lanUrl || `http://localhost:${cfg.port}`;
  await expect(pop).toContainText(link);
  await expect(pop.getByLabel('Table password')).not.toContainText(cfg.password);
  await pop.getByRole('button', { name: 'Show' }).click();
  await expect(pop.getByLabel('Table password')).toHaveText(cfg.password);
  await pop.getByRole('button', { name: 'Copy invite' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()).then(s => s.replace(/\r\n/g, '\n'))).toBe(`Join my Verge table: ${link}\nTable password: ${cfg.password}`);
  await pop.screenshot({ path: 'test-results/invite-popup.png' });
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  // "No players online" opens it too
  const nobody = bar.getByRole('button', { name: 'No players online' });
  if (await nobody.count()) {
    await nobody.click();
    await expect(pop).toBeVisible();
    await pop.getByRole('button', { name: 'Close' }).click();
  }
});

test('Saved shows after a change; the curtain toggle is called Curtain', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByLabel('Campaign notes');
  await notes.fill(`flow test ${Date.now()}`);
  await notes.blur();
  await expect(page.locator('.dmtopbar .saved-badge')).toHaveText('Saved');
  await expect(page.locator('.dmtopbar').getByRole('switch', { name: 'Curtain' })).toBeVisible();
});

test('Windows app: Open to players while preparing, Stop table in Settings (two clicks)', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { vergeDesk: object; deskCalls: string[] };
    w.deskCalls = [];
    w.vergeDesk = { openToPlayers: async () => (w.deskCalls.push('open'), true), stopTable: async () => (w.deskCalls.push('stop'), true) };
  });
  // preparing: the server says so in /api/session (the app starts it with localOnly)
  await page.route('**/api/session', async route => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), localOnly: true } });
  });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const bar = page.locator('.dmtopbar');
  await expect(bar).toContainText("Preparing: players can't join yet");
  await expect(bar.getByRole('button', { name: 'Invite players' })).toHaveCount(0);
  await bar.getByRole('button', { name: 'Open to players' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { deskCalls: string[] }).deskCalls)).toEqual(['open']);

  await page.getByRole('button', { name: 'settings' }).click();
  const stop = page.locator('.stop-table');
  await stop.getByRole('button', { name: 'Stop table' }).click();
  await expect(stop.getByRole('button', { name: 'Sure? Stop table' })).toBeVisible();
  await stop.getByRole('button', { name: 'Sure? Stop table' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { deskCalls: string[] }).deskCalls)).toEqual(['open', 'stop']);
});

test('in a browser the app controls do not show', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'settings' }).click();
  await expect(page.locator('.table-invite')).toBeVisible();
  await expect(page.locator('.stop-table')).toHaveCount(0);
  await expect(page.locator('.dmtopbar')).not.toContainText('Open to players');
});

test('connection lost: a banner, the screen inert until the link is back', async ({ page }) => {
  let drop = false;
  const open = new Set<import('@playwright/test').WebSocketRoute>();
  await page.routeWebSocket(/\/ws$/, ws => {
    if (drop) return ws.close();
    ws.connectToServer();
    open.add(ws);
  });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const banner = page.getByRole('alert').filter({ hasText: 'Connection to the table lost' });
  await expect(page.locator('.dmtopbar')).toBeVisible();
  await expect(banner).toHaveCount(0);
  drop = true;
  for (const ws of open) await ws.close();
  await expect(banner).toBeVisible();
  await expect(page.locator('.table-root')).toHaveAttribute('inert', '');
  await page.screenshot({ path: 'test-results/connection-lost.png' });
  drop = false; // the client dials again every 1.5 s
  await expect(banner).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('.table-root')).not.toHaveAttribute('inert', '');
});

test('/dm with a wrong key: a page that says where the DM link comes from', async ({ page }) => {
  const r = await page.goto('/dm?key=not-the-key');
  expect(r?.status()).toBe(403);
  await expect(page.getByRole('heading', { name: 'This DM link does not work' })).toBeVisible();
  await expect(page.getByText('Copy DM link')).toBeVisible();
  expect(await page.content()).not.toContain(cfg.dmKey);
  await page.getByRole('link', { name: 'Player login' }).click();
  await expect(page.getByLabel('Table password')).toBeVisible();
});
