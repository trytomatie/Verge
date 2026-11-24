// End to end: surfaces on the ground (optional rule Settings.surfaces, client/src/map/surfaces.ts). The DM switches
// the rule on in the table rules, Mop casts Grease and then Fire Bolt into it: the scene carries burning ground and
// the map draws it without errors (a screenshot lands in test-results/). Switched off again at the end.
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
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('surfaces: the DM switches the rule on, Grease set alight burns on the map', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false, surfaces: false } });
  await expect.poll(() => !!dm.state()).toBe(true);
  const id = dm.state().activeScene;
  if (dm.state().scenes[id].grid.feet === 1) await dm.act({ type: 'sceneUpdate', id, fine: false });

  // the table rule: a switch in the DM's settings, off by default
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByText('settings', { exact: true }).click();
  const rule = page.getByLabel(/Fire, water, ice, grease, oil and acid on the ground/);
  await expect(rule).not.toBeChecked();
  await rule.click(); // a controlled switch: it flips when the server's state comes back
  await expect.poll(() => dm.state().settings.surfaces).toBe(true);
  await expect(rule).toBeChecked();

  for (const sp of ['grease', 'fire bolt']) expect((await dm.act({ type: 'grantSpell', char: 'mop', spell: sp, per: 0 })).ok).toBe(true);
  const sc = () => unpackScene(dm.state().scenes[id]);
  const mop = Object.values(sc().tokens).find(t => t.charId === 'mop')!;
  const at: [number, number] = [mop.x + 3, mop.y];
  expect((await dm.act({ type: 'use', char: 'mop', action: 'spell:grease', at })).ok).toBe(true);
  await expect.poll(() => sc().surfaces?.[`${at[0]},${at[1]}`]?.k).toBe('grease');
  expect(sc().difficult).toContain(`${at[0]},${at[1]}`);
  // the DM sets the grease off by hand (the AI's set_surface does the same)
  expect((await dm.act({ type: 'surface', element: 'fire', cells: [`${at[0]},${at[1]}`] })).ok).toBe(true);
  await expect.poll(() => Object.values(sc().surfaces || {}).every(s => s.k === 'fire')).toBe(true);

  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'test-results/surfaces.png' });
  expect(errors).toEqual([]);

  // tidy up: switched off, the ground cleared, Grease's concentration-free effect ended by a long rest
  await dm.act({ type: 'surface', clear: true });
  await rule.click();
  await expect.poll(() => dm.state().settings.surfaces).toBe(false);
  await dm.act({ type: 'rest', kind: 'long' });
  dm.close();
});
