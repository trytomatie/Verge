// End to end: talking with an NPC happens in one window (client/src/player/talk.tsx).
import { expect, test } from '@playwright/test';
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

test('one conversation window: the NPC line, options, your words and the answer stay in the same window', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'talkEnd' });
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);

  await joinTable(page, 'Tali');
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  const win = page.locator('.talkwin');
  await expect(win).toHaveCount(0);
  expect((await dm.act({ type: 'talk', npc: 'Hobb', line: 'Rats again, is it?', to: 'mop', options: [{ text: 'Afraid so.' }] })).ok).toBe(true);
  await expect(win).toBeVisible();
  await expect(win).toContainText('Rats again, is it?');
  await expect(win.getByRole('button', { name: 'Afraid so.' })).toBeVisible();

  // own words: sent, shown in the same window, which stays open
  await win.locator('textarea').fill('How many this time?');
  await win.locator('textarea').press('Enter');
  await expect(win).toContainText('How many this time?');
  await expect(win.getByRole('button', { name: 'Afraid so.' })).toHaveCount(0);

  // the answer lands in the same window, under the earlier lines
  await dm.act({ type: 'talk', npc: 'Hobb', line: 'Dozens. Big ones.', to: 'mop' });
  await expect(win).toContainText('Dozens. Big ones.');
  await expect(win).toContainText('Rats again, is it?');
  await expect(page.locator('.talkwin')).toHaveCount(1);

  // ✕ hides it until the NPC says something new
  await win.getByRole('button', { name: /close/i }).click();
  await expect(win).toHaveCount(0);
  await dm.act({ type: 'talk', npc: 'Hobb', line: 'Still here?', to: 'mop' });
  await expect(win).toContainText('Still here?');

  await dm.act({ type: 'talkEnd' });
  await expect(win).toHaveCount(0);
  dm.close();
  expect(errors).toEqual([]);
});

test('a conversation that ends closes by itself: the last line after reading time, a farewell pick at once', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'talkEnd' });
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);
  await joinTable(page, 'Tali');
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
  const win = page.locator('.talkwin');

  // the NPC's last line: no options, no text box, a Close button; then it goes by itself (about 4 s for a short line)
  expect((await dm.act({ type: 'talk', npc: 'Hobb', line: 'Off you go.', to: 'mop', end: true })).ok).toBe(true);
  await expect(win).toBeVisible();
  await expect(win).toContainText('Off you go.');
  await expect(win).toContainText('The conversation is over');
  await expect(win.locator('textarea')).toHaveCount(0);
  await expect(win.locator('button.btn', { hasText: 'Close' })).toBeVisible();
  await expect(win).toHaveCount(0, { timeout: 8000 });
  await expect.poll(() => dm.state().talk).toBeNull();

  // a farewell option: picking it shows the line and closes the window
  expect((await dm.act({ type: 'talk', npc: 'Hobb', line: 'Anything else?', to: 'mop', options: [{ text: 'Tell me about the rats.' }, { text: 'Goodbye, Hobb.', end: true }] })).ok).toBe(true);
  await win.getByRole('button', { name: 'Goodbye, Hobb.' }).click();
  await expect(win).toHaveCount(0);
  await expect.poll(() => dm.state().talk).toBeNull();
  await expect.poll(() => dm.state().log.some(e => e.kind === 'say' && e.text === 'Goodbye, Hobb.')).toBe(true);
  dm.close();
  expect(errors).toEqual([]);
});
