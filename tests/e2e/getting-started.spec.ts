// The DM screen's Getting started card on a new campaign: each step's button goes to its place, Hide puts it away
// for the campaign (saved in its settings), Settings brings it back. The quick bar shows its tip on keyboard focus.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

const camps = (page: import('@playwright/test').Page, body?: object) =>
  page.request.fetch('/api/campaigns', body ? { method: 'POST', data: body, headers: { origin: `http://localhost:${cfg.port}` } } : {}).then(r => r.json());

test('Getting started: buttons lead to the right places, Hide is remembered, Settings shows it again', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const before = (await camps(page)).active as string;
  // the seed campaign has maps and creatures (ticked), but nobody joined yet
  const seedCard = page.getByRole('region', { name: 'Getting started' });
  await expect(seedCard.locator('[data-step="map"]')).toHaveClass(/\bdone\b/);
  await expect(seedCard.locator('[data-step="creatures"]')).toHaveClass(/\bdone\b/);
  await expect(seedCard.locator('[data-step="players"]')).not.toHaveClass(/\bdone\b/);
  const made = (await camps(page, { op: 'create', name: 'Start Test' })).id as string;
  try {
    await camps(page, { op: 'switch', id: made });
    await page.reload();
    const card = page.getByRole('region', { name: 'Getting started' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'Add monsters and NPCs' }).click();
    await expect(page.locator('.dmtabs-strip [data-tab="npcs"]')).toHaveClass(/\bon\b/);
    await card.getByRole('button', { name: 'New campaign...' }).click();
    await expect(page.locator('.dmtabs-strip [data-tab="campaigns"]')).toHaveClass(/\bon\b/);
    await expect(page.getByLabel('Campaign name')).toBeVisible();

    await card.getByRole('button', { name: 'Invite players' }).click();
    const invite = page.getByRole('dialog', { name: 'Invite players' });
    await expect(invite).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(invite).toHaveCount(0);

    await card.getByRole('button', { name: 'Add a map' }).click();
    await expect(page.locator('.scened')).toBeVisible();
    await page.locator('.scened').getByRole('button', { name: 'Close', exact: true }).click();

    await card.getByRole('button', { name: 'Hide Getting started' }).click();
    await expect(card).toHaveCount(0);
    await page.reload(); // saved with the campaign, not in this browser
    await expect(page.getByRole('region', { name: 'Getting started' })).toHaveCount(0);
    await page.locator('.dmtabs-strip [data-tab="settings"]').click();
    const show = page.getByRole('switch', { name: 'Show Getting started' });
    await expect(show).toHaveAttribute('aria-checked', 'false');
    await show.click();
    await expect(page.getByRole('region', { name: 'Getting started' })).toBeVisible();
  } finally {
    await camps(page, { op: 'switch', id: before });
    await camps(page, { op: 'delete', id: made, confirm: true });
  }
});

test('quick bar: a slot shows its name and tip on keyboard focus', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const slot = page.locator('.quickbar button[data-tool]').first();
  await expect(slot).toBeVisible();
  await slot.focus();
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip.locator('b')).toHaveText((await slot.getAttribute('aria-label')) || '');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await expect(tip).toHaveCount(0);
});
