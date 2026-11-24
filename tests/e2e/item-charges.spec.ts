// End to end: a player uses a charged magic item (Staff of Flowers) from the bag's right-click menu ("Use") and
// from the action bar; each use spends a charge (the bar entry shows what is left) and the log says what happened.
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
const used = async () => mopOf(await dmState()).resources?.['chg:staff-of-flowers'] || 0;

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

test('a player uses the Staff of Flowers from the bag and from the bar: a charge each, and the log says so', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const mop = mopOf(await dmState());
  if ((await dmState()).combat) await dmAct({ type: 'endCombat' });
  const g = await dmAct({ type: 'grantItem', char: mop.id, item: 'Staff of flowers', equip: true, charges: 10 });
  expect(g.ok, g.error).toBe(true);
  await joinAsMop(page);

  // the bag: right-click the staff, Use
  await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  await page.getByRole('listitem', { name: 'Staff of flowers' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Use/ }).click();
  await expect.poll(used).toBe(1);
  await page.keyboard.press('Escape');
  // the log panel (opens on hover at the right edge) has the line
  await page.mouse.move(1430, 330);
  await expect(page.locator('.logtab-panel')).toContainText('Mop Grubb makes a flower sprout from Staff of flowers');
  await page.mouse.move(400, 400);

  // the bar: Actions tab, the staff's entry shows 9 charges left; using it leaves 8
  await page.getByRole('tab', { name: 'Actions', exact: true }).click();
  const entry = page.locator('[data-slot][aria-label*="Use Staff of flowers"]');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('9');
  await page.screenshot({ path: 'test-results/item-charges-bar.png' });
  await entry.click();
  await expect.poll(used).toBe(2);
  await expect(entry).toContainText('8');

  expect((await dmAct({ type: 'ungrantItem', char: mop.id, item: 'Staff of flowers' })).ok).toBe(true);
  expect(errors).toEqual([]);
});
