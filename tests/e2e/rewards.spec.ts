// End to end: the DM prepares a reward in the Rewards tab (New reward popup, items through the Give item
// picker and a spell through the Grant spell picker in pick mode), saves it as a draft, gives it (the draft
// leaves "for" open, so Give asks: Grunda); her player sees the popup (icons, tooltip), picks the shield and
// takes it; the shield is in her bag and the DM list shows the pick.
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

test('a prepared reward: New reward, items and a spell through the pickers, Save draft, Give; the player takes one', async ({ page, browser }) => {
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
  await expect(async () => { // the DM screen may still remount when its first state arrives
    await dm.getByRole('button', { name: 'Rewards', exact: true }).click();
    await expect(dm.getByRole('button', { name: 'New reward' })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dm.getByRole('button', { name: 'New reward' }).click();
  const ed = dm.getByRole('dialog', { name: 'New reward' });  await ed.getByLabel('Title').fill("The Elder's chest");
  await ed.getByLabel('Flavour text (optional)').fill('Dust and old cedar. Something glints inside.');
  await ed.getByLabel('Gold').fill('25');

  // items through the Give item picker in pick mode: it stays open for more
  await ed.getByRole('button', { name: 'Add item' }).click();
  const items = dm.getByRole('dialog', { name: 'Add an item to the reward' });
  for (const item of ['Longsword', 'Shield']) {
    await items.getByLabel('Search items...').fill(item);
    await items.getByRole('option', { name: item, exact: true }).click();
    await items.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(items.getByText(`Added: ${item}`)).toBeVisible();
  }
  await dm.screenshot({ path: 'test-results/reward-pick-item.png' });
  await items.getByRole('button', { name: 'Close' }).click();
  await expect(items).toBeHidden();

  // a spell through the Grant spell picker: it closes on Add
  await ed.getByRole('button', { name: 'Add spell' }).click();
  const spells = dm.getByRole('dialog', { name: 'Add a spell to the reward' });
  await spells.getByLabel('Search spells').fill('misty');
  await spells.getByRole('option', { name: 'Misty Step' }).click();
  await spells.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(spells).toBeHidden();
  await expect(ed.getByRole('listitem')).toHaveCount(3); // Longsword, Shield, Misty Step

  await ed.getByRole('radio', { name: 'Decide when giving' }).click();
  await ed.getByLabel('Pick').selectOption('1');
  await dm.screenshot({ path: 'test-results/reward-editor.png' });
  await ed.getByRole('button', { name: 'Save as draft' }).click();
  await expect(ed).toBeHidden();

  const row = dm.getByRole('group', { name: "The Elder's chest" });
  await expect(row.getByRole('listitem')).toHaveCount(4); // the 3 slots and the gold
  await expect.poll(async () => (await dmState()).rewardDrafts?.length).toBe(1);
  await dm.screenshot({ path: 'test-results/reward-drafts.png' });
  await row.getByRole('button', { name: 'Give', exact: true }).click();
  const who = dm.getByRole('dialog', { name: 'Who is it for?' });
  await who.getByRole('radio', { name: 'Chosen PCs' }).click();
  await who.getByRole('checkbox', { name: /Grunda/ }).check();
  await who.getByRole('button', { name: 'Give', exact: true }).click();
  await expect(who).toBeHidden();
  await expect(row).toBeHidden(); // given: no longer a draft

  const win = page.getByRole('dialog', { name: "The Elder's chest" });
  await expect(win).toBeVisible();
  await expect(win.getByText('Choose 1')).toBeVisible();
  await expect(win.getByRole('button', { name: /Longsword|Shield|Misty Step|25 gp/ })).toHaveCount(4);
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
