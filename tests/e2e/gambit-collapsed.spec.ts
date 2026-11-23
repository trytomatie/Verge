// End to end: the gambit button stays on screen while the action bar is slid away (H). It follows the bar's
// own gambit button: free out of a fight, greyed while it isn't the player's turn or no gambits are left.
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
const turnOf = (s: GameState) => {
  const cb = s.combat;
  return cb && s.scenes[s.activeScene]?.tokens[cb.order[cb.turn]?.tokenId]?.charId;
};

test('gambit with the bar slid away: on screen, free out of a fight, greyed off-turn and when spent', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', playersRollInit: false, prep: false, creativeCharges: 2 } })).ok).toBe(true);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Barry');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  const gambit = page.locator('.bargambit');
  await expect(gambit).toHaveCount(0); // the bar is up: its own button is enough
  await page.keyboard.press('h');
  await expect(page.locator('.actionbar')).toHaveClass(/down/);
  await expect(gambit).toBeInViewport();
  await expect(gambit).toHaveText('Gambit');
  await expect(gambit).toBeEnabled();

  // a fight, someone else's turn: greyed
  const scene = dm.state().scenes[dm.state().activeScene];
  const tok = (char: string) => Object.values(scene.tokens).find(t => t.charId === char)!.id;
  expect((await dm.act({ type: 'startCombat', tokens: [tok('mop'), tok('ostric')] })).ok).toBe(true);
  await expect.poll(async () => {
    if (turnOf(dm.state()) === 'mop') await dm.act({ type: 'nextTurn' });
    return turnOf(dm.state());
  }).toBe('ostric');
  await page.keyboard.press('h'); // in case the bar came up
  if (!(await page.locator('.actionbar.down').count())) await page.keyboard.press('h');
  await expect(gambit).toHaveText('Gambit · 2');
  await expect(gambit).toBeDisabled();

  // Mop's turn: the bar comes up by itself; slid away again, the gambit works from there
  await dm.act({ type: 'nextTurn' });
  await expect.poll(() => turnOf(dm.state())).toBe('mop');
  await expect(page.locator('.actionbar')).not.toHaveClass(/down/);
  await page.keyboard.press('h');
  await expect(gambit).toBeEnabled();
  await page.screenshot({ path: 'test-results/gambit-collapsed.png' });
  for (const [i, text] of ['Throw flour in its eyes', 'Kick the bucket over'].entries()) {
    await gambit.click();
    const box = page.getByPlaceholder("Throw flour in the kobold's eyes");
    await expect(box).toBeInViewport();
    await box.fill(text);
    await page.getByRole('button', { name: 'Ask the DM' }).click();
    await expect(gambit).toHaveText(`Gambit · ${1 - i}`);
  }
  await expect(gambit).toBeDisabled(); // none left

  await dm.act({ type: 'endCombat' });
  for (const q of dm.state().queue.filter(x => x.kind === 'creative')) await dm.act({ type: 'queueDone', id: q.id });
  expect(errors).toEqual([]);
  dm.close();
});
