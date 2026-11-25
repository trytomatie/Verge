// End to end: hit dice on a short rest (server/rules/hitdice.ts, client/src/restcard.tsx). The DM hurts Wen and
// calls a short rest; the online player gets "Short rest: spend hit dice", presses Spend; her HP goes up and the
// card goes away (her only die is spent). A screenshot of the card goes to VERGE_SHOTS (when set).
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

test('a short rest: the player spends a hit die on the card and Wen heals', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const was = (await state()).characters.wen.sheet;
  const hp0 = was.hp.cur, used0 = was.hitDiceUsed ?? 0;
  await joinAsWen(page);
  await expect.poll(async () => Object.values((await state()).players).some(p => p.name === 'Chris' && p.online)).toBe(true);
  try {
    expect((await dm<{ ok: boolean }>({ type: 'setHp', char: 'wen', hp: 1 })).ok).toBe(true);
    expect((await dm<{ ok: boolean }>({ type: 'rest', kind: 'short', chars: ['wen'] })).ok).toBe(true);

    const card = page.locator('.rest-card');
    await expect(card).toContainText('Short rest: spend hit dice');
    await expect(card).toContainText('Wen Thistlewick: 1/9 HP');
    await expect(card).toContainText('Hit dice left: 1/1 (d8)');
    await expect(card).toContainText('1 × d8: +2 to +9 HP');
    await expect(card.getByRole('button', { name: 'One die more' })).toBeDisabled(); // only one die
    if (shots) await card.screenshot({ path: path.join(shots, 'hitdice-card.png') });

    await card.getByRole('button', { name: 'Spend' }).click();
    await expect.poll(async () => (await state()).characters.wen.sheet.hp.cur).toBeGreaterThanOrEqual(3);
    const s = await state();
    expect(s.characters.wen.sheet.hitDiceUsed).toBe(1);
    expect(s.rest).toBeUndefined(); // out of dice: done by itself
    await expect(card).toHaveCount(0);
    expect(s.log.some(e => e.key === 'log.hd.spend1' && e.params?.name === 'Wen Thistlewick')).toBe(true);
    // the sheet shows the dice left next to AC / speed
    await page.locator('.statusbar').click();
    await expect(page.locator('.sh-hd')).toHaveText('Hit dice 0/1 (d8)');
    if (shots) await page.locator('.sheet').first().screenshot({ path: path.join(shots, 'hitdice-sheet.png') });
    expect(errors).toEqual([]);
  } finally {
    // put the table back for the specs after this one: undo the spend, the rest and the HP change
    for (let i = 0; i < 4; i++) {
      const w = (await state()).characters.wen.sheet;
      if (w.hp.cur === hp0 && (w.hitDiceUsed ?? 0) === used0) break;
      await dm({ type: 'undo' });
    }
    if ((await state()).rest) await dm({ type: 'restEnd' });
    // and let Wen go: later specs join as Chris and claim her from the pick screen
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Switch character' }).click();
    await expect(page.locator('.statusbar')).toHaveCount(0);
  }
});
