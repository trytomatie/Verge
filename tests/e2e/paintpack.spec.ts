// End to end: a map paint pack. The AI lays out a map with map_blockout; the DM's Scenes tab lists it under "Maps to
// paint"; Copy prompt puts the ChatGPT prompt on the clipboard and Copy blockout the picture; picking the painting
// builds the scene (walls, doors, overlay, catalog objects) without switching to it.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import sharp from 'sharp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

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

test('the AI lays out a map, the DM copies the pack and picks the painting: the scene is built', async ({ page, context }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const dm = await dmSocket();
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'full' } })).ok).toBe(true);
  const ai = new Client({ name: 'e2e', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const layout = ['########', '#......#', '#.t..c.#', '#......#', '###D####', ',,,,,,,,'];
  const out = ((await ai.callTool({ name: 'map_blockout', arguments: { name: 'Pack Hall', layout, look: 'a cold stone hall' } })) as { content: { text: string }[] }).content[0].text;
  expect(out).toMatch(/^Paint pack pack-hall-\w+ ready: 8x6 squares, 3 objects/);

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.getByRole('button', { name: 'Scenes', exact: true }).click();
  // a sub-tab of the Scenes tab, with how many maps wait
  const paintTab = page.getByRole('tab', { name: /Maps to paint/ });
  await expect(paintTab).toContainText('1', { timeout: 10_000 });
  await paintTab.click();
  await page.locator('.dm-browse').screenshot({ path: info.outputPath('paint-tab.png') });
  const card = page.locator('[data-pack^="pack-hall-"]');
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card).toContainText('8 x 6 squares, waiting for its painting');

  await card.screenshot({ path: info.outputPath('pack-card.png') });
  await info.attach('pack card', { path: info.outputPath('pack-card.png'), contentType: 'image/png' });
  await card.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(card.getByRole('status')).toHaveText(/Prompt copied/);
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toMatch(/^Use image generation\. Image 1 is a blockout .* The place: a cold stone hall\./);
  await card.getByRole('button', { name: 'Copy blockout' }).click();
  await expect(card.getByRole('status')).toHaveText(/Blockout copied/);
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain('image/png');

  const before = Object.keys(dm.state().scenes).length, active = dm.state().activeScene;
  const painting = await sharp({ create: { width: 1024, height: 768, channels: 3, background: '#707070' } }).png().toBuffer();
  await card.locator('input[type=file]').setInputFiles({ name: 'painting.png', mimeType: 'image/png', buffer: painting });
  await expect(card.getByRole('status')).toHaveText(/Scene built with \d+ objects/, { timeout: 15_000 });
  await expect(card).toContainText('Built: Pack Hall');
  await expect.poll(() => Object.keys(dm.state().scenes).length).toBe(before + 1);
  const sc = Object.values(dm.state().scenes).find(s => s.name === 'Pack Hall')!;
  expect(dm.state().activeScene).toBe(active);
  expect(sc.map?.over).toBeTruthy();
  expect(sc.walls?.includes('0,0')).toBe(true);
  expect(sc.doors?.length).toBe(1);
  expect(Object.values(sc.tokens).filter(t => t.prop).length).toBeGreaterThan(0);
  await expect(paintTab).not.toContainText('1'); // nothing waits any more
  await page.getByRole('tab', { name: 'Scenes' }).click();
  await expect(page.getByRole('button', { name: 'Pack Hall' })).toBeVisible();
  await paintTab.click();
  await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(0);
  await ai.close();
  dm.close();
  expect(errors).toEqual([]);
});
