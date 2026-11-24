// End to end: a fine-grid scene (1 ft cells): the DM selects Wen and clicks a spot, Wen walks there in
// 1 ft steps, centred on the clicked foot. And the display units: switching to metres changes the scene
// editor's size label from feet to metres (rules stay in feet).
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';
import { findPath } from '../../shared/collision.ts';
import { unpackScene } from '../../shared/grid.ts';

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
    if (m.t === 'pos' && state) { // a lone move (out of a fight) comes as its position only
      const sc = state.scenes[state.activeScene];
      if (sc?.tokens[m.token]) Object.assign(sc.tokens[m.token], { x: m.x, y: m.y });
    }
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}
const sceneOf = (s: GameState) => unpackScene(s.scenes[s.activeScene]); // big scenes come packed (shared/grid.ts)

test('fine grid: the DM clicks a spot and the selected token walks there in 1 ft steps', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { prep: false } });
  await expect.poll(() => !!dm.state()).toBe(true);
  const id = dm.state().activeScene;
  const r = await dm.act({ type: 'sceneUpdate', id, fine: true });
  expect(r.ok, r.error).toBe(true);
  await expect.poll(() => dm.state().scenes[id].grid.feet).toBe(1);
  let sc = sceneOf(dm.state());
  const wen0 = Object.values(sc.tokens).find(t => t.charId && dm.state().characters[t.charId]?.sheet.name.startsWith('Wen'))!;
  expect(wen0.size).toBe(5);
  // a free start in the upper middle of the map (the action bar covers its bottom) and a goal 12 ft away;
  // the seed map has walls and other tokens
  const others = Object.values(sc.tokens).filter(t => t.id !== wen0.id);
  const free = (x: number, y: number) => !others.some(o => x < o.x + o.size + 1 && o.x - 1 < x + wen0.size && y < o.y + o.size + 1 && o.y - 1 < y + wen0.size);
  let from: { x: number; y: number } | undefined, to: { x: number; y: number } | undefined;
  for (let y = Math.floor(sc.grid.rows * 0.3); y < sc.grid.rows * 0.5 && !to; y += 3)
    for (let x = Math.floor(sc.grid.cols * 0.3); x < sc.grid.cols * 0.6 && !to; x += 3)
      if (free(x, y) && free(x + 12, y) && findPath(sc, { x, y }, { x: x + 12, y }, 5)) (from = { x, y }), (to = { x: x + 12, y });
  expect(to, 'a free start and goal').toBeTruthy();
  const mv = await dm.act({ type: 'move', token: wen0.id, x: from!.x, y: from!.y });
  expect(mv.ok).toBe(true);
  await expect.poll(() => sceneOf(dm.state()).tokens[wen0.id].x).toBe(from!.x);
  sc = sceneOf(dm.state());
  const wen = sc.tokens[wen0.id];

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const mid = (x: number, y: number) => page.evaluate(([a, b]) => (window as any).__vergeMap.square(a, b), [x, y]);
  const w = await mid(wen.x + 2, wen.y + 2);
  await page.mouse.click(w.x, w.y); // select Wen
  const c = await mid(to!.x + 2, to!.y + 2); // the foot under Wen's middle at the goal
  await page.mouse.click(c.x, c.y);
  await expect.poll(() => { const t = sceneOf(dm.state()).tokens[wen.id]; return [t.x, t.y]; }).toEqual([to!.x, to!.y]);
  expect(errors).toEqual([]);
  expect((await dm.act({ type: 'sceneUpdate', id, fine: false })).ok).toBe(true); // back to 5 ft squares
  await expect.poll(() => dm.state().scenes[id].grid.feet).toBe(5);
  dm.close();
});

test('units: switching to metres changes the distance labels (the scene editor\'s size line)', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('button', { name: 'scenes' }).click();
  await page.getByRole('button', { name: /Rat Cellar/ }).filter({ hasNotText: 'rounds:' }).first().click(); // the seed's active scene (not a past fight there)
  await page.getByRole('button', { name: 'Edit scene / grid' }).first().click();
  const size = page.locator('.scened-side .dim').filter({ hasText: /squares ·/ });
  await expect(size).toHaveText(/squares · \d+ x \d+ ft/);
  await expect(page.getByText('Feet per square')).toBeVisible();
  await page.locator('.scened').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'settings' }).click();
  await page.getByRole('radiogroup', { name: 'Units' }).getByRole('radio', { name: 'm' }).click();
  await page.getByRole('button', { name: 'scenes' }).click();
  await page.getByRole('button', { name: /Rat Cellar/ }).filter({ hasNotText: 'rounds:' }).first().click(); // the seed's active scene (not a past fight there)
  await page.getByRole('button', { name: 'Edit scene / grid' }).first().click();
  await expect(size).toHaveText(/squares · \d+(\.\d)? x \d+(\.\d)? m/);
  await expect(page.getByText('Metres per square')).toBeVisible();
  // remembered per browser: a reload keeps metres
  await page.reload();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  expect(await page.evaluate(() => localStorage.getItem('verge.units'))).toBe('m');
});
