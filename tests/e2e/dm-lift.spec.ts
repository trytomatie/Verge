// End to end: the DM moves a PC to the other side of a wall with no way around: the token is picked up, carried
// in an arc and set down there (no walk through the wall).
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

test('DM: moving a PC across a wall with no way around carries it over (lift), no walking through', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s0 = await dmState(), sc = s0.scenes[s0.activeScene];
  const wenC = Object.values(s0.characters).find(c => c.sheet.name.startsWith('Wen'))!;
  const tk = Object.values(sc.tokens).find(t => t.charId === wenC.id)!;
  // a free stretch of 5 squares near the top (the DM's action bar covers the bottom once a token is selected)
  const taken = (x: number, y: number) => Object.values(sc.tokens).some(o => o.id !== tk.id && x >= o.x - 0.99 && x < o.x + o.size && y >= o.y - 0.99 && y < o.y + o.size);
  const spot = [1, 2, 3].flatMap(y => Array.from({ length: sc.grid.cols - 6 }, (_, i) => [i + 1, y])).find(([x, y]) => [0, 1, 2, 3, 4].every(k => !taken(x + k, y)))!;
  const [x0, y0] = spot;
  expect((await dmAct({ type: 'move', token: tk.id, x: x0, y: y0 })).ok).toBe(true);
  const wallX = x0 + 2, to = [x0 + 4, y0];
  expect((await dmAct({ type: 'walls', set: Array.from({ length: sc.grid.rows }, (_, j) => `${wallX},${j}`) })).ok).toBe(true);
  try {
    await page.waitForFunction(([id, x, y]) => { const v = (window as any).__vergeMap.token(id); return v && v.dx === x && v.dy === y; }, [tk.id, x0, y0] as const, { timeout: 8000 }); // walked to the start
    const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [x0, y0]);
    await page.mouse.click(at.x, at.y); // select Wen
    const dest = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), to);
    await page.mouse.click(dest.x, dest.y); // click beyond the wall
    await page.waitForFunction(id => (window as any).__vergeMap.token(id)?.lifting, tk.id, { timeout: 3000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/dm-lift.png' });
    await expect.poll(() => page.evaluate(id => { const v = (window as any).__vergeMap.token(id); return !v.lifting && Math.round(v.dx); }, tk.id)).toBe(to[0]);
    await page.screenshot({ path: 'test-results/dm-lift-land.png' }); // the dust where it lands
    const t1 = Object.values((await dmState()).scenes[s0.activeScene].tokens).find(t => t.id === tk.id)!;
    expect([t1.x, t1.y]).toEqual(to);
    expect(errors).toEqual([]);
  } finally {
    await dmAct({ type: 'walls', set: [] });
    await dmAct({ type: 'move', token: tk.id, x: tk.x, y: tk.y }); // back where it was: later specs click around Wen
  }
});
