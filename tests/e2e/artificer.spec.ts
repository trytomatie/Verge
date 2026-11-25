// End to end: a player creates a level-1 artificer (TCE) from its suggested build, the DM grants a level, the
// player picks four infusions on the level-up screen, and the action bar shows Magical Tinkering and Infuse Item.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('a player creates an artificer, picks infusions at level 2 and sees its features on the bar', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  expect((await dm.act({ type: 'settings', patch: { allowCreate: true } })).ok).toBe(true);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Tilda');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: 'Create a new character' }).click();
  const cc = page.locator('.cc');
  const pick = (name: string | RegExp) => cc.getByRole('button', { name, exact: typeof name === 'string' }).first().click();

  await pick('Human');
  await pick('Elvish');
  await pick('Next');
  // class: the artificer; the class list offers it after the twelve PHB classes, its suggested build fills the picks
  await pick(/^Artificer d8/);
  await expect(cc.getByText("Tinker's tools").first()).toBeVisible();
  await pick('Next');
  await pick('Next'); // background (from the suggested build)
  await pick('Next'); // abilities (the standard array)
  await pick('Next'); // spells (from the suggested build)
  await cc.locator('.cc-name').fill('Tilda Test');
  await pick('Next');
  await expect(cc.getByText('Ready.')).toBeVisible();
  await pick('Create');
  await expect(page.locator('.cc')).toHaveCount(0);
  await expect.poll(() => Object.values(dm.state().characters).find(c => c.sheet.name === 'Tilda Test')?.sheet.cls).toBe('Artificer 1');
  const tilda = Object.values(dm.state().characters).find(c => c.sheet.name === 'Tilda Test')!;
  expect(tilda.sheet.slots ?? [2]).toEqual([2]); // spell slots from level 1

  // level 2: four infusions
  expect((await dm.act({ type: 'grantLevel', char: tilda.id, n: 1 })).ok).toBe(true);
  await page.getByRole('button', { name: 'Level up ready' }).click();
  for (const name of ['Enhanced Weapon', 'Enhanced Defense', 'Homunculus Servant', 'Replicate: Bag of holding']) await page.locator('.cc').getByRole('button', { name, exact: true }).first().click();
  await page.locator('.cc').getByRole('button', { name: /Take the average/ }).click();
  await page.locator('.cc').getByRole('button', { name: 'Level up', exact: true }).click();
  await expect.poll(() => dm.state().characters[tilda.id].sheet.level).toBe(2);
  expect(dm.state().characters[tilda.id].sheet.choices?.infusions).toEqual(['enhanced-weapon', 'enhanced-defense', 'homunculus-servant', 'replicate-bag-of-holding']);

  // the bar: the artificer's features (the DM puts the token on the map first)
  const sc = dm.state().activeScene;
  await dm.act({ type: 'placeToken', charId: tilda.id, x: 3, y: 3, scene: sc });
  for (const tabName of ['Actions', 'Custom']) {
    const t = page.getByRole('tab', { name: tabName, exact: true });
    if (await t.isVisible()) await t.click();
    if (await page.locator('[data-slot][aria-label*="Infuse Item"]').count()) break;
  }
  await expect(page.locator('[data-slot][aria-label*="Infuse Item"]').first()).toBeVisible();
  await expect(page.locator('[data-slot][aria-label*="Magical Tinkering"]').first()).toBeVisible();
  dm.close();
  expect(errors).toEqual([]);
});
