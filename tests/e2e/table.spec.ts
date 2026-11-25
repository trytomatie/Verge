// End to end: a player joins and claims Wen, walks with WASD; the DM sees it, opens cards, starts a fight.
import { expect, test, type Page } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

/** The DM's view of the state, straight from the server (like the bot does). */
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

/** One DM action, answered (ok or refused). */
async function dmAct(a: Record<string, unknown>): Promise<{ ok: boolean }> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'act', id: 1, a })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'res' && m.id === 1) (ws.close(), res(m));
    });
    ws.on('error', rej);
  });
}

const wen = (s: GameState) => Object.values(s.scenes[s.activeScene].tokens).find(t => s.characters[t.charId!]?.sheet.name.startsWith('Wen'))!;

async function joinAsWen(page: Page) {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Wen Thistlewick/ }).click();
  await expect(page.locator('canvas')).toBeVisible();
}

test('a player joins, claims Wen and walks freely with WASD', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await joinAsWen(page);
  const before = wen(await dmState());
  await page.locator('canvas').click({ position: { x: 5, y: 5 } }); // focus the page, not an input
  await page.keyboard.down('d'); // WASD walks freely while held
  await page.waitForTimeout(700);
  await page.keyboard.up('d');
  await expect.poll(async () => wen(await dmState()).x).toBeGreaterThan(before.x + 1.5);
  expect(wen(await dmState()).x % 1).not.toBe(0); // off the grid
  expect(wen(await dmState()).y).toBe(before.y);
  await page.keyboard.press('c'); // the sheet drawer
  await expect(page.getByText('Sleight Of Hand').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('WASD into a wall: the token stops at it, on screen too, with no refusal', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/'); // a new browser context: join again (Chris already plays Wen)
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s0 = await dmState(), t0 = wen(s0), sc = s0.scenes[s0.activeScene];
  const x0 = Math.round(t0.x), y0 = Math.round(t0.y);
  expect((await dmAct({ type: 'move', token: t0.id, x: x0, y: y0 })).ok).toBe(true);
  const wallX = Math.min(x0 + 2, sc.grid.cols - 1);
  expect((await dmAct({ type: 'walls', set: Array.from({ length: sc.grid.rows }, (_, j) => `${wallX},${j}`) })).ok).toBe(true);
  try {
    await page.locator('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.down('d');
    await page.waitForTimeout(1500); // long enough to have walked well past the wall
    const drawn = await page.evaluate(id => (window as any).__vergeMap.token(id).dx, t0.id);
    await page.keyboard.up('d');
    expect(drawn).toBeLessThan(wallX - 0.5); // the picture stopped at the wall (positions count by the square they're on)
    await page.waitForTimeout(500);
    const t1 = wen(await dmState());
    expect(t1.x).toBeGreaterThan(x0 + 0.3); // it did walk up to the wall
    expect(Math.abs(t1.x - drawn)).toBeLessThan(0.05); // the server took the same position: nothing refused, no snap back
    const after = await page.evaluate(id => (window as any).__vergeMap.token(id).dx, t0.id);
    expect(Math.abs(after - t1.x)).toBeLessThan(0.05);
    expect(errors).toEqual([]);
  } finally {
    await page.keyboard.up('d');
    await dmAct({ type: 'walls', set: [] });
  }
});

test('a player clicks a square and their token walks there', async ({ page }) => {
  await page.goto('/'); // a new browser context: join again (Chris already plays Wen)
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const before = wen(await dmState());
  const to = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(before.x) + 2, Math.round(before.y) - 2]); // up and right (Wen may stand between squares after WASD): the action bar covers the bottom of the screen
  await page.mouse.click(to.x, to.y);
  await expect.poll(async () => { const w = wen(await dmState()); return [w.x, w.y]; }).toEqual([Math.round(before.x) + 2, Math.round(before.y) - 2]);
});

