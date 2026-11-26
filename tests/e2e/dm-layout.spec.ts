// End to end: the DM screen on laptop screens (client/src/dm/dmscreen.css). At 1366x768 the map is the biggest
// area and the panels sit side by side without overlapping; at the desktop app's smallest window (800x500) the side
// panels are drawers opened from the top bar. In both, the key controls are on screen and clear of each other, with
// an NPC card open and during a fight.
import { expect, test, type Locator, type Page } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (l: Locator) => (await l.boundingBox())!;
/** Overlap area of two boxes (a pixel of frame touching doesn't count). */
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) - 1) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) - 1);

async function clear(page: Page, named: Record<string, Locator>) {
  const boxes = await Promise.all(Object.entries(named).map(async ([k, l]) => [k, await boxOf(l)] as const));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i][1], boxes[j][1]), `${boxes[i][0]} overlaps ${boxes[j][0]}`).toBe(0);
}
async function onScreen(...ls: Locator[]) {
  for (const l of ls) await expect(l).toBeInViewport({ ratio: 1 });
}
const controls = (page: Page) => ({
  scene: page.getByLabel('Scene', { exact: true }),
  undo: page.locator('.dmtopbar').getByRole('button', { name: 'Undo' }),
  redo: page.locator('.dmtopbar').getByRole('button', { name: 'Redo' }),
  journal: page.locator('.dmtopbar').getByRole('button', { name: 'Journal' }),
  d20: page.locator('.dm-bottom [data-die="20"]'),
  narrate: page.getByLabel('Narration'),
  say: page.locator('.dm-bottom').getByRole('button', { name: 'Say' }),
  quick: page.locator('.quickbar'),
  dock: page.locator('.docktabs'),
});

// the next specs expect no fight: end it with both rails shown (at 800 px the initiative is a closed drawer)
test.afterEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const end = page.locator('.dm-left').getByRole('button', { name: 'End fight' });
  if (await end.isVisible().catch(() => false)) {
    await end.click();
    await expect(page.locator('.dm-left').getByRole('button', { name: 'Start fight' })).toBeVisible();
  }
});

test('DM screen at 1366x768: map biggest, panels side by side, every tab on screen, card and fight fit', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const c = controls(page), map = page.locator('.dm-map');
  await expect(page.locator('.dm-library')).toBeVisible();
  // no drawers here: both rails are open, the toggles hidden
  await expect(page.locator('.dm-drawer-toggle.left')).toBeHidden();
  await expect(page.locator('.dm-drawer-toggle.right')).toBeHidden();
  const panels = { top: page.locator('.dmtopbar'), left: page.locator('.dm-left'), map, bottom: page.locator('.dm-bottom'), right: page.locator('.dm-right') };
  await clear(page, panels);
  // the map is the biggest area: at least half the screen's width and a third of its area
  const m = await boxOf(map);
  expect(m.width).toBeGreaterThan(683);
  expect(m.width * m.height).toBeGreaterThan((1366 * 768) / 3);
  for (const k of ['left', 'bottom', 'right'] as const) {
    const b = await boxOf(panels[k]);
    expect(b.width * b.height, `${k} smaller than the map`).toBeLessThan(m.width * m.height);
  }
  // the top bar is one row
  expect((await boxOf(panels.top)).height).toBeLessThan(60);
  await onScreen(c.scene, c.undo, c.redo, c.journal, c.d20, c.narrate, c.say, c.quick, c.dock);
  await clear(page, { scene: c.scene, undo: c.undo, d20: c.d20, narrate: c.narrate, quick: c.quick, dock: c.dock });
  // the tabs: all twelve on screen at once (a few even rows), no scrolling and no hidden list
  const strip = page.locator('.dmtabs-strip');
  await expect(strip.locator('.tab')).toHaveCount(12);
  for (const tb of await strip.locator('.tab').all()) await expect(tb).toBeInViewport({ ratio: 1 });
  expect((await boxOf(strip)).height).toBeLessThan(110);
  await strip.getByRole('button', { name: 'Campaigns' }).click();
  await expect(page.locator('.dmtabs-strip .tab.on')).toHaveText('Campaigns');
  await expect(page.locator('.dmtabs-strip .tab.on')).toBeInViewport({ ratio: 1 });
  await page.locator('.dmtabs-strip').getByRole('button', { name: 'NPCs' }).click();
  // an NPC card keeps the tabs and the library on screen
  await page.locator('.dm-library button.row.chip').first().click();
  await expect(page.locator('.dm-cards .win')).toBeVisible();
  await onScreen(strip, page.locator('.dm-library button.row.chip').first());
  await clear(page, { card: page.locator('.dm-cards'), tabs: page.locator('.dm-browse') });
  // a fight: the action bar stays inside the map, clear of the quick bar and the dock tabs
  await page.locator('.dm-left').getByRole('button', { name: 'Start fight' }).click();
  await expect(page.locator('.dm-left').getByRole('button', { name: 'Next turn' })).toBeVisible();
  const bar = page.locator('.actionbar.compact');
  if (await bar.isVisible()) {
    await clear(page, { bar, quick: c.quick, dock: c.dock });
    const b = await boxOf(bar);
    expect(b.x).toBeGreaterThanOrEqual(m.x);
    expect(b.x + b.width).toBeLessThanOrEqual(m.x + m.width);
  }
  await onScreen(page.locator('.dm-left').getByRole('button', { name: 'Next turn' }), c.d20, c.narrate, c.quick, c.dock);
});

