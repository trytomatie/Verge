// The Creature Creator: sprites show their names, "Add to library" confirms with a toast; a plain monster's card
// keeps the memory and relationship fields behind "Add story details".
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

test('Add to library confirms; sprite names show; a plain monster folds its story fields', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.locator('.dmtabs-strip [data-tab="npcs"]').click();
  await page.getByRole('button', { name: '+ New creature' }).click();
  await page.getByRole('button', { name: 'Stat block' }).first().click().catch(() => {}); // the editor's first tab
  const name = page.locator('.ce-cell.named .sprite-cap').first();
  await expect(name).toBeVisible();
  expect((await name.textContent())?.trim().length).toBeGreaterThan(0);
  const nameField = page.getByRole('textbox', { name: 'Name', exact: true }).first();
  await nameField.fill('Toast Goblin');
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('Added to the library: Toast Goblin')).toBeVisible();

  // its card: no story yet, so one button instead of the Memory / Relationships fields
  await page.locator('.dm-library').getByRole('button', { name: /Toast Goblin/ }).click();
  const mem = page.getByTestId('memory').first();
  await expect(mem.getByRole('button', { name: '+ Add story details' })).toBeVisible();
  await expect(mem.getByText('Relationships', { exact: true })).toHaveCount(0);
  await mem.getByRole('button', { name: '+ Add story details' }).click();
  await expect(page.getByTestId('memory').first().getByText('Relationships', { exact: true })).toBeVisible();
});
