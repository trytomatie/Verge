// End to end: the DM opens a wizard's card, Prepare spells, ticks a new prepared list from the spellbook and saves.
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

test('DM: Prepare spells from a wizard\'s card: spells by level, one counter, Save', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState();
  const sc = s.scenes[s.activeScene];
  const wiz = Object.values(s.characters).find(c => c.kind === 'pc' && c.sheet.classId === 'wizard' && Object.values(sc.tokens).some(t => t.charId === c.id));
  test.skip(!wiz, 'no wizard on the seed scene');
  const tk = Object.values(sc.tokens).find(t => t.charId === wiz!.id)!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Open card' }).click();
  await page.getByRole('button', { name: 'Prepare spells' }).click();

  const dlg = page.getByRole('dialog', { name: /prepare spells/ });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Spells in your spellbook');
  const slots = dlg.locator('.cc-spell:not(.lock)');
  const n = await slots.count();
  expect(n).toBeGreaterThan(0);
  // untick everything, then tick the first one
  for (let i = 0; i < n; i++) if ((await slots.nth(i).getAttribute('aria-pressed')) === 'true') await slots.nth(i).click();
  await expect(dlg.locator('.cc-summary .cc-count')).toContainText(/^0 of \d+$/);
  await slots.first().hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await slots.first().click();
  await expect(dlg.locator('.cc-summary .cc-count')).toContainText(/^1 of \d+$/);
  await page.screenshot({ path: 'test-results/prepare-spells.png' });
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => (await dmState()).characters[wiz!.id].sheet.prepared?.length).toBe(1);
  expect(errors).toEqual([]);
});
