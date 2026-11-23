// End to end: the DM's wall line tool (client/src/map/wallshape.ts). The Line switch arms the wall brush as
// a line; a drag places a straight wall, one Undo takes it all away; a click chain draws a closed polyline
// around Mop, and then there is no way out for him.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';
import { unpackScene } from '../../shared/grid.ts';
import { findPath } from '../../shared/collision.ts';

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
    if (m.t === 'pos' && state) {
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
const walls = (s: GameState) => [...(sceneOf(s).walls || [])].sort();

test('wall line: drag one line, undo takes it all back; a click chain walls a token in', async ({ page }) => {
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
  const mop = Object.values(sceneOf(dm.state()).tokens).find(t => t.charId === 'mop')!;
  const mx = 6, my = 5;
  expect((await dm.act({ type: 'move', token: mop.id, x: mx, y: my })).ok).toBe(true);

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('tab', { name: 'DM tools' }).click();
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const at = (x: number, y: number) => page.evaluate(([p, q]) => (window as any).__vergeMap.square(p, q), [x, y]);

  // the Line switch: lit, and it arms the Wall brush
  const line = page.locator('.toolsbar [data-slot][data-tool="wallLine"]');
  await line.click();
  await expect(line).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.toolsbar [data-slot][data-tool="wall"]')).toHaveAttribute('aria-pressed', 'true');

  // drag from 2,2 to 9,3 (Shift held: snapped flat to row 2)
  const a = await at(2, 2), b = await at(9, 3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const row = Array.from({ length: 8 }, (_, i) => `${2 + i},2`).sort();
  await expect.poll(() => walls(dm.state())).toEqual(row);
  // one Undo (Ctrl+Z) removes the whole line, Redo (Ctrl+Y) brings it back, Ctrl+Z again
  await page.keyboard.press('Control+z');
  await expect.poll(() => walls(dm.state())).toEqual([]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => walls(dm.state())).toEqual(row);
  await page.keyboard.press('Control+z');
  await expect.poll(() => walls(dm.state())).toEqual([]);

  // a click chain around Mop: four corners, back to the start, Enter
  const free = findPath(sceneOf(dm.state()), { x: mx, y: my }, { x: mx + 5, y: my });
  expect(free).not.toBeNull();
  for (const [x, y] of [[mx - 2, my - 2], [mx + 2, my - 2], [mx + 2, my + 2], [mx - 2, my + 2], [mx - 2, my - 2]]) {
    const p = await at(x, y);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(350); // not a double-click
  }
  expect(walls(dm.state())).toEqual([]); // nothing placed until it's finished
  await page.keyboard.press('Enter');
  await expect.poll(() => walls(dm.state()).length).toBe(16);
  await expect(page.locator('.toolsbar [data-slot][data-tool="wall"]')).toHaveAttribute('aria-pressed', 'true'); // Enter kept the brush
  expect(findPath(sceneOf(dm.state()), { x: mx, y: my }, { x: mx + 5, y: my })).toBeNull();

  // Esc drops a line under way, then (a second Esc) the brush
  const p = await at(mx + 5, my);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press('Escape');
  await expect(page.locator('.toolsbar [data-slot][data-tool="wall"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.toolsbar [data-slot][data-tool="wall"]')).toHaveAttribute('aria-pressed', 'false');
  expect(walls(dm.state()).length).toBe(16);

  expect(errors).toEqual([]);
  await dm.act({ type: 'walls', set: [] });
  dm.close();
});
