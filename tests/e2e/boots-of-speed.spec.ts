// End to end: a player clicks the heels of the Boots of Speed from the action bar (a bonus action): speed doubles, the
// entry turns into "stop"; a second click ends it, and the boots are spent until a long rest.
import { expect, test, type Page } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
async function dmSocket<T>(onOpen: (ws: WebSocket) => void, done: (m: any) => T | undefined): Promise<T> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => onOpen(ws));
    ws.on('message', raw => {
      const v = done(JSON.parse(String(raw)));
      if (v !== undefined) (ws.close(), res(v));
    });
    ws.on('error', rej);
  });
}
const dmState = () => dmSocket<GameState>(() => {}, m => (m.t === 'state' ? m.s : undefined));
const dmAct = (a: Record<string, unknown>) => dmSocket<{ ok: boolean; error?: string }>(ws => ws.send(JSON.stringify({ t: 'act', id: 1, a })), m => (m.t === 'res' && m.id === 1 ? m : undefined));
const mopOf = (s: GameState) => Object.values(s.characters).find(c => c.sheet.name.startsWith('Mop'))!;
const speedy = async () => mopOf(await dmState()).conditions.includes('speedy');

async function joinAsMop(page: Page) {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Barry');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
}

test('a player clicks the Boots of Speed on and off from the bar; then they wait for a long rest', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  if ((await dmState()).combat) await dmAct({ type: 'endCombat' });
  const mop = mopOf(await dmState());
  const g = await dmAct({ type: 'grantItem', char: mop.id, item: 'Boots of speed', equip: true, attune: true });
  expect(g.ok, g.error).toBe(true);
  await joinAsMop(page);

  await page.getByRole('tab', { name: 'Bonus actions', exact: true }).click();
  const on = page.locator('[data-slot][aria-label*="Use Boots of speed"]');
  await expect(on).toHaveCount(1);
  await on.click();
  await expect.poll(speedy).toBe(true);
  const stop = page.locator('[data-slot][aria-label*="Boots of speed: stop"]');
  await expect(stop).toHaveCount(1);
  await page.screenshot({ path: 'test-results/boots-of-speed-bar.png' });
  await stop.click();
  await expect.poll(speedy).toBe(false);
  // spent until a long rest: the entry is back to "Use", greyed out
  await expect(on).toHaveCount(1);
  await expect(on).toHaveClass(/\boff\b/);

  expect((await dmAct({ type: 'rest', kind: 'long' })).ok).toBe(true);
  expect((await dmAct({ type: 'ungrantItem', char: mop.id, item: 'Boots of speed' })).ok).toBe(true);
  expect(errors).toEqual([]);
});
