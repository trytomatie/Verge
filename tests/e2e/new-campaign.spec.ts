// End to end: a new DM's first steps. Create opens the new campaign at once; its blank Start scene shows an
// "Add a map picture" hint, which opens the scene editor with "Set as active scene" already on.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

const camps = (page: import('@playwright/test').Page, body?: object) =>
  page.request.fetch('/api/campaigns', body ? { method: 'POST', data: body, headers: { origin: `http://localhost:${cfg.port}` } } : {}).then(r => r.json());

test('Create opens the new campaign; an empty map offers "Add a map picture"; its first scene opens by default', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const before = (await camps(page)).active as string;
  let made = '';
  try {
    await page.getByRole('button', { name: 'campaigns' }).click();
    await expect(page.getByText('Create opens the new campaign.')).toBeVisible();
    await page.getByLabel('Campaign name').fill('Flow Test');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByText('Created and opened: Flow Test')).toBeVisible();
    made = (await camps(page)).active;
    expect(made).not.toBe(before);
    await expect(page.getByLabel('Scene', { exact: true })).toHaveValue('s1'); // the new campaign's blank Start scene

    const hint = page.locator('.map-empty-hint');
    await expect(hint).toContainText('This scene has no map picture.');
    await hint.getByRole('button', { name: 'Add a map picture' }).click();
    const editor = page.locator('.scened');
    await expect(editor).toBeVisible();
    await expect(editor.getByLabel('Set as active scene')).toBeChecked();
    await editor.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(editor).toHaveCount(0);
  } finally {
    await camps(page, { op: 'switch', id: before });
    if (made && made !== before) await camps(page, { op: 'delete', id: made, confirm: true });
  }
});
