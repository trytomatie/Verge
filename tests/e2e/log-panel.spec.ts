// End to end: the player's log panel. The Pin switch keeps it open; its header drags it, the corner grip
// resizes it; pin, place and size survive a reload; it stays inside the window when the window shrinks; a
// double-click on the header puts it back; dragging the open tab pins it; unpinned it closes again.
import { expect, test, type Page } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

async function join(page: Page) {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Barry');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
}

const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!;

/** Press at the middle of `sel` (or at an offset into it) and move by dx, dy in steps. */
async function drag(page: Page, sel: string, dx: number, dy: number, at?: { x: number; y: number }) {
  const b = await box(page, sel);
  const x = b.x + (at?.x ?? b.width / 2), y = b.y + (at?.y ?? b.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test('log panel: pin keeps it open, drag and resize stick after a reload, double-click resets, unpin closes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await join(page);
  const panel = page.locator('.logtab-panel');
  const pin = page.getByRole('switch', { name: 'Pin' });

  // unpinned: opens on hover, closes when the mouse leaves
  await page.mouse.move(1430, 330);
  await expect(panel).toBeVisible();
  await page.mouse.move(400, 400);
  await expect(panel).toBeHidden();

  // pinned: stays open without the mouse
  await page.mouse.move(1430, 330);
  await pin.click();
  await expect(pin).toHaveAttribute('aria-checked', 'true');
  await page.mouse.move(400, 400);
  await expect(panel).toBeVisible();

  // drag by the header (from its left part, away from the switch)
  const b0 = await box(page, '.logtab-panel');
  await drag(page, '.logpanel-head', -500, -150, { x: 30, y: 10 });
  const b1 = await box(page, '.logtab-panel');
  expect(Math.round(b1.x - b0.x)).toBe(-500);
  expect(Math.round(b1.y - b0.y)).toBe(-150);

  // resize by the corner grip
  await drag(page, '.logpanel-grip', 120, 90);
  const b2 = await box(page, '.logtab-panel');
  expect(Math.round(b2.width - b1.width)).toBe(120);
  expect(Math.round(b2.height - b1.height)).toBe(90);
  expect(Math.round(b2.x)).toBe(Math.round(b1.x));
  await page.screenshot({ path: 'test-results/log-panel-pinned.png' });

  // a reload keeps pin, place and size
  await page.reload();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(pin).toHaveAttribute('aria-checked', 'true');
  expect(await box(page, '.logtab-panel')).toEqual(b2);

  // a smaller window: pushed back inside it
  await drag(page, '.logpanel-head', 2000, 2000, { x: 30, y: 10 }); // into the bottom right corner
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(async () => {
    const b = await box(page, '.logtab-panel');
    return b.x >= 0 && b.y >= 0 && b.x + b.width <= 900 && b.y + b.height <= 600;
  }).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // double-click the header: back to the first place (right edge) and size, still pinned
  await page.locator('.logpanel-head .ttl').dblclick();
  const b3 = await box(page, '.logtab-panel');
  expect(Math.round(b3.x + b3.width)).toBe(1440);
  expect(Math.round(b3.width)).toBe(340);
  expect(Math.round(b3.height)).toBe(300);
  await expect(pin).toHaveAttribute('aria-checked', 'true');

  // unpinned it closes again; dragging the open tab pins it
  await pin.click();
  await page.mouse.move(400, 400);
  await expect(panel).toBeHidden();
  await page.mouse.move(1430, 330);
  await expect(panel).toBeVisible();
  await drag(page, '.logpanel-head', -300, 0, { x: 30, y: 10 });
  await expect(pin).toHaveAttribute('aria-checked', 'true');
  await page.mouse.move(100, 100);
  await expect(panel).toBeVisible();
  expect(errors).toEqual([]);
});

test('bloom slider in the menu: kept per browser, 0 = off', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await join(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  const bloom = page.getByRole('slider', { name: 'Bloom' });
  await expect(bloom).toHaveValue('1');
  await bloom.fill('0');
  expect(await page.evaluate(() => localStorage.getItem('verge.bloom'))).toBe('0');
  await page.waitForTimeout(200); // a few frames with the bloom filter off
  await bloom.fill('2');
  await page.reload();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('slider', { name: 'Bloom' })).toHaveValue('2');
  expect(errors).toEqual([]);
});
