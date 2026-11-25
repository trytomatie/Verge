// End to end: Space ends the player's turn in a fight (not while typing).
import { expect, test } from '@playwright/test';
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
const dmAct = (a: Record<string, unknown>) => dmSocket<{ ok: boolean }>(ws => ws.send(JSON.stringify({ t: 'act', id: 1, a })), m => (m.t === 'res' && m.id === 1 ? m : undefined));

test('Space ends my turn; typing a space in the chat does not', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Chris');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /^Wen Thistlewick/ }).first();
  await expect(page.locator('canvas').or(claim).first()).toBeVisible();
  if (!(await page.locator('canvas').isVisible())) await claim.click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s0 = await dmState();
  if (s0.combat) await dmAct({ type: 'endCombat' });
  const wen = Object.values(s0.characters).find(c => c.sheet.name.startsWith('Wen'))!;
  const tw = Object.values(s0.scenes[s0.activeScene].tokens).find(t => t.charId === wen.id)!;
  const tz = Object.values(s0.scenes[s0.activeScene].tokens).find(t => t.charId && t.charId !== wen.id && !s0.characters[t.charId]?.conditions.includes('dead'))!;
  try {
    expect((await dmAct({ type: 'startCombat', tokens: [tw.id, tz.id] })).ok).toBe(true);
    const s1 = await dmState();
    if (s1.combat!.order[s1.combat!.turn].tokenId !== tw.id) expect((await dmAct({ type: 'nextTurn' })).ok).toBe(true); // to Wen's turn
    await expect(page.getByRole('button', { name: 'End turn' })).toBeEnabled();
    // a space typed in the chat box is just a space
    await page.keyboard.press('Enter');
    await expect(page.locator('#say-box')).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('Escape');
    expect((await dmState()).combat!.order[(await dmState()).combat!.turn].tokenId).toBe(tw.id);
    await page.locator('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Space');
    await expect.poll(async () => { const s = await dmState(); return s.combat!.order[s.combat!.turn].tokenId; }).not.toBe(tw.id);
  } finally {
    await dmAct({ type: 'endCombat' });
    // let Wen go: later specs join as Chris and claim him from the pick screen
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Switch character' }).click();
    await expect(page.locator('.statusbar')).toHaveCount(0);
  }
});
