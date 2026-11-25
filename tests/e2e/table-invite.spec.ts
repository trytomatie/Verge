// End to end: the DM's Settings tab shows how players join: the home-network link (localhost only without a
// network) and the table password, hidden until Show.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

test('Settings: "Players join" shows the link and the table password behind Show', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'settings' }).click();
  const card = page.locator('.table-invite');
  await expect(card).toContainText('Players join');
  const { lanUrl } = await (await page.request.get('/api/session')).json();
  await expect(card).toContainText(lanUrl || `localhost:${cfg.port}`);
  if (lanUrl) {
    await expect(card).toContainText('Home network');
    await expect(card).not.toContainText(`localhost:${cfg.port}`);
  }
  const pw = card.getByLabel('Table password');
  await expect(pw).not.toContainText(cfg.password); // hidden: the DM may be streaming this screen
  await card.getByRole('button', { name: 'Show' }).click();
  await expect(pw).toHaveText(cfg.password);
  await card.screenshot({ path: 'test-results/table-invite.png' });
  await card.getByRole('button', { name: 'Hide' }).click();
  await expect(pw).not.toContainText(cfg.password);
});
