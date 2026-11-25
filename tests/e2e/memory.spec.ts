// End to end: the Memory section of the DM's character card. The DM adds a fact, pins it with the switch,
// edits it by clicking the text, sets a feeling about another PC (slider + label) and the summary, then
// deletes the fact; each change lands in the state's DM-only memory.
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
const wenOf = (s: GameState) => Object.values(s.characters).find(c => c.sheet.name.startsWith('Wen'))!;

test('DM card: Memory section adds, pins, edits and deletes facts; feelings and summary', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s = await dmState();
  const wen = wenOf(s);
  const other = Object.values(s.characters).find(c => c.kind === 'pc' && c.id !== wen.id)!;
  const mem = async () => (await dmState()).memory?.[wen.id];
  const tk = Object.values(s.scenes[s.activeScene].tokens).find(t => t.charId === wen.id)!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Open card' }).click();

  const sec = page.getByTestId('memory');
  await sec.scrollIntoViewIfNeeded();
  await expect(sec.getByText('Memory', { exact: true })).toBeVisible();
  await expect(sec.getByText('Nothing yet.')).toBeVisible();

  // add a fact
  await sec.getByLabel('Something they will remember').fill(`Kissed ${other.sheet.name} at the harvest fire`);
  await sec.getByRole('button', { name: 'Add' }).click();
  await expect.poll(async () => (await mem())?.facts.map(f => f.text)).toEqual([`Kissed ${other.sheet.name} at the harvest fire`]);
  const row = sec.locator('.mem-fact').first();

  // pin it with the switch (a switch, not a button)
  const pin = row.getByRole('switch', { name: 'Pinned' });
  await expect(pin).toHaveAttribute('aria-checked', 'false');
  await pin.click();
  await expect.poll(async () => (await mem())?.facts[0].pin).toBe(true);
  await expect(pin).toHaveAttribute('aria-checked', 'true');

  // edit by clicking the text
  await row.locator('.mem-text').click();
  const edit = row.getByLabel('Click to edit');
  await edit.fill('Kissed at the harvest fire, then ran');
  await edit.press('Enter');
  await expect.poll(async () => (await mem())?.facts[0].text).toBe('Kissed at the harvest fire, then ran');
  // Esc leaves it as it was
  await row.locator('.mem-text').click();
  await row.getByLabel('Click to edit').fill('nope');
  await row.getByLabel('Click to edit').press('Escape');
  await expect(row.locator('.mem-text')).toContainText('Kissed at the harvest fire, then ran');

  // a feeling about another PC: slider and label
  await sec.getByLabel(`How ${wen.sheet.name} feels about ${other.sheet.name}`).fill('40');
  await sec.getByLabel(`Label for ${other.sheet.name}`).fill('romance');
  await expect.poll(async () => (await mem())?.feelings[other.id]).toMatchObject({ score: 40, label: 'romance' }); // (+ since / visits: shared/romance.ts)
  await expect(sec.locator('.mem-score.pos').first()).toHaveText('+40');

  // the summary is saved when the field loses focus
  await sec.getByPlaceholder('A short summary').fill(`Sweet on ${other.sheet.name}, won't admit it`);
  await sec.getByLabel('Something they will remember').click();
  await expect.poll(async () => (await mem())?.summary).toBe(`Sweet on ${other.sheet.name}, won't admit it`);
  await sec.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/memory-card.png' });

  // delete the fact; clear the feeling
  await row.getByRole('button', { name: 'Delete this fact' }).click();
  await expect.poll(async () => (await mem())?.facts.length).toBe(0);
  await sec.getByRole('button', { name: `Clear the feeling about ${other.sheet.name}` }).click();
  await expect.poll(async () => (await mem())?.feelings).toEqual({});
  expect(errors).toEqual([]);
});
