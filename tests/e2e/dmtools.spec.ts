// End to end: the DM tools hotbar. Page 1 holds the tools; a library NPC dragged onto a slot of another
// page becomes a quick-spawn slot (kept after a reload) that arms "click a square"; right-click removes a
// slot; right-click on empty ground puts an armed tool away.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
async function dmState(): Promise<GameState> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'state') (ws.close(), res(m.s));
    });
    ws.on('error', rej);
  });
}

test('DM tools: pages of slots, an NPC spawn slot by drag and drop, right-click to remove or put a tool away', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('tab', { name: 'DM tools' }).click();
  const slot = (i: number) => page.locator(`.toolsbar [data-slot="${i}"]`);
  await expect(slot(0)).toHaveAttribute('data-tool', 'reveal');
  await expect(page.locator('.toolsbar .icongrid').first().locator('[data-slot]')).toHaveCount(36);
  await page.getByRole('tab', { name: 'Sounds' }).click(); // page 2: the sounds, each with its note badge
  await expect(slot(0)).toHaveAttribute('aria-label', 'Sound: Door');
  await expect(page.locator('.toolsbar .icongrid .sfxbadge')).toHaveCount(7);
  await page.getByRole('tab', { name: 'Page 1' }).click();

  // a brush is lit while armed; right-click on empty ground puts it away
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await slot(0).click();
  await expect(slot(0)).toHaveAttribute('aria-pressed', 'true');
  const s = await dmState(), sc = s.scenes[s.activeScene];
  const taken = new Set(Object.values(sc.tokens).map(t => `${t.x},${t.y}`));
  const free = [3, 4, 5, 6, 7].map(x => [x, 3]).find(([x, y]) => !taken.has(`${x},${y}`) && !sc.walls?.includes(`${x},${y}`))!; // near the top left
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), free);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(slot(0)).toHaveAttribute('aria-pressed', 'false');

  // page 4 starts empty (page 3 is the music); Snikkle from the library list becomes a spawn slot there and stays after a reload
  await page.getByRole('tab', { name: 'Page 4' }).click();
  await expect(slot(0)).toHaveClass(/empty/);
  await page.getByRole('button', { name: 'npcs' }).click();
  await page.getByRole('button', { name: /Snikkle/ }).first().dragTo(slot(0));
  await expect(slot(0)).toHaveAttribute('aria-label', 'Snikkle');
  await page.reload();
  await page.getByRole('tab', { name: 'DM tools' }).click();
  await expect(page.getByRole('tab', { name: 'Page 4' })).toHaveAttribute('aria-selected', 'true');
  await expect(slot(0)).toHaveAttribute('aria-label', 'Snikkle');

  // click arms it, a click on a square places one there
  const before = Object.values((await dmState()).characters).filter(c => c.sheet.name.startsWith('Snikkle')).length;
  await slot(0).click();
  await expect(slot(0)).toHaveAttribute('aria-pressed', 'true');
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const at2 = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), free);
  await page.mouse.click(at2.x, at2.y);
  await expect.poll(async () => Object.values((await dmState()).characters).filter(c => c.sheet.name.startsWith('Snikkle')).length).toBe(before + 1);
  await expect(slot(0)).toHaveAttribute('aria-pressed', 'false');

  // right-click leaves it; dragging it off the bar takes it off the page
  await slot(0).click({ button: 'right' });
  await expect(slot(0)).not.toHaveClass(/empty/);
  await slot(0).dragTo(page.locator('.dmtopbar'), { targetPosition: { x: 4, y: 4 } }); // not the map: it takes drops (NPCs)
  await expect(slot(0)).toHaveClass(/empty/);

  // on/off tools are switches (lamp, aria-checked), keyboard included; Adv/Dis is one Dis | Normal | Adv switch
  await page.getByRole('tab', { name: 'Page 1' }).click();
  const hidden = page.locator('.toolsbar [data-tool="hidden"]').first();
  await expect(hidden).toHaveAttribute('role', 'switch');
  await hidden.press('Space');
  await expect(hidden).toHaveAttribute('aria-checked', 'true');
  await expect(hidden.locator('.lamp')).toHaveClass(/lit/);
  await hidden.press('Enter');
  await expect(hidden).toHaveAttribute('aria-checked', 'false');
  const secret = page.getByRole('switch', { name: 'Secret' });
  await secret.press('Space');
  await expect(secret).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Normal' }).press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Adv' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'Adv' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('DM tools drawer: search by keyword, groups fold, a group dragged onto a slot opens as a dropdown', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('tab', { name: 'DM tools' }).click();
  await page.getByRole('button', { name: 'All tools' }).click();
  const drawer = page.locator('.tooldrawer');
  await expect(drawer.locator('[data-tool="sfx:door"]')).toBeVisible(); // every group open at first
  await drawer.getByRole('searchbox').fill('door');
  await expect(drawer.locator('[data-tool="sfx:door"]')).toBeVisible();
  await expect(drawer.locator('[data-tool="wall"]')).toHaveCount(0);
  await drawer.getByRole('searchbox').fill('nebel');
  await expect(drawer.locator('[data-tool="fogAll"]')).toBeVisible();
  await drawer.getByRole('searchbox').fill('');
  await expect(drawer.locator('[data-tool^="sfx:"]')).toHaveCount(7);
  await drawer.locator('[data-group-head="sfx"]').click(); // folds
  await expect(drawer.locator('[data-tool^="sfx:"]')).toHaveCount(0);
  await drawer.locator('[data-group-head="sfx"]').click();

  await page.getByRole('tab', { name: 'Page 5' }).click();
  const slot = page.locator('.toolsbar [data-slot="0"]');
  await drawer.locator('[data-group-head="sfx"]').dragTo(slot);
  await expect(slot).toHaveAttribute('data-tool', 'group:sfx');
  await page.getByRole('button', { name: 'All tools' }).click(); // close the drawer
  await slot.click();
  const fly = page.locator('.toolflyout');
  await expect(fly.locator('[data-tool^="sfx:"]')).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(fly).toHaveCount(0);
  expect(errors).toEqual([]);
});
