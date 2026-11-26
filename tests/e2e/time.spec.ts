// End to end: the DM sets the time of day from the top bar (Evening, then day 3, then own words); the player sees
// the plaque at the top centre and the big announcement of each change. The calendar clock (on by default) is
// hidden here: while it shows, it stands in for the plaque (clock.spec.ts).
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable, timeMenu } from './join.ts';

const base = `http://localhost:${cfg.port}`;
const SHOTS = process.env.VERGE_TIME_SHOTS; // a folder for the screenshots, when set

async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean; error?: string }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    close: () => ws.close(),
  };
}

test('time of day: the DM sets it in the top bar, the player sees the plaque and the announcement', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);
  expect((await dm.act({ type: 'setTime', clear: true })).ok).toBe(true);
  expect((await dm.act({ type: 'placeClock', hidden: true })).ok).toBe(true);

  // the player
  const ctx = await browser.newContext();
  const pl = await ctx.newPage();
  pl.on('pageerror', e => errors.push(e.message));
  await joinTable(pl, 'Tilda', base + '/');
  const claim = pl.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(pl.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(pl.locator('[data-slot="0"]')).toBeVisible();
  await expect(pl.locator('.timeplaque')).toHaveCount(0); // no time set: no plaque

  // the DM: Evening, then day 3
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const pick = page.getByLabel('Time', { exact: true });
  await pick.selectOption('evening');
  await expect(pl.locator('.hud-top .timeplaque')).toHaveText('Evening');
  const next = page.getByRole('button', { name: 'Next day' });
  for (let i = 0; i < 3; i++) await next.click();
  await expect(page.getByRole('group', { name: 'Day' })).toContainText('Day 3');
  await expect(pl.locator('.hud-top .timeplaque')).toHaveText('Day 3 · Evening');
  await expect(pl.locator('.timeannounce')).toHaveText('Day 3 · Evening');
  await expect(page.locator('.timeplaque.dmtime')).toHaveText('Day 3 · Evening');
  if (SHOTS) await pl.waitForTimeout(500), await pl.screenshot({ path: `${SHOTS}/time-player.png` }); // the announcement has faded in
  await expect(pl.locator('.timeannounce')).toHaveCount(0, { timeout: 5000 }); // fades out after ~2.5 s
  await expect(page.locator('.log, [class*="log"]').getByText('Day 3, evening.').first()).toBeVisible();

  // own words replace the preset
  await pick.selectOption('__custom');
  await page.getByLabel('Custom…').fill('Late at night');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(pl.locator('.hud-top .timeplaque')).toHaveText('Day 3 · Late at night');
  await expect(pl.locator('.timeannounce')).toHaveText('Day 3 · Late at night');
  await expect(page.locator('.timeplaque.dmtime')).toHaveText('Day 3 · Late at night');
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/time-dm.png` });

  // a page opened later shows the plaque but doesn't announce an old change
  await pl.reload();
  await expect(pl.locator('.hud-top .timeplaque')).toHaveText('Day 3 · Late at night');
  await expect(pl.locator('.timeannounce')).toHaveCount(0);

  // the stream page shows it too, above where the turn order goes
  const sctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const sp = await sctx.newPage();
  await sp.goto(`${base}/stream?key=${cfg.streamKey}`);
  await expect(sp.locator('.stream-top .timeplaque.streamtime')).toHaveText('Day 3 · Late at night');
  await pick.selectOption('dawn');
  await expect(sp.locator('.timeannounce')).toHaveText('Day 3 · Dawn');
  if (SHOTS) await sp.waitForTimeout(500), await sp.screenshot({ path: `${SHOTS}/time-stream.png` });
  await sctx.close();

  // clear: no plaque anywhere
  await timeMenu(page, 'Clear the time');
  await expect(pl.locator('.timeplaque')).toHaveCount(0);
  await expect(page.locator('.timeplaque')).toHaveCount(0);
  expect(errors).toEqual([]);
  await dm.act({ type: 'placeClock', x: 0, y: 0, size: 'm', hidden: false }); // the clock back as it comes
  dm.close();
  await ctx.close();
});
