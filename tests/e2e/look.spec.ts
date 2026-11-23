// End to end: a player builds a look from parts in the character creator; the character gets a "look:" sprite
// id and a portrait cut from it, and its token is drawn on the map from the bake.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';
import { parseLook } from '../../shared/look.ts';

const base = `http://localhost:${cfg.port}`;

async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}

test('a player builds a look from parts; the token on the map is baked from it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  expect((await dm.act({ type: 'settings', patch: { allowCreate: true } })).ok).toBe(true);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Lia');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: 'Create a new character' }).click();
  const cc = page.locator('.cc');
  await cc.getByRole('button', { name: /Appearance/ }).click();
  await cc.locator('.cc-name').fill('Lia Brand');

  // the switch between built and ready-made sprites; building starts from the default look
  await cc.getByRole('radio', { name: 'From parts' }).click();
  const rows = cc.locator('.lb-rows');
  await expect(rows.getByText('Short', { exact: true })).toBeVisible();
  await rows.getByRole('button', { name: 'Next: Hair' }).click();
  await expect(rows.getByText('Long', { exact: true })).toBeVisible();
  await rows.getByRole('button', { name: 'Previous: Clothes' }).click();
  await expect(rows.getByText('Robe', { exact: true })).toBeVisible();
  await rows.getByRole('radiogroup', { name: 'Hair colour' }).getByRole('radio', { name: 'Blond' }).click();
  await expect(rows.getByRole('radio', { name: 'Blond' })).toHaveAttribute('aria-checked', 'true');
  // the preview is drawn (non-empty canvas)
  await expect.poll(() => cc.locator('.lb-canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) n += d[i] ? 1 : 0;
    return n;
  })).toBeGreaterThan(500);
  // the portrait comes from the built sprite
  await expect(cc.locator('.cc-cell.on img[alt="From the sprite"]')).toBeVisible();

  if (process.env.LOOK_SHOTS) await cc.screenshot({ path: process.env.LOOK_SHOTS + '/builder.png' }); // eyeballing the art and layout
  await cc.getByRole('button', { name: 'Review' }).click();
  await cc.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.cc')).toHaveCount(0);

  let id = '';
  await expect.poll(() => (id = Object.values(dm.state().characters).find(c => c.sheet.name === 'Lia Brand')?.id || '')).not.toBe('');
  const sh = dm.state().characters[id].sheet;
  expect(sh.sprite?.startsWith('look:')).toBe(true);
  expect(parseLook(sh.sprite!)).toMatchObject({ hair: 'long', outfit: 'robe', hairColor: 'blond' });
  expect(sh.portrait?.startsWith('data:image/png')).toBe(true);

  // on the map: the token shows a cell of the baked sheet (a token without a sprite has no cell: initials)
  expect((await dm.act({ type: 'placeToken', charId: id, x: 3, y: 3 })).ok).toBe(true);
  const tids = () => Object.values(dm.state().scenes).flatMap(s => Object.values(s.tokens)).filter(t => t.charId === id).map(t => t.id);
  await expect.poll(() => tids().length).toBeGreaterThan(0);
  await page.waitForFunction(() => !!(window as unknown as { __vergeMap?: unknown }).__vergeMap);
  await expect.poll(() => page.evaluate(ts => ts.map(t => (window as unknown as { __vergeMap: { token: (id: string) => { cell: string } | undefined } }).__vergeMap.token(t)?.cell || '').join('|'), tids())).toMatch(/\d+,\d+/);
  if (process.env.LOOK_SHOTS) await page.screenshot({ path: process.env.LOOK_SHOTS + '/map.png' });
  expect(errors).toEqual([]);
  dm.close();
});

test('the DM builds an NPC look in the creature editor; the library keeps it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: '+ New creature' }).click();
  const ce = page.locator('.ce');
  await ce.getByLabel('Name', { exact: true }).fill('Old Tam');
  await ce.getByRole('radio', { name: 'From parts' }).click();
  const rows = ce.locator('.lb-rows');
  // a new NPC starts from a random look; set the beard to Full whatever it was
  for (let i = 0; i < 3 && !(await rows.getByText('Full', { exact: true }).isVisible()); i++) await rows.getByRole('button', { name: 'Next: Beard' }).click();
  await rows.getByRole('radiogroup', { name: 'Hair colour' }).getByRole('radio', { name: 'Grey' }).click();
  if (process.env.LOOK_SHOTS) await ce.screenshot({ path: process.env.LOOK_SHOTS + '/npc.png' });
  await ce.getByRole('button', { name: 'Add to library' }).click();
  await expect.poll(() => Object.values(dm.state().library).find(n => n.sheet.name === 'Old Tam')?.sheet.sprite || '').toMatch(/^look:/);
  const sprite = Object.values(dm.state().library).find(n => n.sheet.name === 'Old Tam')!.sheet.sprite!;
  expect(parseLook(sprite)).toMatchObject({ beard: 'full', hairColor: 'grey' });
  expect(errors).toEqual([]);
  dm.close();
});
