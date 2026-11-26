// End to end: what the table tells a player in play. Their own attack's dice popup says hit / miss / crit (and
// the damage); while the DM's curtain is down the action bar and the gambit are locked and the server refuses
// with a clear message; the DM's Next turn on the player's untouched turn warns once, and the player hears that
// the DM ended it.
import { expect, test, type Page } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable } from './join.ts';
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
type Dm = Awaited<ReturnType<typeof dmSocket>>;
const turnOf = (s: GameState) => {
  const cb = s.combat;
  return cb && s.scenes[s.activeScene]?.tokens[cb.order[cb.turn]?.tokenId]?.charId;
};
const tokOf = (dm: Dm, char: string) => Object.values(dm.state().scenes[dm.state().activeScene].tokens).find(t => t.charId === char)!;
/** What the player's own browser sends (the bar's send(): a refusal shows as a toast). */
const playerSend = (page: Page, a: Record<string, unknown>) => page.evaluate(([url, act]) => import(url).then(m => m.send(act)), ['/src/ui.tsx', a] as const);

/** Barry joins and plays Mop Grubb; a fresh kobold stands next to Mop; a fight of the two, Mop's turn. */
async function setup(page: Page, dm: Dm) {
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', playersRollInit: false, prep: false, creativeCharges: 2 } })).ok).toBe(true);
  await joinTable(page, 'Barry');
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
  const mop = tokOf(dm, 'mop');
  const lib = Object.keys(dm.state().library).find(k => /kobold/i.test(dm.state().library[k].sheet.name))!;
  const kob = (await dm.act({ type: 'placeToken', libraryId: lib, x: mop.x + 1, y: mop.y })).data as { token: string; char: string };
  await dm.act({ type: 'setHp', char: kob.char, temp: 100 }); // lives through the swing
  expect((await dm.act({ type: 'startCombat', tokens: [mop.id, kob.token] })).ok).toBe(true);
  // two fighters: one Next turn at most (a poll that presses it could press twice before the state comes back)
  await expect.poll(() => !!turnOf(dm.state())).toBe(true);
  if (turnOf(dm.state()) !== 'mop') expect((await dm.act({ type: 'nextTurn' })).ok).toBe(true);
  await expect.poll(() => turnOf(dm.state())).toBe('mop');
  return kob;
}

async function cleanup(page: Page, dm: Dm, kob: { token: string }) {
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'removeToken', token: kob.token });
  await dm.act({ type: 'settings', patch: { prep: false } });
  for (const q of dm.state().queue.filter(x => x.kind === 'creative')) await dm.act({ type: 'queueDone', id: q.id });
  await page.getByRole('button', { name: 'Menu', exact: true }).click(); // let Mop go: later tests pick him again
  await page.getByRole('button', { name: 'Switch character' }).click();
  dm.close();
}

test('attack popup: the player sees hit or miss (and the damage) under their own attack roll', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  const kob = await setup(page, dm);
  const r = await playerSend(page, { type: 'use', char: 'mop', action: 'w:0', targets: [kob.token] });
  expect(r.ok).toBe(true);
  const result = page.locator('.dice-big .dice-result').first();
  await expect(result).toContainText(/-> Kobold.*: \d+/);
  await expect(result.locator('.dice-res')).toHaveText(/^(Hit · \d+ damage|Critical hit · \d+ damage|Miss)$/);
  await page.screenshot({ path: 'test-results/play-feedback-attack.png' });
  expect(errors).toEqual([]);
  await cleanup(page, dm, kob);
});

test('curtain: down, the player\'s bar and gambit are locked and the server refuses; up, they work again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  const kob = await setup(page, dm);
  const bar = page.locator('.actionbar');
  await expect(bar.getByRole('button', { name: /^Gambit/ })).toBeEnabled();

  expect((await dm.act({ type: 'settings', patch: { prep: true } })).ok).toBe(true);
  await expect(page.locator('.curtain')).toBeVisible();
  await expect(bar).toHaveClass(/locked/);
  await expect(bar.getByText('Curtain down: wait for the DM')).toBeVisible();
  await expect(bar.getByRole('button', { name: /^Gambit/ })).toBeDisabled();
  await expect(bar.getByRole('button', { name: 'End turn' })).toBeDisabled();
  await page.locator('[data-slot="0"]').click();
  await expect(page.locator('.islot.on')).toHaveCount(0); // nothing armed
  const r = await playerSend(page, { type: 'use', char: 'mop', action: 'w:0', targets: [kob.token] });
  expect(r.ok).toBe(false);
  await expect(page.locator('.toast')).toHaveText('The DM has the curtain down: wait until the scene opens');
  await page.screenshot({ path: 'test-results/play-feedback-curtain.png' });

  expect((await dm.act({ type: 'settings', patch: { prep: false } })).ok).toBe(true);
  await expect(bar).not.toHaveClass(/locked/);
  await expect(bar.getByRole('button', { name: 'End turn' })).toBeEnabled();
  expect(errors).toEqual([]);
  await cleanup(page, dm, kob);
});

test('next turn: the DM is warned once on the player\'s untouched turn; the player hears the DM ended it', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  const kob = await setup(page, dm);
  const dmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const dmPage = await dmCtx.newPage();
  await dmPage.goto(`/dm?key=${cfg.dmKey}`);
  const next = dmPage.locator('.dm-left').getByRole('button', { name: 'Next turn' });
  await next.click();
  await expect(dmPage.locator('.toast')).toHaveText("Mop Grubb hasn't acted yet. Press Next turn again to end their turn.");
  expect(turnOf(dm.state())).toBe('mop'); // not ended yet
  await next.click();
  await expect.poll(() => turnOf(dm.state())).not.toBe('mop');
  await expect(page.locator('.toast')).toHaveText('The DM ended your turn');
  await expect.poll(() => dm.state().log.some(e => e.key === 'log.dmEndedTurn' && e.params?.name === 'Mop Grubb')).toBe(true);
  await dmCtx.close();
  expect(errors).toEqual([]);
  await cleanup(page, dm, kob);
});
