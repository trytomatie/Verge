// End to end: doors (shared/doors.ts). The DM walls a token in with a closed door next to it; the player
// clicks the door, it opens, and the player clicks past it and walks through.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';
import { unpackScene } from '../../shared/grid.ts';

const base = `http://localhost:${cfg.port}`;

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
const sceneOf = (s: GameState) => unpackScene(s.scenes[s.activeScene]);

test('doors: the player clicks the closed door next to their PC, it opens, and they walk through', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);
  await expect.poll(() => !!dm.state()).toBe(true);
  const id = dm.state().activeScene;
  if (dm.state().scenes[id].grid.feet === 1) await dm.act({ type: 'sceneUpdate', id, fine: false });
  await dm.act({ type: 'walls', set: [] });
  await dm.act({ type: 'doors', clear: true });
  const sc = sceneOf(dm.state());
  const mop = Object.values(sc.tokens).find(t => t.charId === 'mop')!;
  // a row in the upper middle where Mop's square, the door and the square past it are free of tokens
  const taken = (x: number, y: number) => Object.values(sc.tokens).some(t => t.id !== mop.id && x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size);
  let at: { x: number; y: number } | undefined;
  for (let y = 2; y < sc.grid.rows / 2 && !at; y++)
    for (let x = 2; x < sc.grid.cols - 4 && !at; x++) if (![0, 1, 2].some(i => taken(x + i, y))) at = { x, y };
  expect(at, 'a free row').toBeTruthy();
  const { x, y } = at!;
  expect((await dm.act({ type: 'move', token: mop.id, x, y })).ok).toBe(true);
  // a wall down the whole column next to Mop, with a closed door right beside him
  expect((await dm.act({ type: 'walls', set: Array.from({ length: sc.grid.rows }, (_, j) => `${x + 1},${j}`) })).ok).toBe(true);
  expect((await dm.act({ type: 'doors', add: [`${x + 1},${y}`] })).ok).toBe(true);
  await expect.poll(() => sceneOf(dm.state()).doors?.length).toBe(1);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Dora');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const square = (a: number, b: number) => page.evaluate(([p, q]) => (window as any).__vergeMap.square(p, q), [a, b]);

  // closed: a click past the door doesn't get through
  const past = await square(x + 2, y);
  await page.mouse.click(past.x, past.y);
  await page.waitForTimeout(400);
  expect(sceneOf(dm.state()).tokens[mop.id].x).toBe(x);
  // click the door: it opens
  const door = await square(x + 1, y);
  await page.mouse.click(door.x, door.y);
  await expect.poll(() => sceneOf(dm.state()).doors?.[0].open).toBe(true);
  // and Mop walks through
  await page.mouse.click(past.x, past.y);
  await expect.poll(() => { const t = sceneOf(dm.state()).tokens[mop.id]; return [t.x, t.y]; }).toEqual([x + 2, y]);
  expect(errors).toEqual([]);
  await dm.act({ type: 'walls', set: [] });
  await dm.act({ type: 'doors', clear: true });
  dm.close();
});
