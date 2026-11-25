// End to end: interface juice (client/src/uifx). Grunda's player watches while the DM hurts and heals her
// (the HP bar's lagging chunk, then a smooth fill), gives her gold and an item (coins and the item icon fly to
// the Inventory button) and grants a level (the light burst and the fanfare); she clicks End turn out of her
// turn (the bar shakes with the denied tick) and rolls a die (the landing clack). Then the same with reduced
// effects: nothing flies or shakes, the sounds still play. window.__vergeSfx records every sound.
import { expect, test, type Page } from '@playwright/test';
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
  const waits = new Map<number, (v: { ok: boolean; error?: string; data?: unknown }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string; data?: unknown }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as { __vergeSfx: string[] }).__vergeSfx.slice());
const clearHeard = (page: Page) => page.evaluate(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx.length = 0));

test('juice: HP chunk, flying coins and items, level burst, denied shake, dice clack; reduced: fades and sounds only', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx = []));
  const dm = await dmSocket();
  await expect.poll(() => !!dm.state()).toBe(true);
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } });
  const g = () => Object.values(dm.state().characters).find(c => c.sheet.name.startsWith('Grunda'))!;
  const id = g().id;
  await dm.act({ type: 'setHp', char: id, hp: g().sheet.hp.max });

  await page.goto('/');
  await page.getByLabel('Your name').fill('Hilde');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Grunda Halfbread/ }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-juice', 'full');
  await page.locator('canvas').first().click({ position: { x: 5, y: 5 } }); // a click lets the page make sound
  const bar = page.locator('.actionbar');
  const hpbar = bar.locator('.hpbar');

  // a hit: the lost chunk stays lit behind the fill, then shrinks to it; a heal fills with no chunk
  const max = g().sheet.hp.max;
  await dm.act({ type: 'setHp', char: id, hp: Math.ceil(max / 2) });
  await expect(hpbar).toHaveClass(/hp-hit/);
  const widths = () => hpbar.evaluate(el => [(el.querySelector('.hp-lag') as HTMLElement).offsetWidth, (el.querySelector('i') as HTMLElement).offsetWidth]);
  const [lag, fill] = await widths();
  expect(lag).toBeGreaterThan(fill);
  await page.screenshot({ path: 'test-results/juice-hp-chunk.png', clip: { x: 0, y: 600, width: 1440, height: 300 } });
  await expect.poll(async () => { const [l, f] = await widths(); return l - f; }, { timeout: 2000 }).toBeLessThanOrEqual(1);
  await dm.act({ type: 'setHp', char: id, hp: max });
  await expect(hpbar).toHaveClass(/hp-heal/);
  await expect(hpbar).toHaveClass(/hp-idle/);

  // gold and an item: coins and the item's icon fly to the Inventory button, which swells
  await clearHeard(page);
  expect((await dm.act({ type: 'giveGold', to: id, amount: 40 })).ok).toBe(true);
  await expect(page.locator('.fx-coin').first()).toBeAttached();
  await expect(page.locator('.fx-label', { hasText: '+40 gp' })).toBeAttached();
  await page.waitForTimeout(150);
  await page.screenshot({ path: 'test-results/juice-coins.png' });
  await expect.poll(() => heard(page)).toContain('coin');
  expect((await dm.act({ type: 'giveItem', to: id, item: 'Rope', qty: 1 })).ok).toBe(true);
  await expect(page.locator('.fx-item').first()).toBeAttached();
  await page.waitForTimeout(120);
  await page.screenshot({ path: 'test-results/juice-item.png' });
  await expect.poll(() => heard(page)).toContain('juice.pickup');
  await expect(page.locator('.fx-fly')).toHaveCount(0, { timeout: 3000 });

  // a level: the light burst and the fanfare
  expect((await dm.act({ type: 'grantLevel', char: id })).ok).toBe(true);
  await expect(page.getByTestId('fx-level')).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'test-results/juice-level.png' });
  await expect.poll(() => heard(page)).toContain('juice.fanfare');
  await expect(page.getByTestId('fx-level')).toBeHidden({ timeout: 3000 });

  // the denied signal (the second test sends a real refusal): the bar shakes with the tick
  await clearHeard(page);
  await page.evaluate(() => dispatchEvent(new Event('verge-denied')));
  await expect(bar).toHaveClass(/fx-deny(?!-)/);
  await expect.poll(() => heard(page)).toContain('juice.denied');
  await expect(bar).not.toHaveClass(/fx-deny/, { timeout: 1000 });

  // her own roll: the dice clatter, then the clack as they land
  await clearHeard(page);
  await page.getByRole('button', { name: 'Dice', exact: true }).click();
  await page.locator('.dicetray .dicerow button').nth(5).click(); // d20
  await page.locator('.dicetray').getByRole('button', { name: /Roll/ }).click();
  await expect.poll(() => heard(page), { timeout: 5000 }).toEqual(expect.arrayContaining(['dice.roll', 'juice.clack']));

  // reduced effects: nothing flies or shakes, a fade and the sounds
  await page.evaluate(() => localStorage.setItem('verge.juice', 'reduced'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-juice', 'reduced');
  await page.locator('canvas').first().click({ position: { x: 5, y: 5 } });
  await page.evaluate(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx = []));
  expect((await dm.act({ type: 'giveGold', to: id, amount: 5 })).ok).toBe(true);
  await expect(page.locator('.fx-label', { hasText: '+5 gp' })).toBeAttached();
  await expect(page.locator('.fx-coin')).toHaveCount(0);
  await page.evaluate(() => dispatchEvent(new Event('verge-denied')));
  await expect(page.locator('.actionbar')).toHaveClass(/fx-deny-soft/);
  await expect.poll(() => heard(page)).toEqual(expect.arrayContaining(['coin', 'juice.denied']));

  // clean up: the level waits, the gold and rope go back
  await page.evaluate(() => localStorage.removeItem('verge.juice'));
  await dm.act({ type: 'takeGold', from: id, amount: 45 });
  expect(errors).toEqual([]);
  dm.close();
});

test('juice: a refused action (End turn with no fight, refused by the server) and a greyed slot shake the bar', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx = []));
  await page.goto('/');
  await page.getByLabel('Your name').fill('Hilde');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Grunda Halfbread/ }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await page.locator('canvas').first().click({ position: { x: 5, y: 5 } });
  // no fight: the server refuses nextTurn; a greyed slot click is refused locally the same way
  const disabled = page.locator('.actionbar button.islot.off').first();
  if (await disabled.count()) {
    await disabled.click();
    await expect(page.locator('.actionbar')).toHaveClass(/fx-deny/);
  }
  await page.evaluate(url => import(url).then(m => m.send({ type: 'nextTurn' })), '/src/ui.tsx'); // the bar's own send()
  await expect(page.locator('.actionbar')).toHaveClass(/fx-deny/);
  await expect.poll(() => heard(page)).toContain('juice.denied');
  expect(errors).toEqual([]);
});
