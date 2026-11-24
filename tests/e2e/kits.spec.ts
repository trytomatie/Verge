// End to end: the tile kit editor (DM, scenes tab): a kit in the campaign's save folder opens over its sheet, a
// left-button stroke paints collision, the bucket fills a tile's "covers characters", Save writes both masks, and a
// scene built from the kit follows: its walls and its overlay are rebuilt.
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import WebSocket from 'ws';
import type { GameState } from '../../shared/types.ts';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;
const dir = path.join('tests/e2e/.saves', cfg.campaign, 'kits', 'test-cave');

async function dm<T>(send: object | null): Promise<T> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => send && ws.send(JSON.stringify({ t: 'act', id: 1, a: send })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (!send && m.t === 'state') (ws.close(), res(m.s));
      if (send && m.t === 'res' && m.id === 1) (ws.close(), res(m));
    });
    ws.on('error', rej);
  });
}

/** A kit of two 32 px tiles (one colour, no masks yet) in the campaign's save folder. */
async function makeKit() {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['collision.png', 'over.png']) fs.rmSync(path.join(dir, f), { force: true });
  await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: 120, g: 90, b: 60, alpha: 1 } } }).png().toFile(path.join(dir, 'sheet.png'));
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify({
    name: 'Test cave building kit',
    tile_size: { width: 32, height: 32 },
    tileset_data: { tiles: [0, 32].map(x => ({ bounding_box: { x, y: 0, width: 32, height: 32 }, corners: { NW: 'lower', NE: 'lower', SW: 'lower', SE: 'lower' } })) },
  }));
}

test('the DM paints a kit\'s masks; a scene built from the kit follows when saved', async ({ page }) => {
  await makeKit();
  // a fine scene of 2 x 1 squares built from the kit (tile 0, tile 1)
  const up = await (await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];
  const map = await (await fetch(`${base}/api/maps?name=kit-test`, { method: 'POST', headers: { cookie: up, origin: base, 'content-type': 'image/png' }, body: fs.readFileSync(path.join(dir, 'sheet.png')) })).json();
  const add = await dm<{ ok: boolean; data: { scene: string } }>({ type: 'sceneAdd', name: 'Kit test', map, grid: { feet: 1, size: 6.4, cols: 10, rows: 5 }, kit: { id: 'test-cave', tiles: [0, 1] } });
  expect(add.ok).toBe(true);
  const sid = add.data.scene;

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
  // collision: an 8 px brush stroke across the top of tile 0 (zoom 4: the sheet's rows -1 to 6)
  await dlg.getByRole('button', { name: '8', exact: true }).click();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 12, { steps: 8 }); // to the sheet's x 25: the 8 px brush stays in tile 0
  await page.mouse.up();
  // covers characters: the bucket fills all of tile 1 (one colour)
  await dlg.getByRole('button', { name: 'Covers characters' }).click();
  await dlg.getByRole('button', { name: 'Fill' }).click();
  await expect(dlg.getByRole('slider', { name: 'Tolerance' })).toBeVisible();
  await page.mouse.click(box.x + 48 * 4, box.y + 16 * 4);
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved. 1 scene(s) built from this kit now use it.')).toBeVisible(); // a toast: the window closes
  await expect(dlg).toBeHidden();
  // opened again: the last layer and tool are still chosen
  await page.getByRole('button', { name: 'Tile kits' }).click();
  await expect(dlg.getByRole('button', { name: 'Covers characters' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dlg.getByRole('button', { name: 'Fill' })).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByRole('button', { name: 'Close' }).click();

  const col = await sharp(path.join(dir, 'collision.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([col.info.width, col.info.height]).toEqual([64, 32]);
  expect(col.data[(2 * 64 + 2) * 4 + 3]).toBeGreaterThan(0); // where the stroke started
  expect(col.data[(30 * 64 + 60) * 4 + 3]).toBe(0); // untouched
  const ov = await sharp(path.join(dir, 'over.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(ov.data[(31 * 64 + 63) * 4 + 3]).toBeGreaterThan(0); // tile 1 filled to its corner
  expect(ov.data[(31 * 64 + 31) * 4 + 3]).toBe(0); // the fill stays in its tile
  const s = await dm<GameState>(null);
  const sc = s.scenes[sid];
  expect(sc.map?.over).toMatch(/^\/c\/maps\/kit-test-over-/);
  // the stroke covers the top 1 ft cells of square 0 (6.4 px each) from x 0 to about 29: cells 0-3 of row 0
  expect(sc.walls).toEqual(expect.arrayContaining(['0,0', '1,0', '2,0', '3,0']));
  expect(sc.walls!.some(k => Number(k.split(',')[1]) >= 2)).toBe(false);
  expect(sc.walls!.some(k => Number(k.split(',')[0]) >= 5)).toBe(false); // square 1 (tile 1) has no collision
  expect(errors).toEqual([]);
});

test('Tile collision on the map: click a square, paint its kit tile there, the scene\'s walls follow', async ({ page }) => {
  // a 2 x 1 square scene from the kit (tile 1 on both squares), made the active scene (switched back at the end:
  // later specs expect the campaign's own scene)
  await makeKit();
  const before = (await dm<GameState>(null)).activeScene;
  const up = (await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];
  const map = await (await fetch(`${base}/api/maps?name=kit-map`, { method: 'POST', headers: { cookie: up, origin: base, 'content-type': 'image/png' }, body: fs.readFileSync(path.join(dir, 'sheet.png')) })).json();
  const add = await dm<{ ok: boolean; data: { scene: string } }>({ type: 'sceneAdd', name: 'Kit map', map, grid: { feet: 1, size: 6.4, cols: 10, rows: 5 }, kit: { id: 'test-cave', tiles: [1, 1] }, activate: true, party: false });
  expect(add.ok).toBe(true);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('tab', { name: 'DM tools' }).click();
  await page.locator('.toolsbar [data-slot][data-tool="kitTile"]').click();
  // click the second square (cells 5-9): the editor opens on the map there
  const at = await page.evaluate(() => (window as any).__vergeMap.square(7, 2));
  await page.mouse.click(at.x, at.y);
  const dlg = page.getByRole('dialog', { name: 'Tile collision: Kit map' });
  await expect(dlg).toBeVisible();
  // the map view: 2 squares of tile 1 side by side; fill the clicked one (tile 1) with the bucket
  await dlg.getByRole('button', { name: 'Fill' }).click();
  const box = (await dlg.locator('canvas').boundingBox())!;
  await page.mouse.click(box.x + 40 * 3, box.y + 16 * 3); // zoom 3: the second square's pixel (8, 16)
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Saved\. \d scene\(s\) built from this kit now use it\.$/)).toBeVisible(); // this one and the earlier test's
  await expect(dlg).toBeHidden();
  const col = await sharp(path.join(dir, 'collision.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(col.data[(16 * 64 + 40) * 4 + 3]).toBeGreaterThan(0); // tile 1 on the sheet (x 32-63) is solid
  expect(col.data[(16 * 64 + 8) * 4 + 3]).toBe(0); // tile 0 untouched
  // both squares use tile 1: every cell of the scene is a wall now
  const s = await dm<GameState>(null);
  expect(s.scenes[add.data.scene].walls?.length).toBe(50);
  expect((await dm<{ ok: boolean }>({ type: 'scene', id: before, party: false })).ok).toBe(true);
  expect(errors).toEqual([]);
});
