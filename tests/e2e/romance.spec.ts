// End to end: relationships on the DM's character card (client/src/dm/MemorySection.tsx). The DM sets an NPC's
// romance setting and likes (kept on the template's memory, shared by every copy), gives the NPC a feeling
// about a PC with the slider and sets its stage freely (the human DM is not limited); the feeling row shows
// the stage, days known and the private moment switch.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
async function dmState(): Promise<GameState> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'state') (ws.close(), res(m.s));
    });
    ws.on('error', rej);
  });
}

test('DM card: romance setting and likes of an NPC; a feeling shows its stage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState();
  const toks = Object.values(s.scenes[s.activeScene].tokens);
  const tk = toks.find(t => t.charId && s.characters[t.charId]?.libraryId && !t.hidden)!;
  const npc = s.characters[tk.charId!];
  const key = `lib:${npc.libraryId}`;
  const pc = Object.values(s.characters).find(c => c.kind === 'pc')!;
  const mem = async () => (await dmState()).memory?.[key];
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Open card' }).click();

  const sec = page.getByTestId('memory');
  await sec.scrollIntoViewIfNeeded();
  // a creature without story data keeps these fields folded away
  const add = sec.getByRole('button', { name: '+ Add story details' });
  if (await add.count()) await add.click();
  await expect(sec.getByText('Relationships', { exact: true })).toBeVisible();

  // romance setting (a select) and likes (saved when the field loses focus)
  const romance = sec.getByLabel('Romance', { exact: true });
  await expect(romance).toHaveValue('');
  await romance.selectOption('open');
  await sec.getByLabel('Likes', { exact: true }).fill('honesty, music');
  await sec.getByLabel('Dislikes', { exact: true }).click();
  await expect.poll(async () => (await mem())?.traits).toEqual({ romance: 'open', likes: 'honesty, music' });

  // a feeling about a PC: slider, then the stage line appears; the DM sets the stage freely
  await sec.getByLabel(`How ${npc.sheet.name} feels about ${pc.sheet.name}`).fill('60');
  await expect.poll(async () => (await mem())?.feelings[pc.id]?.score).toBe(60);
  const row = sec.locator(`[data-feel="${pc.id}"]`);
  const stage = row.getByLabel(`Stage with ${pc.sheet.name}`);
  await expect(stage).toHaveValue('');
  await stage.selectOption('interested');
  await expect.poll(async () => (await mem())?.feelings[pc.id]?.stage).toBe('interested');
  await expect(stage).toHaveValue('interested');
  await expect(row.getByText('known 0 days')).toBeVisible();
  await expect(row.getByRole('switch', { name: 'Private moment' })).toHaveAttribute('aria-checked', 'false');
  await expect(sec.getByText(/The AI DM is held to the limits/)).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await sec.getByText('Relationships', { exact: true }).scrollIntoViewIfNeeded();
  await sec.screenshot({ path: 'test-results/romance-card.png' });
  expect(errors).toEqual([]);
});
