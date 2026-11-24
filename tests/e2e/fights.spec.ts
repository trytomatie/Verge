// End to end: the DM's Fights tab (client/src/dm/FightsPanel.tsx). Mark a named area with a box on the map,
// prepare a fight in it with a trigger, start it by hand (creatures appear, the fight starts), and one Undo
// takes the whole start back. (Players never getting either: tests/areas.test.ts.)
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

async function socket(path: string) {
  const r = await fetch(`${base}${path}`, { redirect: 'manual' });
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
const sceneOf = (s: GameState) => s.scenes[s.activeScene];

test('fights tab: mark an area on the map, prepare a fight there, start it; one undo takes the start back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await socket(`/dm?key=${cfg.dmKey}`);
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } });
  await expect.poll(() => !!dm.state()).toBe(true);
  const id = dm.state().activeScene;
  if (sceneOf(dm.state()).grid.feet === 1) await dm.act({ type: 'sceneUpdate', id, fine: false });
  for (const e of sceneOf(dm.state()).encounters || []) await dm.act({ type: 'encounterRemove', id: e.id });
  for (const a of sceneOf(dm.state()).areas || []) await dm.act({ type: 'areaRemove', id: a.id });
  await dm.act({ type: 'walls', set: [] });
  await dm.act({ type: 'doors', clear: true });
  // keep the box clear of tokens
  const tokens = () => Object.values(sceneOf(dm.state()).tokens);
  for (const t of tokens()) if (t.x >= 1 && t.x <= 5 && t.y >= 1 && t.y <= 4) await dm.act({ type: 'move', token: t.id, x: 10, y: t.y + 6 });

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const at = (x: number, y: number) => page.evaluate(([p, q]) => (window as any).__vergeMap.square(p, q), [x, y]);
  await page.getByRole('button', { name: 'Fights', exact: true }).click();

  // a new area: name it, Mark on the map arms a box; drag from 2,2 to 4,3
  await page.getByPlaceholder('Name of a new area').fill('the bar');
  await page.getByRole('button', { name: 'Mark on the map' }).click();
  await expect(page.locator('.areamark')).toContainText('Marking the bar');
  const a = await at(2, 2), b = await at(4, 3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => sceneOf(dm.state()).areas?.[0]?.cells.length).toBe(6);
  expect(sceneOf(dm.state()).areas![0].name).toBe('the bar');
  await page.locator('.areamark').getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.areamark')).toHaveCount(0);
  await expect(page.locator('[data-area="the bar"]')).toContainText('6 cells');

  // a new fight: two of the first library creature in the bar, starting when a hero enters the bar
  await page.getByRole('button', { name: 'New fight' }).click();
  const ed = page.locator('.fighteditor');
  await ed.getByLabel('Name of the fight').fill('Bar brawl');
  await ed.getByLabel('How many').fill('2');
  await ed.getByRole('radio', { name: 'A hero enters' }).click();
  await ed.getByPlaceholder(/How they fight/).fill('rush the weakest');
  await ed.getByLabel('Opening line').fill('Chairs fly across the room.');
  await ed.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sceneOf(dm.state()).encounters?.length).toBe(1);
  const fight = sceneOf(dm.state()).encounters![0];
  expect(fight.groups).toEqual([{ libraryId: Object.keys(dm.state().library)[0], count: 2, area: sceneOf(dm.state()).areas![0].id }]);
  expect(fight.trigger).toEqual({ area: sceneOf(dm.state()).areas![0].id });
  await expect(page.locator('[data-fight="Bar brawl"]')).toContainText('Starts when a hero enters the bar');

  // Start: two creatures appear in the bar and the fight is on; one Undo takes it all back
  const before = tokens().length;
  await page.locator('[data-fight="Bar brawl"]').getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => tokens().length).toBe(before + 2);
  expect(dm.state().combat).toBeTruthy();
  expect(dm.state().combat!.tactics).toBe('rush the weakest');
  await expect(page.locator('[data-fight="Bar brawl"]')).toContainText('Started');
  await page.keyboard.press('Control+z');
  await expect.poll(() => tokens().length).toBe(before);
  expect(dm.state().combat).toBeNull();

  // tidy up
  await dm.act({ type: 'encounterRemove', id: fight.id });
  await dm.act({ type: 'areaRemove', id: 'the bar' });
  expect(errors).toEqual([]);
  dm.close();
});
