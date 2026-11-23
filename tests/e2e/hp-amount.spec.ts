// End to end: the token menu's damage / heal amount starts at 1 and the mouse wheel steps it (Shift: 5).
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

test('token menu: the HP amount starts at 1, the wheel raises and lowers it, never below 1', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState();
  const wen = Object.values(s.characters).find(c => c.sheet.name.startsWith('Wen'))!;
  const tk = Object.values(s.scenes[s.activeScene].tokens).find(t => t.charId === wen.id)!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const amount = page.locator('[data-mi="hp"]');
  await expect(amount).toHaveValue('1');
  await amount.hover();
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await expect(amount).toHaveValue('3');
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Shift');
  await expect(amount).toHaveValue('8');
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 100);
  await expect(amount).toHaveValue('1');
});
