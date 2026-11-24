// End to end: game-event sounds (client/src/audio/bank.ts). The DM screen listens (window.__vergeSfx records
// every cue that starts) while the DM makes a fighter swing, Zib cast Fire Bolt, a door open and the turn pass;
// sceneUpdate {space} saves the scene's room (the scene editor's Sound switch sends it).
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean; error?: string; data?: unknown }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string; data?: unknown }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('sound: swings, hits, spells, doors and turns start their cues on the DM screen; the scene keeps its room', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx = []));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } });
  await expect.poll(() => !!dm.state()).toBe(true);
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.locator('canvas').first().click({ position: { x: 5, y: 5 } }); // a click lets the page make sound
  const heard = () => page.evaluate(() => (window as unknown as { __vergeSfx: string[] }).__vergeSfx.slice());
  const sc = () => dm.state().scenes[dm.state().activeScene];
  const tok = (name: string) => Object.values(sc().tokens).find(t => dm.state().characters[t.charId || '']?.sheet.name.startsWith(name))!;

  // a kobold next to Grunda, a fight, a swing
  const g = tok('Grunda');
  const placed = await dm.act({ type: 'placeToken', libraryId: Object.keys(dm.state().library).find(k => /kobold/i.test(dm.state().library[k].sheet.name))!, x: g.x + 1, y: g.y });
  const kob = (placed.data as { token: string }).token;
  expect((await dm.act({ type: 'startCombat' })).ok).toBe(true);
  await page.evaluate(() => ((window as unknown as { __vergeSfx: string[] }).__vergeSfx.length = 0));
  expect((await dm.act({ type: 'use', char: 'grunda', action: 'w:0', targets: [kob] })).ok).toBe(true);
  await expect.poll(heard).toEqual(expect.arrayContaining(['swing.light']));
  await expect.poll(async () => (await heard()).some(c => ['hit.flesh', 'miss', 'crit'].includes(c))).toBe(true);
  // Fire Bolt: the fire charge, then its impact
  expect((await dm.act({ type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [tok('Grunda').id] })).ok).toBe(true);
  await expect.poll(heard).toEqual(expect.arrayContaining(['spell.charge.fire', 'spell.impact.fire']));
  // the turn passes
  expect((await dm.act({ type: 'nextTurn' })).ok).toBe(true);
  await expect.poll(heard).toEqual(expect.arrayContaining(['turn.start']));
  await dm.act({ type: 'endCombat' });
  // a door opens
  await dm.act({ type: 'doors', clear: true });
  expect((await dm.act({ type: 'doors', add: [`${sc().grid.cols - 1},0`] })).ok).toBe(true);
  await expect.poll(() => sc().doors?.length).toBe(1);
  await page.waitForTimeout(300);
  expect((await dm.act({ type: 'door', door: sc().doors![0].id, open: true })).ok).toBe(true);
  await expect.poll(heard).toEqual(expect.arrayContaining(['door']));
  await dm.act({ type: 'doors', clear: true });
  await dm.act({ type: 'removeToken', token: kob });

  // the room: Cave is saved on the scene, Auto (null) clears it
  const id = dm.state().activeScene;
  expect((await dm.act({ type: 'sceneUpdate', id, space: 'cave' })).ok).toBe(true);
  await expect.poll(() => sc().space).toBe('cave');
  expect((await dm.act({ type: 'sceneUpdate', id, space: null })).ok).toBe(true);
  await expect.poll(() => sc().space).toBeUndefined();
  expect(errors).toEqual([]);
  dm.close();
});