test('the DM sees the table, opens an NPC card and starts a fight', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await expect(page.getByText('DM queue')).toBeVisible();
  await page.getByRole('button', { name: 'npcs' }).click();
  await page.getByRole('button', { name: /Snikkle/ }).first().click();
  await expect(page.getByRole('button', { name: 'Place on map' })).toBeVisible();
  await page.getByRole('button', { name: 'Start fight' }).first().click(); // the initiative panel's (the quick bar has one too)
  await expect.poll(async () => (await dmState()).combat?.order.length || 0).toBeGreaterThan(5);
  await expect(page.getByRole('button', { name: /Next turn/ }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the language picker switches the DM screen to German at once; ?lang=de works too', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'settings' }).click();
  await page.getByLabel('Language').selectOption('de');
  await expect(page.getByRole('button', { name: /Nächster Zug/ }).first()).toBeVisible(); // the fight from the test before (first: the initiative panel's, the quick bar has one too)
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeVisible();
  await page.reload(); // the choice is remembered
  await expect(page.getByRole('button', { name: 'Kampf beenden' }).first()).toBeVisible();
  // the login page in a fresh browser (no DM cookie), English browser, ?lang=de wins
  const fresh = await page.context().browser()!.newPage({ locale: 'en-US' });
  await fresh.goto('/?lang=de');
  await expect(fresh.getByLabel('Dein Name')).toBeVisible();
  await fresh.close();
});

test('Enter opens the chat, Enter sends and hands the keys back; a gambit out of combat is free', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.locator('canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Enter');
  await expect(page.locator('#say-box')).toBeFocused();
  await page.keyboard.type('Flour everywhere!');
  await page.keyboard.press('Enter');
  await expect(page.locator('#say-box')).not.toBeFocused();
  await expect.poll(async () => (await dmState()).log.some(e => e.text === 'Flour everywhere!')).toBe(true);
  // out of a fight it is just "Gambit" (an earlier test started one: in it, off-turn, it would be greyed)
  await dmAct({ type: 'endCombat' });
  await expect(page.getByRole('button', { name: 'Gambit', exact: true })).toBeEnabled();
});

test('the log shows the newest line, also when its tab opens later', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.locator('canvas').click({ position: { x: 5, y: 5 } });
  const say = page.locator('#say-box');
  for (let i = 0; i < 25; i++) {
    // wait for the focus hand-over each way: typed too early, "2" or "4" would pick a hotbar slot instead
    await page.keyboard.press('Enter');
    await expect(say).toBeFocused();
    await page.keyboard.type(`line ${i}`);
    await page.keyboard.press('Enter');
    await expect(say).not.toBeFocused();
  }
  await expect.poll(async () => (await dmState()).log.some(e => e.text === 'line 24')).toBe(true);
  await page.mouse.move(1430, 330); // hover the log tab open
  const log = page.locator('.logtab-panel .scroll');
  await expect(log.getByText('"line 24"')).toBeVisible();
  await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 4)).toBe(true);
  await expect(log.getByText('"line 24"')).toBeInViewport();
  // the DM's log opens at the newest line too
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await expect(page.locator('.log-line', { hasText: '"line 24"' })).toBeInViewport();
});

test('a player changes their own look from the token menu; the DM sees the new sprite', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // earlier tests already claimed Wen for this player, so the claim screen may be skipped
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /^Wen Thistlewick/ }).first();
  await expect(page.locator('canvas').or(claim).first()).toBeVisible(); // claimed already: the map and the status plaque both match
  if (!(await page.locator('canvas').isVisible())) await claim.click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  let s0 = await dmState();
  // earlier tests leave Wen anywhere, even under the hotbar: put her on a free square near the top of the map first
  const free = (s: any, x: number, y: number) => !Object.values(s.scenes[s.activeScene].tokens).some((o: any) => o.id !== wen(s).id && x >= o.x - 1 && x <= o.x + o.size && y >= o.y - 1 && y <= o.y + o.size);
  const spot = [3, 4, 5, 6, 7, 8].flatMap(x => [2, 3].map(y => [x, y])).find(([x, y]) => free(s0, x, y))!;
  expect((await dmAct({ type: 'move', token: wen(s0).id, x: spot[0], y: spot[1] })).ok).toBe(true);
  await page.waitForTimeout(2500); // the token walks there first
  s0 = await dmState();
  const tk = wen(s0);
  const before = s0.characters[tk.charId!].sheet.sprite;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [tk.x + tk.size / 2 - 0.5, tk.y + tk.size / 2 - 0.5]); // the token's centre
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByText('Change look...').click();
  const dlg = page.getByRole('dialog', { name: /Look: Wen/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('radio', { name: 'Ready-made' }).click();
  await dlg.getByTitle('Wizard', { exact: true }).click();
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => { const s = await dmState(); return s.characters[wen(s).charId!].sheet.sprite; }).toBe('wizard');
  expect((await dmAct({ type: 'setSheet', char: tk.charId, patch: { sprite: before ?? null } })).ok).toBe(true);
  expect(errors).toEqual([]);
});
