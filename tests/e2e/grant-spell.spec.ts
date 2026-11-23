// End to end: the DM grants a spell from the token's right-click menu (the picker: search, square slots,
// tooltip, slots or innate), sees it on the character card and takes it away there.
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
const wenOf = (s: GameState) => Object.values(s.characters).find(c => c.sheet.name.startsWith('Wen'))!;

test('DM: Grant spell… from the token menu, shown on the card, removed there', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState();
  const wen = wenOf(s);
  const tk = Object.values(s.scenes[s.activeScene].tokens).find(t => t.charId === wen.id)!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Grant spell…' }).click();

  const dlg = page.getByRole('dialog', { name: /Grant a spell to Wen/ });
  await expect(dlg).toBeVisible();
  const slots = dlg.getByRole('listbox').getByRole('option');
  expect(await slots.count()).toBeGreaterThan(300); // every spell 0-6
  await dlg.getByLabel('Any level').selectOption('2');
  await dlg.getByLabel('Any class').selectOption('wizard');
  await dlg.getByLabel('Search spells').fill('misty');
  await expect(slots).toHaveCount(1);
  await slots.first().hover();
  await expect(page.getByRole('tooltip')).toContainText('Misty Step');
  await slots.first().click();
  await dlg.getByRole('radio', { name: 'Innate' }).click();
  await dlg.getByRole('radio', { name: '2 per long rest' }).click();
  await page.screenshot({ path: 'test-results/grant-spell-picker.png' });
  await dlg.getByRole('button', { name: 'Grant' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => wenOf(await dmState()).sheet.granted).toEqual([{ key: 'misty step', per: 2 }]);

  // the card lists it with how it is cast; the ✕ takes it away
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Open card' }).click();
  const row = page.locator('.sh-granted .sh-row', { hasText: 'Misty Step' });
  await expect(row).toContainText('2 per long rest');
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/grant-spell-card.png' });
  await row.getByRole('button', { name: 'Take Misty Step away' }).click();
  await expect.poll(async () => wenOf(await dmState()).sheet.granted).toBeUndefined();
  await expect(page.locator('.sh-granted')).toHaveCount(0);

  // the card's own button opens the picker too
  await page.getByRole('button', { name: 'Grant spell…' }).click();
  await expect(page.getByRole('dialog', { name: /Grant a spell to Wen/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});