test('DM screen at the smallest desktop window (800x500): drawers from the top bar, nothing overlaps', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const c = controls(page), map = page.locator('.dm-map');
  await expect(page.locator('.dmtopbar')).toBeVisible();
  // the rails are put away: the map takes the width
  await expect(page.locator('.dm-left')).toBeHidden();
  await expect(page.locator('.dm-right')).toBeHidden();
  expect((await boxOf(map)).width).toBeGreaterThan(700);
  expect((await boxOf(map)).height).toBeGreaterThan(200);
  await clear(page, { top: page.locator('.dmtopbar'), map, bottom: page.locator('.dm-bottom') });
  await onScreen(c.scene, c.undo, c.redo, c.journal, c.d20, c.narrate, c.say, c.quick, c.dock);
  await clear(page, { quick: c.quick, dock: c.dock, d20: c.d20, narrate: c.narrate, say: c.say });
  // the side panel: a drawer over the map with the tabs and the library; an NPC card fits in it
  const right = page.locator('.dm-drawer-toggle.right');
  await right.click();
  await expect(right).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.dm-right')).toBeVisible();
  await page.locator('.dm-library button.row.chip').first().click();
  await onScreen(page.locator('.dm-cards .win > .row').first(), page.locator('.dmtabs-strip'));
  await clear(page, { top: page.locator('.dmtopbar'), drawer: page.locator('.dm-right') });
  // the left rail: one drawer at a time
  const left = page.locator('.dm-drawer-toggle.left');
  await left.click();
  await expect(page.locator('.dm-right')).toBeHidden();
  await expect(page.locator('.dm-left')).toBeVisible();
  const start = page.locator('.dm-left').getByRole('button', { name: 'Start fight' });
  await onScreen(start);
  await clear(page, { top: page.locator('.dmtopbar'), drawer: page.locator('.dm-left') });
  // a fight: Next turn in the drawer; the action bar inside the map, clear of the quick bar and its tabs
  await start.click();
  await onScreen(page.locator('.dm-left').getByRole('button', { name: 'Next turn' }));
  await left.click();
  await expect(page.locator('.dm-left')).toBeHidden();
  const bar = page.locator('.actionbar.compact');
  if (await bar.isVisible()) {
    await clear(page, { bar, quick: c.quick, dock: c.dock });
    await onScreen(bar);
  }
  await onScreen(c.quick, c.dock, c.d20, c.narrate);
});
