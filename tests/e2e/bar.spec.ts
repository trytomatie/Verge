// End to end: the player's BG3-like action bar. Custom is rearranged by drag & drop and sticks after a
// reload; icons leave Custom by right-click and come back by dropping them on its tab; the cost tabs show
// their own pages; the portrait opens the sheet, Esc the options, the inventory button its drawer.
import { expect, test, type Page } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable } from './join.ts';

async function joinAsMop(page: Page) {
  await joinTable(page, 'Barry');
  // a new browser context joins as the same player again: Barry may already play Mop
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
}

const slot = (page: Page, i: number) => page.locator(`[data-slot="${i}"]`);
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

test('Custom: dragging an icon moves it, swaps with a filled one, and sticks after a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await joinAsMop(page);
  await expect(tab(page, 'Custom')).toHaveAttribute('aria-selected', 'true');
  const a = await slot(page, 0).getAttribute('aria-label');
  const b = await slot(page, 1).getAttribute('aria-label');
  expect(a && b).toBeTruthy();
  await expect(slot(page, 25)).toHaveClass(/empty/);

  await slot(page, 0).dragTo(slot(page, 25)); // into an empty slot
  await expect(slot(page, 25)).toHaveAttribute('aria-label', a!);
  await expect(slot(page, 0)).toHaveClass(/empty/);
  await slot(page, 1).dragTo(slot(page, 25)); // onto a filled one: they swap
  await expect(slot(page, 25)).toHaveAttribute('aria-label', b!);
  await expect(slot(page, 1)).toHaveAttribute('aria-label', a!);

  await page.reload();
  await expect(slot(page, 25)).toHaveAttribute('aria-label', b!);
  await expect(slot(page, 1)).toHaveAttribute('aria-label', a!);
  await expect(slot(page, 0)).toHaveClass(/empty/);
  expect(errors).toEqual([]);
});

test('right-click leaves an icon alone; dragging it off the bar takes it off Custom; dropping it on the Custom tab brings it back', async ({ page }) => {
  await joinAsMop(page);
  const name = (await slot(page, 1).getAttribute('aria-label'))!;
  await slot(page, 1).click({ button: 'right' });
  await expect(slot(page, 1)).toHaveAttribute('aria-label', name); // a stray right-click loses nothing
  await slot(page, 1).dragTo(page.locator('canvas'), { targetPosition: { x: 30, y: 30 } });
  await expect(page.locator(`[data-slot][aria-label="${name}"]`)).toHaveCount(0);
  await page.reload(); // stays off
  await expect(page.locator(`[data-slot][aria-label="${name}"]`)).toHaveCount(0);

  await tab(page, 'Actions').click();
  const onActions = page.locator(`[data-slot][aria-label="${name}"]`);
  await expect(onActions).toHaveCount(1);
  await onActions.dragTo(tab(page, 'Custom'));
  await tab(page, 'Custom').click();
  await expect(page.locator(`[data-slot][aria-label="${name}"]`)).toHaveCount(1);
});

test('the cost tabs have their own pages and the last tab is remembered', async ({ page }) => {
  await joinAsMop(page);
  await tab(page, 'Bonus actions').click();
  await expect(tab(page, 'Bonus actions')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Bonus actions' })).toBeVisible();
  const bonus = await page.locator('button[data-slot]').count();
  await tab(page, 'Actions').click();
  const actions = await page.locator('button[data-slot]').count();
  expect(actions).toBeGreaterThan(bonus); // Dash, Dodge, weapons... are actions
  await page.reload();
  await expect(tab(page, 'Actions')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Custom').click();
});

test('the portrait opens the sheet; Esc opens the options; the inventory has its own drawer', async ({ page }) => {
  await joinAsMop(page);
  await page.getByRole('button', { name: /Mop Grubb · Your sheet/ }).click();
  await expect(page.getByRole('button', { name: 'Close (C)' })).toBeVisible();
  await page.keyboard.press('Escape'); // closes the open drawer first
  await expect(page.getByRole('button', { name: 'Close (C)' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Switch character' })).toBeVisible();
  await expect(page.getByLabel('Language')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close (I)' })).toBeVisible();
});

test('H slides the bar away and back; it stays hidden after a reload', async ({ page }) => {
  await joinAsMop(page);
  const bar = page.locator('.actionbar');
  await page.locator('canvas').click({ position: { x: 5, y: 5 } }); // keys go to the page, not an input
  await page.keyboard.press('h');
  await expect(bar).toHaveClass(/down/);
  await page.reload();
  await expect(page.locator('.actionbar')).toHaveClass(/down/);
  await page.getByRole('button', { name: 'Show the action bar (H)' }).click();
  await expect(page.locator('.actionbar')).not.toHaveClass(/down/);
});
