// End to end: the DM's quick bar (8 slots on the map's left edge, shown on the Party tab too) and the Show
// collision switch. A tool dragged from the "All tools" drawer onto it stays after a reload; switching Show
// collision off hides the wall overlay (the map's test hook), except while a wall brush is armed.
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

const SHOT = 'C:/Users/Chris/AppData/Local/Temp/claude/5ae0eb266b172ca3/1a2bac78-0d77-4a91-9b5e-c1c9b6017b17/scratchpad';

test('DM quick bar: always shown, filled by drag and drop, kept after a reload; Show collision hides the wall overlay', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const quick = (i: number) => page.locator(`.quickbar [data-quick="${i}"]`);
  const coll = quick(0);
  const overlay = () => page.evaluate(() => (window as any).__vergeMap.collision() as boolean);

  // the Party tab shows: the quick bar is there with its defaults, Show collision on (a switch)
  await expect(page.getByRole('tab', { name: 'Party' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.quickbar [data-quick]')).toHaveCount(8);
  await expect(coll).toHaveAttribute('data-tool', 'showCollision');
  await expect(coll).toHaveAttribute('role', 'switch');
  await expect(coll).toHaveAttribute('aria-checked', 'true');
  await expect(quick(7)).toHaveAttribute('data-tool', 'endFight');

  // the bar sits inside the map frame, clear of the dock tabs
  const bar = (await page.locator('.quickbar').boundingBox())!, tabs = (await page.locator('.docktabs').boundingBox())!;
  expect(bar.y + bar.height).toBeLessThan(tabs.y);
  expect(bar.width).toBeLessThan(70); // one column of 44 px slots

  // the Wall brush from the drawer onto quick slot 1; it's still there on the Party tab and after a reload
  await page.getByRole('tab', { name: 'DM tools' }).click();
  // with the taller tools bar docked: still clear of it and its tabs, all 8 slots in view (a second column if needed)
  const bar2 = (await page.locator('.quickbar').boundingBox())!, tabs2 = (await page.locator('.docktabs').boundingBox())!;
  expect(bar2.y + bar2.height).toBeLessThan(tabs2.y);
  await expect(quick(7)).toBeInViewport({ ratio: 1 });
  const last = (await quick(7).boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(bar2.y + bar2.height);
  await page.getByRole('button', { name: 'All tools' }).click();
  await page.locator('.tooldrawer [data-tool="wall"]').dragTo(quick(1));
  await expect(quick(1)).toHaveAttribute('data-tool', 'wall');
  await page.getByRole('button', { name: 'All tools' }).click();
  // a tools bar slot dragged onto the quick bar is copied, not taken off its page
  await page.locator('.toolsbar [data-slot="0"]').dragTo(quick(2));
  await expect(quick(2)).toHaveAttribute('data-tool', 'reveal');
  await expect(page.locator('.toolsbar [data-slot="0"]')).toHaveAttribute('data-tool', 'reveal');
  // reorder between quick slots; right-click leaves a slot, dragging it off clears it
  await quick(2).dragTo(quick(6));
  await expect(quick(6)).toHaveAttribute('data-tool', 'reveal');
  await expect(quick(2)).toHaveAttribute('data-tool', 'nextTurn');
  await quick(6).click({ button: 'right' });
  await expect(quick(6)).toHaveAttribute('data-tool', 'reveal');
  await quick(6).dragTo(page.locator('.dmtopbar'), { targetPosition: { x: 4, y: 4 } }); // not the map: it takes drops (NPCs)
  await expect(quick(6)).toHaveClass(/empty/);
  await page.getByRole('tab', { name: 'Party' }).click();
  await page.reload();
  await expect(quick(1)).toHaveAttribute('data-tool', 'wall');
  await expect(quick(6)).toHaveClass(/empty/);

  // hover shows the tooltip next to the slot
  await coll.hover();
  await expect(page.locator('.quickbar-tip')).toContainText('Show collision');
  await page.screenshot({ path: `${SHOT}/quickbar.png` });

  // Show collision off: the wall overlay goes; a wall brush armed from the quick bar shows it again (and opens the DM tools dock)
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  expect(await overlay()).toBe(true);
  await coll.click();
  await expect(coll).toHaveAttribute('aria-checked', 'false');
  await expect.poll(overlay).toBe(false);
  await quick(1).click();
  await expect(page.getByRole('tab', { name: 'DM tools' })).toHaveAttribute('aria-selected', 'true');
  await expect(quick(1)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(overlay).toBe(true);
  await page.screenshot({ path: `${SHOT}/quickbar-tools.png` });
  await page.keyboard.press('Escape'); // puts the brush away
  await expect.poll(overlay).toBe(false);
  // remembered after a reload; the tools bar's copy of the switch agrees
  await page.reload();
  await expect(coll).toHaveAttribute('aria-checked', 'false');
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await expect.poll(overlay).toBe(false);
  await page.getByRole('tab', { name: 'DM tools' }).click();
  const page1 = page.locator('.toolsbar [data-tool="showCollision"]');
  await expect(page1).toHaveAttribute('aria-checked', 'false');
  await page1.click();
  await expect(coll).toHaveAttribute('aria-checked', 'true');
  await expect.poll(overlay).toBe(true);
  expect(errors).toEqual([]);
});
