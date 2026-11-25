// End to end: the DM's Notes tab. Note topics: the DM adds one, writes in it, marks it resolved with the
// switch and deletes it (two clicks); each change lands in the state's DM-only topics.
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

/** Runs one action as the DM over its own socket. */
async function dmAct(a: Record<string, unknown>) {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise<void>((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'act', id: 1, a })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'res' && m.id === 1) (ws.close(), res());
    });
    ws.on('error', rej);
  });
}

test('DM notes: rulings show newest first and can be deleted', async ({ page }) => {
  // earlier specs may have saved rulings (a ruled gambit or cast note): start from none
  for (const r of (await dmState()).rulings || []) await dmAct({ type: 'rulingRemove', id: r.id });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const box = page.getByTestId('rulings');
  await expect(box.getByText('No rulings yet.', { exact: false })).toBeVisible();
  await dmAct({ type: 'ruling', text: 'climbing the tavern wall: Athletics DC 12' });
  await dmAct({ type: 'ruling', text: 'oil and a torch: 2d6 fire' });
  await expect(box.locator('[data-ruling]')).toHaveCount(2);
  await expect(box.locator('[data-ruling]').first()).toContainText('oil and a torch');
  await box.locator('[data-ruling]').first().getByRole('button', { name: 'Delete ruling' }).click();
  await expect.poll(async () => (await dmState()).rulings?.map(r => r.text)).toEqual(['climbing the tavern wall: Athletics DC 12']);
  await expect(box.locator('[data-ruling]')).toHaveCount(1);
});

test('DM notes: topics are added, written, resolved and deleted', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const box = page.getByTestId('note-topics');
  await box.getByLabel('New topic, e.g. The mayor\'s secret').fill('The mayor\'s secret');
  await box.getByRole('button', { name: 'Add topic' }).click();
  await expect.poll(async () => (await dmState()).topics?.map(x => x.title)).toEqual(['The mayor\'s secret']);
  const row = box.locator('[data-topic]').first();
  await row.locator('summary').click();
  await row.getByLabel('Topic notes').fill('He sold the well to the cult.');
  await row.getByLabel('Topic title').click(); // blur saves
  await expect.poll(async () => (await dmState()).topics?.[0].text).toBe('He sold the well to the cult.');
  const sw = row.getByRole('switch', { name: 'Resolved' });
  await sw.click();
  await expect.poll(async () => (await dmState()).topics?.[0].closed).toBe(true);
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await row.getByRole('button', { name: 'Delete' }).click();
  await row.getByRole('button', { name: 'Delete for good?' }).click();
  await expect.poll(async () => (await dmState()).topics?.length ?? 0).toBe(0);
  expect(errors).toEqual([]);
});
