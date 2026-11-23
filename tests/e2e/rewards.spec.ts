// End to end: the DM composes a choice reward in the Rewards tab for Grunda; her player sees the popup
// (icons, tooltip), picks the shield and takes it; the shield is in her bag and the DM list shows the pick.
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
const grunda = (s: GameState) => Object.values(s.characters).find(c => c.sheet.name.startsWith('Grunda'))!;

test('a reward popup: the DM grants a choice, the player sees it and takes one', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.getByLabel('Your name').fill('Hilde');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Grunda Halfbread/ }).click();
  await expect(page.locator('canvas')).toBeVisible();

  const dm = await (await browser.newContext()).newPage();
  dm.on('pageerror', e => errors.push(e.message));
  await dm.goto(`/dm?key=${cfg.dmKey}`);
  await dm.getByRole('button', { name: 'Rewards', exact: true }).click();
  await dm.getByLabel('Title').fill("The Elder's chest");
  await dm.getByLabel('Flavour text (optional)').fill('Dust and old cedar. Something glints inside.');
  const name = dm.getByLabel('Item', { exact: true });
  for (const item of ['Longsword', 'Shield']) {
    await name.fill(item);
    await dm.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await dm.getByLabel('Kind of reward').selectOption('gold');
  await dm.getByLabel('Quantity').fill('25');
  await dm.getByRole('button', { name: 'Add', exact: true }).click();
  await dm.getByRole('checkbox', { name: /Grunda/ }).check();
  await dm.getByLabel('Pick').selectOption('1');
  await dm.getByRole('button', { name: 'Grant reward' }).click();

  const win = page.getByRole('dialog', { name: "The Elder's chest" });
  await expect(win).toBeVisible();
  await expect(win.getByText('Choose 1')).toBeVisible();
  await expect(win.getByRole('button', { name: /Longsword|Shield|25 gp/ })).toHaveCount(3);
  await page.waitForTimeout(1400); // the reveal plays out
  await win.getByRole('button', { name: 'Shield' }).hover();
  await expect(page.locator('.pixeltip')).toContainText('Shield');
  await page.screenshot({ path: 'test-results/reward-popup.png' });
  await expect(win.getByRole('button', { name: 'Take' })).toBeDisabled();
  await win.getByRole('button', { name: 'Shield' }).click();
  await win.getByRole('button', { name: 'Take' }).click();
  await expect(win).toBeHidden();
  await expect.poll(async () => grunda(await dmState()).sheet.inventory.some(l => /^Shield/.test(l))).toBe(true);
  await expect(dm.getByText(/Grunda Halfbread chose: Shield/)).toBeVisible();
  expect(errors).toEqual([]);
});
