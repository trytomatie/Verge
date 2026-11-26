// End to end: the stream page for OBS (/stream, client/src/stream/). A wrong key gets nothing; the DM finds the
// link in Settings; the page at 1920 x 1080 shows the map, the turn order in a fight, the spoken and narrated
// lines as subtitles and the dice, has no buttons, follows the turn with the camera and never gets a hidden token.
// (What the party view leaves out, in detail: tests/stream.test.ts.) Screenshots: test-results/stream-*.png.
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

type MapHook = { token: (id: string) => { x: number; y: number } | undefined; square: (x: number, y: number) => { x: number; y: number } };

test('stream page: the map, the turn order, subtitles and dice for OBS; no buttons, no hidden tokens', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  await dm.act({ type: 'settings', patch: { playersRollInit: false, prep: false } });
  await expect.poll(() => !!dm.state()?.characters).toBe(true);

  // a wrong key: nothing
  expect((await fetch(`${base}/stream?key=not-the-key`)).status).toBe(403);
  expect((await fetch(`${base}/stream?key=${cfg.dmKey}`)).status).toBe(403);

  // the DM's link card in Settings (its "New link" is not clicked: it would rewrite test-config.json)
  const dmPage = await browser.newPage();
  await dmPage.goto(`/dm?key=${cfg.dmKey}`);
  await dmPage.getByRole('button', { name: 'settings' }).click();
  await expect(dmPage.getByText('Stream page')).toBeVisible();
  await expect(dmPage.locator('.stream-link code').first()).not.toContainText(cfg.streamKey); // hidden until Show
  await dmPage.locator('.stream-link').getByRole('button', { name: 'Show the key' }).click();
  await expect(dmPage.locator('.stream-link code').first()).toHaveText(`${base}/stream?key=${cfg.streamKey}`);
  await expect(dmPage.getByRole('button', { name: 'New link' })).toBeVisible();
  await dmPage.locator('.stream-link').screenshot({ path: 'test-results/stream-dm-card.png' });
  await dmPage.close();

  // the stream page
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/stream?key=${cfg.streamKey}&scale=3`);
  await expect(page.locator('.stream canvas')).toBeVisible();
  await page.waitForFunction(() => !!(window as unknown as { __vergeMap?: unknown }).__vergeMap);
  const hook = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => {
    const m = (window as unknown as { __vergeMap: Record<string, (...x: unknown[]) => unknown> }).__vergeMap;
    return m[f as string](...(a as unknown[]));
  }, [fn, args] as const);
  await expect(page.locator('.stream-party .stream-pc').first()).toBeVisible();
  await expect(page.locator('button')).toHaveCount(0);

  const s = dm.state();
  const tokens = Object.values(s.scenes[s.activeScene].tokens);
  const tokOf = (name: string) => tokens.find(t => t.charId && s.characters[t.charId]?.sheet.name === name)!;
  const ostric = tokOf('Brother Ostric'), snikkle = tokOf('Snikkle'), pip = tokOf('Apprentice Pip');
  await expect.poll(() => hook('token', snikkle.id).then(Boolean)).toBe(true);

  // a fight: the turn order across the top; the camera goes to the creature whose turn it is
  expect((await dm.act({ type: 'startCombat', tokens: [ostric.id, snikkle.id] })).ok).toBe(true);
  await expect(page.locator('.stream-init')).toContainText('Round 1');
  await expect(page.locator('.stream-init .stream-fighter')).toHaveCount(2);
  const turnName = async () => (await page.locator('.stream-now').textContent()) || '';
  const before = await turnName();
  const spot = () => hook('square', 0, 0) as Promise<{ x: number; y: number }>;
  await page.waitForTimeout(1500); // the camera settles
  const at = await spot();
  expect((await dm.act({ type: 'nextTurn' })).ok).toBe(true);
  await expect.poll(turnName).not.toBe(before);
  await expect.poll(async () => { const p = await spot(); return Math.hypot(p.x - at.x, p.y - at.y) > 40; }, { message: 'the camera pans to the next turn' }).toBe(true);

  // subtitles with who speaks, the narration, and a roll
  expect((await dm.act({ type: 'say', token: ostric.id, text: 'Hold the line, friends.' })).ok).toBe(true);
  expect((await dm.act({ type: 'narrate', text: 'Flour dust hangs in the lantern light.', banner: true })).ok).toBe(true);
  expect((await dm.act({ type: 'roll', expr: '1d20+3', label: 'Attack' })).ok).toBe(true);
  await expect(page.locator('.stream-sub.say')).toContainText('Brother Ostric');
  await expect(page.locator('.stream-sub.say')).toContainText('Hold the line, friends.');
  await expect(page.locator('.stream-sub.narr')).toContainText('Flour dust hangs in the lantern light.');
  await expect(page.locator('.dice-big')).toBeVisible();
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'test-results/stream-fight.png' });

  // a hidden token never reaches the page; shown again, it comes back
  expect((await dm.act({ type: 'updateToken', token: pip.id, hidden: true })).ok).toBe(true);
  await expect.poll(() => hook('token', pip.id).then(Boolean)).toBe(false);
  expect((await dm.act({ type: 'updateToken', token: pip.id, hidden: false })).ok).toBe(true);
  await expect.poll(() => hook('token', pip.id).then(Boolean)).toBe(true);

  // ?ui=0: the map only
  await page.goto(`/stream?key=${cfg.streamKey}&ui=0`);
  await expect(page.locator('.stream canvas')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator('.stream-party, .stream-init, .stream-subs')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/stream-map-only.png' });

  expect((await dm.act({ type: 'endCombat' })).ok).toBe(true);
  dm.close();
  expect(errors).toEqual([]);
});
