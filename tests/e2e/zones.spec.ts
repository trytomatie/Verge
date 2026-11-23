// End to end: spell zones on the map (Scene.zones, client/src/map/zones.ts). The DM has Mop cast Grease and Darkness;
// the scene carries their cells and the map draws them without errors (a screenshot lands in test-results/).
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

test('zones: Grease and Darkness show on the map as areas', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } });
  await expect.poll(() => !!dm.state()).toBe(true);
  const id = dm.state().activeScene;
  if (dm.state().scenes[id].grid.feet === 1) await dm.act({ type: 'sceneUpdate', id, fine: false });
  for (const sp of ['grease', 'darkness']) expect((await dm.act({ type: 'grantSpell', char: 'mop', spell: sp, per: 0 })).ok).toBe(true);
  const mop = Object.values(unpackScene(dm.state().scenes[id]).tokens).find(t => t.charId === 'mop')!;
  expect((await dm.act({ type: 'use', char: 'mop', action: 'spell:grease', at: [mop.x + 4, mop.y] })).ok).toBe(true);
  expect((await dm.act({ type: 'use', char: 'mop', action: 'spell:darkness', at: [mop.x, mop.y + 4] })).ok).toBe(true);
  await expect.poll(() => unpackScene(dm.state().scenes[id]).zones?.length).toBe(2);
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/zones.png' });
  expect(errors).toEqual([]);
  // tidy up: concentration ends with a long rest
  await dm.act({ type: 'rest', kind: 'long' });
  dm.close();
});
