// End to end: the calendar clock. On by default once a time is set (standing in for the plaque); the DM drags it
// to the top-right corner and the player sees it there; Later moves the time on with the card swap; a calendar
// gives it a weekday and month; the DM sizes and hides it. Leaves the table as it found it (no time, no
// calendar, the clock in its default spot).
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable } from './join.ts';

const base = `http://localhost:${cfg.port}`;
const SHOTS = process.env.VERGE_CLOCK_SHOTS; // a folder for the screenshots, when set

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

const reset = async (dm: Awaited<ReturnType<typeof dmSocket>>) => {
  await dm.act({ type: 'setTime', clear: true });
  await dm.act({ type: 'setCalendar', clear: true });
  await dm.act({ type: 'placeClock', x: 0, y: 0, size: 'm', hidden: false });
};

test('calendar clock: on by default, the DM drags it and the player sees it there, Later swaps the card', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);
  await reset(dm);

  try {
    // the player
    const ctx = await browser.newContext();
    const pl = await ctx.newPage();
    pl.on('pageerror', e => errors.push(e.message));
    await joinTable(pl, 'Tilda', base + '/');
    const claim = pl.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
    await expect(claim.or(pl.locator('[data-slot="0"]'))).toBeVisible();
    if (await claim.isVisible()) await claim.click();
    await expect(pl.locator('[data-slot="0"]')).toBeVisible();
    await expect(pl.locator('.calclock')).toHaveCount(0); // no time set: nothing to show

    // the DM sets evening, day 2: the clock shows on both screens in the top-left corner, no plaque
    await page.goto(`/dm?key=${cfg.dmKey}`);
    await page.getByLabel('Time', { exact: true }).selectOption('evening');
    const next = page.getByRole('button', { name: 'Next day' });
    await next.click();
    await next.click();
    const pc = pl.locator('.calclock');
    await expect(pc.getByTestId('clock-date')).toHaveText('2');
    await expect(pc.getByTestId('clock-tod')).toHaveText('Evening');
    await expect(pl.locator('.timeplaque')).toHaveCount(0);
    await expect(pl.locator('.timeannounce')).toHaveCount(0, { timeout: 5000 });
    let b = (await pc.boundingBox())!;
    expect(b.x).toBeLessThan(20);
    expect(b.y).toBeLessThan(60); // under the top row (the AI badge goes there)
    const vw = pl.viewportSize()!.width;

    // the DM drags it to the top-right corner of the map: it snaps there, and the player's moves to their corner
    const dc = page.locator('.calclock');
    await expect(dc.getByTestId('clock-date')).toHaveText('2');
    const frame = (await dc.locator('xpath=..').boundingBox())!;
    const db = (await dc.boundingBox())!;
    await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2);
    await page.mouse.down();
    await page.mouse.move(db.x + db.width / 2 + 60, db.y + db.height / 2 + 20, { steps: 4 });
    await page.mouse.move(frame.x + frame.width - db.width / 2 - 20, db.y + db.height / 2 + 10, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => { const p = (await pc.boundingBox())!; return Math.round(p.x + p.width); }).toBeGreaterThan(vw - 125);
    b = (await pc.boundingBox())!;
    expect(b.y).toBeLessThan(60);
    // clear of the player's top-right buttons (Journal, Menu, Dice...)
    for (const name of ['Journal', 'Menu', 'Dice']) {
      const k = (await pl.getByRole('button', { name, exact: true }).first().boundingBox())!;
      const overlaps = k.x < b.x + b.width && b.x < k.x + k.width && k.y < b.y + b.height && b.y < k.y + k.height;
      expect(overlaps, name).toBe(false);
    }
    const db2 = (await dc.boundingBox())!;
    expect(db2.x + db2.width).toBeGreaterThan(frame.x + frame.width - 30);
    // a player can't move it (the server refuses; the page has no handles)
    await expect(pc.locator('.clock-tools')).toHaveCount(0);

    // Later: evening -> night, with the card swap on the player's screen
    await page.getByRole('button', { name: 'Later' }).click();
    await expect(pc.locator('.clock-out')).toHaveCount(1);
    if (SHOTS) await pl.waitForTimeout(380), await pl.screenshot({ path: `${SHOTS}/clock-swap.png`, clip: { x: b.x - 180, y: 0, width: b.width + 190, height: b.height + 40 } });
    await expect(pc.getByTestId('clock-tod')).toHaveText('Night');
    await expect(pc.locator('.clock-out')).toHaveCount(0, { timeout: 3000 });
    await page.getByRole('button', { name: 'Later' }).click(); // midnight
    await page.getByRole('button', { name: 'Later' }).click(); // dawn of the next day
    await expect(pc.getByTestId('clock-tod')).toHaveText('Dawn');
    await expect(pc.getByTestId('clock-date')).toHaveText('3');
    await expect(pc.locator('.clock-out')).toHaveCount(0, { timeout: 3000 }); // the last swap has played out

    // a calendar: weekdays, a month, the year; then "Today is" the 5th
    await page.getByLabel('Time', { exact: true }).selectOption('__cal');
    const ed = page.getByRole('dialog', { name: 'Calendar' });
    await ed.getByLabel('Weekdays').fill('Moonday\nToilday\nWealday');
    await ed.getByLabel('Months').fill('Frostfall 30\nThawmoon 30');
    await ed.getByLabel('Year of day 1').fill('1492');
    await ed.getByLabel('Era', { exact: true }).fill('DR');
    await ed.getByRole('button', { name: 'Save the calendar' }).click();
    await expect(ed).toHaveCount(0);
    await expect(pc.getByTestId('clock-weekday')).toHaveText('Wealday');
    // the month label sits wholly inside the panel, under its top border (it used to be cut off)
    const lab = (await pc.locator('.clock-top').boundingBox())!, pan = (await pc.locator('.clock-main').boundingBox())!;
    expect(lab.y).toBeGreaterThanOrEqual(pan.y + 7);
    expect(lab.y + lab.height).toBeLessThanOrEqual(pan.y + pan.height);
    await expect(pc.locator('.clock-top')).toHaveText('Frostfall');
    await page.getByLabel('Time', { exact: true }).selectOption('__cal');
    await ed.getByLabel('Date', { exact: true }).fill('5');
    await ed.getByRole('button', { name: 'Set the date' }).click();
    await expect(pc.getByTestId('clock-date')).toHaveText('5');
    await expect(pc.getByTestId('clock-weekday')).toHaveText('Toilday');
    await ed.getByRole('button', { name: 'Close' }).click();
    if (SHOTS) {
      await pl.waitForTimeout(1200);
      await pl.screenshot({ path: `${SHOTS}/clock-player.png` });
      await page.screenshot({ path: `${SHOTS}/clock-dm.png` });
    }

    // the stream page shows it at the same spot (scaled up)
    const sctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const sp = await sctx.newPage();
    await sp.goto(`${base}/stream?key=${cfg.streamKey}`);
    const sc = sp.locator('.calclock');
    await expect(sc.getByTestId('clock-date')).toHaveText('5');
    await expect.poll(async () => { const p = (await sc.boundingBox())!; return Math.round(p.x + p.width); }).toBeGreaterThan(1920 - 24);
    if (SHOTS) await sp.screenshot({ path: `${SHOTS}/clock-stream.png` });
    await sctx.close();

    // size: large; then hide it (the plaque comes back), and show it again from the time list
    await dc.hover();
    await page.getByRole('button', { name: 'Large' }).click();
    await expect(pc).toHaveClass(/size-l/);
    await dc.hover();
    await page.getByRole('button', { name: 'Hide the clock' }).click();
    await expect(pc).toHaveCount(0);
    await expect(pl.locator('.hud-top .timeplaque')).toHaveText('Day 5 · Dawn');
    await page.getByLabel('Time', { exact: true }).selectOption('__clock');
    await expect(pc).toHaveClass(/size-l/);
    await expect(pl.locator('.timeplaque')).toHaveCount(0);

    expect(errors).toEqual([]);
    await ctx.close();
  } finally {
    await reset(dm);
    dm.close();
  }
});
