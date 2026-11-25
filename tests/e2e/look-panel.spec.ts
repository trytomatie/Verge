// End to end: the player's Look panel (another character's card, top right) sits left of the Dice / Draw / Emote
// buttons instead of under them.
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

test('the Look panel covers neither the Dice / Draw / Emote buttons nor the action bar', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /^Wen Thistlewick/ }).first();
  await expect(page.locator('canvas').or(claim).first()).toBeVisible();
  if (!(await page.locator('canvas').isVisible())) await claim.click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState(), sc = s.scenes[s.activeScene];
  const other = Object.values(sc.tokens).find(t => t.charId && s.characters[t.charId]?.sheet.name.startsWith('Zib')) || Object.values(sc.tokens).find(t => t.charId && !s.characters[t.charId]?.sheet.name.startsWith('Wen'))!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [other.x + other.size / 2 - 0.5, other.y + other.size / 2 - 0.5]);
  await page.mouse.click(at.x, at.y);
  const panel = page.locator('.lookpanel');
  await expect(panel).toBeVisible();
  const p = (await panel.boundingBox())!;
  for (const sel of ['.dicebtn', '.drawbtn', '.emotebtn', '.actionbar']) {
    const b = await page.locator(sel).first().boundingBox();
    if (!b) continue;
    const overlap = p.x < b.x + b.width && b.x < p.x + p.width && p.y < b.y + b.height && b.y < p.y + p.height;
    expect(overlap, `${sel} overlaps the Look panel`).toBe(false);
  }
  await page.screenshot({ path: 'test-results/look-panel.png' });
  // let Wen go: later specs join as Chris and claim him from the pick screen
  await page.getByRole('button', { name: 'Close' }).first().click().catch(() => {});
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Switch character' }).click();
  await expect(page.locator('.statusbar')).toHaveCount(0);
});
