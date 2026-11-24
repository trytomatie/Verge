// End to end: the tile kit editor (DM, scenes tab): a kit in the campaign's save folder opens over its sheet, a
// left-button stroke paints collision, Save writes collision.png (non-transparent where painted).
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import cfg from './test-config.json' with { type: 'json' };

const dir = path.join('tests/e2e/.saves', cfg.campaign, 'kits', 'test-cave');

test('the DM paints a kit tile\'s collision and saves it', async ({ page }) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(path.join(dir, 'collision.png'), { force: true });
  await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: 120, g: 90, b: 60, alpha: 1 } } }).png().toFile(path.join(dir, 'sheet.png'));
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify({
    name: 'Test cave building kit',
    tile_size: { width: 32, height: 32 },
    tileset_data: { tiles: [0, 32].map(x => ({ bounding_box: { x, y: 0, width: 32, height: 32 }, corners: { NW: 'lower', NE: 'lower', SW: 'lower', SE: 'lower' } })) },
  }));
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'scenes', exact: true }).click();
  await page.getByRole('button', { name: 'Tile kits' }).click();
  const dlg = page.getByRole('dialog', { name: 'Tile kits' });
  await expect(dlg.getByRole('combobox', { name: 'Kit' })).toHaveValue('test-cave');
  const cv = dlg.locator('canvas');
  await expect(cv).toBeVisible();
  const box = (await cv.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 12, { steps: 8 });
  await page.mouse.up();
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg.getByText(/^Saved/)).toBeVisible();
  const { data, info } = await sharp(path.join(dir, 'collision.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([64, 32]);
  expect(data[(2 * 64 + 2) * 4 + 3]).toBeGreaterThan(0); // painted where the stroke started (zoom 4: pixel 2,2)
  expect(data[(30 * 64 + 60) * 4 + 3]).toBe(0); // untouched corner
  expect(errors).toEqual([]);
});
