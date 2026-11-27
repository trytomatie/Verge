// End to end: the bar's Ready form (server/rules/bactions.ts): pick what and when, the action is readied and spent.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable } from './join.ts';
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

test('Ready: the form readies the first weapon for "a foe attacks"; the action is spent and the log says so', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await joinTable(page, 'Chris');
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
    await page.getByRole('tab', { name: 'Actions', exact: true }).click();
    await page.locator('[data-slot][aria-label="Ready"]').click();
    const form = page.getByRole('form', { name: 'Ready an action' });
    await expect(form).toBeVisible();
    await form.getByRole('combobox').nth(1).selectOption('attacks');
    await form.getByRole('button', { name: 'Ready it' }).click();
    await expect(form).toHaveCount(0);
    await expect.poll(async () => (await dmState()).characters[wen.id].ready?.trigger).toBe('attacks');
    const s2 = await dmState();
    expect(s2.combat!.economy[wen.id].action).toBe(false);
    expect(s2.log.some(e => e.key === 'log.readies')).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await dmAct({ type: 'endCombat' });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Switch character' }).click();
    await expect(page.locator('.statusbar')).toHaveCount(0);
  }
});
