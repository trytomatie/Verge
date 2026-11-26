// The Campaigns tab: ids only on hover; Reset first says what is lost, then keeps the old save as a backup that
// Restore brings back.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

const camps = (page: import('@playwright/test').Page, body?: object) =>
  page.request.fetch('/api/campaigns', body ? { method: 'POST', data: body, headers: { origin: `http://localhost:${cfg.port}` } } : {}).then(r => r.json());

test('Reset warns what is lost, keeps a backup, and Restore brings it back', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const before = (await camps(page)).active as string;
  const made = (await camps(page, { op: 'create', name: 'Reset Test' })).id as string;
  try {
    await camps(page, { op: 'switch', id: made }); // saves the built-in campaign on the way out
    await page.reload();
    await page.getByRole('button', { name: 'campaigns' }).click();
    const row = page.locator(`[data-camp="${before}"]`);
    await expect(row).toBeVisible();
    await expect(page.locator('.camp-id')).toHaveCount(0); // no raw ids under the names
    await expect(row.locator('.camp-name')).toHaveAttribute('title', `Folder name: ${before}`);

    await row.getByRole('button', { name: 'Reset', exact: true }).click();
    const warn = row.getByRole('alert');
    await expect(warn).toContainText('starts over as it first was');
    await expect(warn).toContainText('kept as a backup');
    await warn.getByRole('button', { name: 'Cancel' }).click();
    await expect(warn).toHaveCount(0);

    await row.getByRole('button', { name: 'Reset', exact: true }).click();
    await row.getByRole('button', { name: 'Reset it' }).click();
    await expect(page.getByText('was reset. The old save is kept as a backup.')).toBeVisible();
    await expect(row.getByText(/Backup from/)).toBeVisible();
    expect((await camps(page)).list.find((c: { id: string }) => c.id === before).saved).toBe(false);

    await row.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText(': the backup is back')).toBeVisible();
    expect((await camps(page)).list.find((c: { id: string }) => c.id === before).saved).toBe(true);
  } finally {
    await camps(page, { op: 'switch', id: before });
    await camps(page, { op: 'delete', id: made, confirm: true });
  }
});
