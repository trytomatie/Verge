// End to end: the dev review tool (client/src/review/, server/review.ts). F9 on the DM page, a pin on a token, a box
// on a panel, notes, Save: the folder (VERGE_REVIEWS_DIR = tests/e2e/.reviews from playwright.config.ts) holds
// shot.png with the map drawn (not blank) and review.json with both marks, the token and its square.
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
const reviews = path.resolve(import.meta.dirname, '.reviews');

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

test.use({ deviceScaleFactor: 2 }); // the shot is taken at the screen's pixel ratio

test('review tool: F9, a pin on a token and a box on a panel with notes, Save writes the shot and the JSON', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await expect(page.locator('.rv-corner')).toBeVisible(); // the corner button (dev only)
  const s = await dmState(), sc = s.scenes[s.activeScene];
  const tk = Object.values(sc.tokens).find(t => t.charId && !t.hidden)!;
  const name = s.characters[tk.charId!].sheet.name;
  await page.waitForTimeout(500); // the map fits itself after its first layout
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [tk.x, tk.y]);

  await page.keyboard.press('F9');
  await expect(page.locator('.rv-bar')).toBeVisible();
  // a pin on the token, with a note
  await page.mouse.click(at.x, at.y);
  await page.locator('.rv-edit input').fill('this token looks wrong');
  await page.keyboard.press('Enter');
  await expect(page.locator('.rv-pin')).toHaveCount(1);
  // a box over a panel (the DM queue), with a note
  const panel = await page.locator('.win', { hasText: 'Nothing waiting' }).last().boundingBox();
  expect(panel).toBeTruthy();
  await page.getByRole('button', { name: 'Box' }).click();
  await page.mouse.move(panel!.x + 4, panel!.y + 4);
  await page.mouse.down();
  await page.mouse.move(panel!.x + panel!.width / 2, panel!.y + panel!.height / 2, { steps: 4 });
  await page.mouse.move(panel!.x + panel!.width - 4, panel!.y + panel!.height - 4, { steps: 4 });
  await page.mouse.up();
  await page.locator('.rv-edit input').fill('panel too tall');
  await page.keyboard.press('Enter');
  await expect(page.locator('.rv-box')).toHaveCount(1);
  await page.locator('.rv-note').fill('e2e review check');

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.rv-status')).toContainText('Saved: reviews/', { timeout: 20_000 });
  const folder = (await page.locator('.rv-status').innerText()).replace(/^Saved: reviews\//, '').trim();
  expect(folder).toMatch(/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-e2e-review-check/);
  const dir = path.join(reviews, folder);
  expect(fs.existsSync(path.join(dir, 'shot.png'))).toBe(true);
  expect(fs.existsSync(path.join(dir, 'shot-clean.png'))).toBe(true);

  const j = JSON.parse(fs.readFileSync(path.join(dir, 'review.json'), 'utf8'));
  expect(j.page).toBe('dm');
  expect(j.role).toBe('dm');
  expect(j.note).toBe('e2e review check');
  expect(j.viewport).toMatchObject({ w: 1440, h: 900, dpr: 2 });
  expect(j.marks).toHaveLength(2);
  const [pin, box] = j.marks;
  expect(pin).toMatchObject({ n: 1, kind: 'pin', note: 'this token looks wrong' });
  expect(pin.target.element.tag).toBe('canvas');
  expect(pin.target.map.square).toEqual([tk.x, tk.y]);
  expect(pin.target.map.token).toMatchObject({ id: tk.id, name, charId: tk.charId });
  expect(box).toMatchObject({ n: 2, kind: 'box', note: 'panel too tall' });
  expect(box.w).toBeGreaterThan(20);
  expect(box.target.element.selector).toBeTruthy();
  expect(box.target.map).toBeUndefined();
  expect(j.context.activeScene).toEqual({ id: sc.id, name: sc.name });
  expect(Array.isArray(j.context.console)).toBe(true);
  expect(j.server.commit).toBeTruthy();

  // the map area of the clean shot is drawn, not black: sample a 9x9 grid of pixels inside the canvas
  const rect = await page.evaluate(() => (window as any).__vergeMap.canvas.getBoundingClientRect().toJSON());
  const img = sharp(path.join(dir, 'shot-clean.png'));
  const meta = await img.metadata();
  expect(meta.width).toBe(2880); // crisp: device pixels
  const scale = 2;
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const colours = new Set<string>();
  let bright = 0;
  for (let i = 1; i <= 9; i++)
    for (let k = 1; k <= 9; k++) {
      const x = Math.floor((rect.x + (rect.width * i) / 10) * scale), y = Math.floor((rect.y + (rect.height * k) / 10) * scale);
      const o = (y * info.width + x) * info.channels;
      colours.add(`${data[o]},${data[o + 1]},${data[o + 2]}`);
      if (data[o] + data[o + 1] + data[o + 2] > 60) bright++;
    }
  expect(colours.size).toBeGreaterThan(5);
  expect(bright).toBeGreaterThan(10);
  // the marked shot differs from the clean one (marks drawn in)
  expect(fs.readFileSync(path.join(dir, 'shot.png')).equals(fs.readFileSync(path.join(dir, 'shot-clean.png')))).toBe(false);

  // Esc closes the overlay; the app gets clicks again
  await page.keyboard.press('Escape');
  await expect(page.locator('.rv-bar')).toHaveCount(0);
});
