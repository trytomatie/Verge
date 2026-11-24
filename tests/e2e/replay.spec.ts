// End to end: fight replay. The DM runs a short fight (moves, a hit, turn changes) and ends it; the player
// gets "Watch the fight again", steps back and forth through it on their own map and closes it; the DM
// picks the same fight from the past fights in the initiative panel.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

/** A DM socket: act() sends an action and waits for its answer; state() is the latest state. */
async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean; error?: string }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('fight replay: after a fight the player and the DM step through it on the map', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { playersRollInit: false, prep: false } })).ok).toBe(true);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Rae');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Brother Ostric/ }).click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  // a short fight: Brother Ostric and Zib; Zib walks, gets hurt, the turn goes round, the DM ends it
  await expect.poll(() => !!dm.state()?.characters).toBe(true);
  const s = dm.state();
  const tokens = Object.values(s.scenes[s.activeScene].tokens);
  const tokOf = (name: string) => tokens.find(t => t.charId && s.characters[t.charId]?.sheet.name === name)!;
  const ostric = tokOf('Brother Ostric'), zib = tokOf('Zib');
  expect((await dm.act({ type: 'startCombat', tokens: [ostric.id, zib.id] })).ok).toBe(true);
  expect((await dm.act({ type: 'move', token: zib.id, x: zib.x + 1, y: zib.y })).ok).toBe(true);
  expect((await dm.act({ type: 'setHp', char: zib.charId, delta: -2 })).ok).toBe(true);
  expect((await dm.act({ type: 'nextTurn' })).ok).toBe(true);
  expect((await dm.act({ type: 'nextTurn' })).ok).toBe(true);
  await expect(page.getByRole('button', { name: 'Watch the fight again' })).toHaveCount(0); // not during the fight
  expect((await dm.act({ type: 'endCombat' })).ok).toBe(true);
  await expect.poll(() => dm.state().fightList?.length || 0).toBeGreaterThan(0);

  // the player watches it
  await page.getByRole('button', { name: 'Watch the fight again' }).click();
  const bar = page.getByRole('region', { name: /^Fight in / });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Pause' }).click();
  for (let i = 0; i < 40 && (await bar.getByRole('button', { name: 'Back' }).isEnabled()); i++) await bar.getByRole('button', { name: 'Back' }).click();
  await expect(bar.getByText(/^Step 1 of \d+$/)).toBeVisible();
  await expect(bar.getByText('Round 1')).toBeVisible();
  await expect(bar.getByText(/Initiative/)).toBeVisible(); // the first step's log line
  await bar.getByRole('button', { name: 'Next' }).click();
  await expect(bar.getByText(/^Step 2 of \d+$/)).toBeVisible();
  await page.keyboard.press('ArrowRight'); // keys step too
  await expect(bar.getByText(/^Step 3 of \d+$/)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(bar.getByText(/^Step 2 of \d+$/)).toBeVisible();
  await page.screenshot({ path: 'test-results/replay-player.png' });
  // to the end: "The end", and Play starts over
  for (let i = 0; i < 40 && (await bar.getByRole('button', { name: 'Next' }).isEnabled()); i++) await bar.getByRole('button', { name: 'Next' }).click();
  await expect(bar.getByText('The end')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Watch the fight again' })).toHaveCount(0); // watched: put away
  await expect(page.getByText('Options')).toHaveCount(0); // Esc closed the replay, not opened the menu
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('button', { name: 'Watch the last fight' })).toBeVisible();

  // the DM picks it from the past fights
  const dmPage = await browser.newPage();
  dmPage.on('pageerror', e => errors.push(e.message));
  await dmPage.goto(`/dm?key=${cfg.dmKey}`);
  await dmPage.getByRole('button', { name: /, rounds: \d+$/ }).first().click();
  const dmBar = dmPage.getByRole('region', { name: /^Fight in / });
  await expect(dmBar).toBeVisible();
  await expect(dmBar.getByText(/^Step \d+ of \d+$/)).toBeVisible();
  await dmPage.screenshot({ path: 'test-results/replay-dm.png' });
  await dmBar.getByRole('button', { name: 'Close' }).click();
  await expect(dmBar).toHaveCount(0);

  expect(errors).toEqual([]);
  dm.close();
});
