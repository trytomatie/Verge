// End to end: stage directions in speech (*...*, shared/speech.ts) are shown apart from the spoken words: their
// own grey italic rows in the map's speech bubble, grey italics in the conversation window and the log, never raw
// asterisks. The bubble is drawn on the canvas, so its rows are read through the map's test hook.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { joinTable } from './join.ts';
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
type Rows = { id: string; rows: { text: string; act: boolean; italic: boolean; fill: unknown }[] }[];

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

test('an action in a spoken line: its own grey italic rows in the bubble, grey italics in the conversation window and the log', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'talkEnd' });
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);

  await joinTable(page, 'Tali');
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  // the bubble over a token on the map
  await page.waitForFunction(() => !!(window as unknown as { __vergeMap?: unknown }).__vergeMap);
  await page.waitForTimeout(500); // the token sprites
  const s = dm.state();
  const mop = Object.values(s.scenes[s.activeScene].tokens).find(t => t.charId && s.characters[t.charId]?.sheet.name === 'Mop Grubb')!;
  const line = '*presses a hand to her healed side, not looking at you* ...I went down.';
  expect((await dm.act({ type: 'say', token: mop.id, text: line })).ok).toBe(true);
  const bubbles = () => page.evaluate(() => (window as unknown as { __vergeMap?: { bubbles: () => unknown } }).__vergeMap?.bubbles() ?? []) as Promise<Rows>;
  await expect.poll(async () => (await bubbles()).find(b => b.id === mop.id)?.rows.length ?? 0).toBeGreaterThan(1);
  const rows = (await bubbles()).find(b => b.id === mop.id)!.rows;
  const acts = rows.filter(r => r.act), said = rows.filter(r => !r.act);
  expect(acts.map(r => r.text).join(' ')).toBe('presses a hand to her healed side, not looking at you');
  expect(said.map(r => r.text).join(' ')).toBe('...I went down.');
  expect(rows.findIndex(r => !r.act)).toBe(acts.length); // the action first, as written
  expect(acts.every(r => r.italic) && said.every(r => !r.italic)).toBe(true);
  expect(acts[0].fill).not.toEqual(said[0].fill);
  expect(rows.some(r => r.text.includes('*'))).toBe(false);
  // a look at it: the bubble, all typed in (about 2.5 s for this line)
  await page.waitForTimeout(3000);
  const at = await page.evaluate(([x, y]) => (window as unknown as { __vergeMap: { square: (x: number, y: number) => { x: number; y: number } } }).__vergeMap.square(x, y), [mop.x, mop.y]);
  const shot = info.outputPath('bubble.png');
  await page.screenshot({ path: shot, clip: { x: Math.max(0, at.x - 160), y: Math.max(0, at.y - 200), width: 320, height: 240 } });
  await info.attach('bubble', { path: shot, contentType: 'image/png' });

  // the conversation window
  expect((await dm.act({ type: 'talk', npc: 'Hobb', line: '*folds his arms* Rats again, is it?', to: 'mop', options: [{ text: 'Afraid so.' }] })).ok).toBe(true);
  const win = page.locator('.talkwin');
  await expect(win).toBeVisible();
  const talkLine = win.locator('.talkline', { hasText: 'Rats again' });
  await expect(talkLine.locator('.speech-act')).toHaveText('folds his arms');
  await expect(talkLine.locator('.speech-say')).toHaveText(' "Rats again, is it?"');
  expect(await talkLine.locator('.speech-act').evaluate(el => getComputedStyle(el).fontStyle)).toBe('italic');
  expect(await talkLine.locator('.speech-say').evaluate(el => getComputedStyle(el).fontStyle)).toBe('normal');
  await expect(talkLine).not.toContainText('*');
  await win.screenshot({ path: info.outputPath('talk.png') });
  await dm.act({ type: 'talkEnd' });

  // the DM's log
  await page.goto(`/dm?key=${cfg.dmKey}`);
  const logLine = page.locator('.log-line', { hasText: 'I went down' }).last();
  await expect(logLine).toBeVisible();
  await expect(logLine.locator('.speech-act')).toHaveText('presses a hand to her healed side, not looking at you');
  await expect(logLine.locator('.speech-say')).toHaveText(' "...I went down."');
  await expect(logLine).not.toContainText('*');
  expect(await logLine.locator('.speech-act').evaluate(el => getComputedStyle(el).fontStyle)).toBe('italic');
  dm.close();
  expect(errors).toEqual([]);
});

test('two characters speaking at once take turns: the second bubble types only after the first (talkqueue.ts)', async ({ page }) => {
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'talkEnd' });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as unknown as { __vergeMap?: unknown }).__vergeMap);
  await page.waitForTimeout(500);
  const s = dm.state();
  const pcs = Object.values(s.scenes[s.activeScene].tokens).filter(t => t.charId && s.characters[t.charId]?.kind === 'pc' && !t.hidden).slice(0, 2);
  expect(pcs.length).toBe(2);
  const [a, b] = pcs;
  const bubbles = () => page.evaluate(() => (window as unknown as { __vergeMap?: { bubbles: () => unknown } }).__vergeMap?.bubbles() ?? []) as Promise<Rows>;
  // about 2 s of typing for the first line
  expect((await dm.act({ type: 'say', token: a.id, text: 'Hold the line, all of you, and nobody runs!' })).ok).toBe(true);
  expect((await dm.act({ type: 'say', token: b.id, text: 'Easy for you to say.' })).ok).toBe(true);
  await expect.poll(async () => (await bubbles()).some(x => x.id === a.id)).toBe(true);
  expect((await bubbles()).some(x => x.id === b.id)).toBe(false); // waiting its turn
  await expect.poll(async () => (await bubbles()).some(x => x.id === b.id), { timeout: 6000 }).toBe(true);
  expect((await bubbles()).some(x => x.id === a.id)).toBe(true); // the first stays up
  dm.close();
});
