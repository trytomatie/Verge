// End to end: the DM opens a PC's bag and paper doll from the token's right-click menu ("Inventory..."),
// takes a worn item off by right-clicking its slot, and closes the window with Esc.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;
async function dmSocket<T>(onOpen: (ws: WebSocket) => void, done: (m: any) => T | undefined): Promise<T> {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => onOpen(ws));
    ws.on('message', raw => {
      const v = done(JSON.parse(String(raw)));
      if (v !== undefined) (ws.close(), res(v));
    });
    ws.on('error', rej);
  });
}
const dmState = () => dmSocket<GameState>(() => {}, m => (m.t === 'state' ? m.s : undefined));
const dmAct = (a: Record<string, unknown>) => dmSocket<{ ok: boolean }>(ws => ws.send(JSON.stringify({ t: 'act', id: 1, a })), m => (m.t === 'res' && m.id === 1 ? m : undefined));
const wenOf = (s: GameState) => Object.values(s.characters).find(c => c.sheet.name.startsWith('Wen'))!;

test("DM: Inventory... from the token menu shows the PC's bag and doll; right-click a worn slot takes it off", async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  const s0 = await dmState(), wen = wenOf(s0);
  const tk = Object.values(s0.scenes[s0.activeScene].tokens).find(t => t.charId === wen.id)!;
  const at = await page.evaluate(([x, y]) => (window as any).__vergeMap.square(x, y), [Math.round(tk.x), Math.round(tk.y)]);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Inventory...' }).click();

  const dlg = page.getByRole('dialog', { name: /Inventory: Wen/ });
  await expect(dlg).toBeVisible();
  const worn = dlg.locator('.eqslot:not(.ghost)').first();
  const label = (await worn.getAttribute('aria-label'))!;
  const item = label.slice(label.indexOf(': ') + 2);
  await page.screenshot({ path: 'test-results/dm-inventory.png' });
  const wears = (s: GameState) => Object.values(wenOf(s).sheet.equip || {}).some(n => n && item.startsWith(n.split(' (')[0]));
  // the doll may only be guessed so far (no sheet.equip yet): the slot's item is shown either way
  await worn.click({ button: 'right' });
  await expect.poll(async () => wears(await dmState())).toBe(false);
  await expect(dlg.getByLabel(label, { exact: true })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  const line = wenOf(await dmState()).sheet.inventory.find(l => l.startsWith(item));
  if (line) expect((await dmAct({ type: 'equip', char: wen.id, item: line })).ok).toBe(true); // put it back for later tests
  expect(errors).toEqual([]);
});
