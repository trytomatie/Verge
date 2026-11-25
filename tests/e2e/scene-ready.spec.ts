// End to end: a scene change the online player confirms (server/sceneready.ts). The DM picks another scene in
// the top bar; nothing moves yet; the player sees "The DM wants to move to ..." and presses Ready; the scene
// changes for both. Screenshots of both cards go to VERGE_SHOTS (when set).
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
const shots = process.env.VERGE_SHOTS;

/** One DM action over its own socket; with no action, the DM's state. */
async function dm<T>(a: Record<string, unknown> | null): Promise<T> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => a && ws.send(JSON.stringify({ t: 'act', id: 1, a })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (!a && m.t === 'state') (ws.close(), res(m.s));
      if (a && m.t === 'res' && m.id === 1) (ws.close(), res(m));
    });
    ws.on('error', rej);
  });
}
const state = () => dm<GameState>(null);

async function joinAsWen(page: Page) {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Wen Thistlewick/ }).click();
  await expect(page.locator('canvas')).toBeVisible();
}

test('the DM switches scenes; the online player presses Ready; then the scene changes for both', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const from = (await state()).activeScene;
  await joinAsWen(page);
  await expect.poll(async () => Object.values((await state()).players).some(p => p.name === 'Chris' && p.online)).toBe(true);

  const dmPage = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  dmPage.on('pageerror', e => errors.push(e.message));
  try {
    await dmPage.goto(`/dm?key=${cfg.dmKey}`);
    const picker = dmPage.getByRole('combobox', { name: 'Scene', exact: true });
    await expect(picker).toHaveValue(from);
    await picker.selectOption({ label: '2 - Guild Hall' });

    // nothing changes yet: the DM sees who it waits for, the player sees the card
    const dmCard = dmPage.locator('.scene-ready-dm');
    await expect(dmCard).toContainText('Moving to 2 - Guild Hall');
    await expect(dmCard).toContainText('… Chris');
    await expect(dmCard.getByRole('button', { name: 'Go now' })).toBeVisible();
    await expect(dmCard.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect((await state()).activeScene).toBe(from);
    const card = page.locator('.scene-ready');
    await expect(card).toContainText('The DM wants to move to 2 - Guild Hall');
    if (shots) {
      await page.screenshot({ path: path.join(shots, 'ready-player.png') });
      await dmPage.screenshot({ path: path.join(shots, 'ready-dm.png') });
    }

    // Chris is the only one online: his Ready is everyone's, so the scene changes
    const ready = card.getByRole('button', { name: /Ready/ });
    await ready.click();
    await expect.poll(async () => (await state()).activeScene).toBe('guild-hall');
    await expect(card).toHaveCount(0);
    await expect(dmCard).toHaveCount(0);
    await expect(picker).toHaveValue('guild-hall');
    const s = await state();
    expect(Object.values(s.scenes['guild-hall'].tokens).some(t => s.characters[t.charId!]?.sheet.name.startsWith('Wen'))).toBe(true); // the party came along
    expect(s.log.slice(-3).map(e => e.text)).toContain('Everyone is ready: on to 2 - Guild Hall.');
    expect(errors).toEqual([]);
  } finally {
    // put the table back for the specs after this one: undo the switch, drop a change left waiting
    for (let i = 0; i < 4 && (await state()).activeScene !== from; i++) await dm({ type: 'undo' });
    if ((await state()).sceneChange) await dm({ type: 'sceneCancel' });
    await dmPage.close();
    // and let Wen go: later specs join as Chris and claim him from the pick screen
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Switch character' }).click();
    await expect(page.locator('.statusbar')).toHaveCount(0); // back on the pick screen
  }
});
