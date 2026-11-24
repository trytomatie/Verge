// End to end: a token switched to a sprite this page didn't know when it loaded (another campaign opened, a sheet made
// since) shows that sprite without a reload: the map fetches the sprite list again (client/src/map/sprites.ts).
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

test('a sprite the page did not know at load shows up once a token uses it (the list is fetched again)', async ({ page }) => {
  const s0 = await dmState();
  const wen = Object.values(s0.characters).find(c => c.sheet.name.startsWith('Wen'))!;
  const tk = Object.values(s0.scenes[s0.activeScene].tokens).find(t => t.charId === wen.id)!;
  const before = wen.sheet.sprite;
  // the first sprite list this page gets lacks "chris"; later ones are the real list
  let first = true;
  await page.route('**/assets/sprites/index.json', async route => {
    const res = await route.fetch();
    const list = await res.json();
    const body = first ? list.filter((s: { id: string }) => s.id !== 'chris') : list;
    first = false;
    await route.fulfill({ response: res, json: body });
  });
  try {
    await page.goto(`/dm?key=${cfg.dmKey}`);
    await page.waitForFunction(() => !!(window as any).__vergeMap);
    expect((await dmAct({ type: 'setSheet', char: wen.id, patch: { sprite: 'chris' } })).ok).toBe(true);
    // a sprite cell (not the portrait fallback) within a few seconds, no reload
    await expect.poll(() => page.evaluate(id => (window as any).__vergeMap.token(id)?.cell || '', tk.id), { timeout: 10000 }).not.toBe('');
    expect(first).toBe(false);
  } finally {
    await dmAct({ type: 'setSheet', char: wen.id, patch: { sprite: before ?? null } });
  }
});
