// End to end: with approval on, a player who closes the browser while waiting takes the DM's "wants to join"
// popup along; trying again from a new browser shows one popup, and Let in admits that browser.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;

async function dmAct(a: Record<string, unknown>) {
  const cookie = (await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  await new Promise(res => ws.on('open', res));
  const r = await new Promise<{ ok: boolean }>(res => {
    ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'res' && m.id === 1) res(m); });
    ws.send(JSON.stringify({ t: 'act', id: 1, a }));
  });
  ws.close();
  return r;
}

test('a closed waiting browser takes its join popup along; the new one is let in', async ({ page, browser }) => {
  expect((await dmAct({ type: 'settings', patch: { approval: true } })).ok).toBe(true);
  try {
    await page.goto(`/dm?key=${cfg.dmKey}`);
    const toast = page.locator('.join-toast:not(.stuck-notice)');
    const ask = async () => {
      const ctx = await browser.newContext();
      const p = await ctx.newPage();
      await p.goto('/');
      await p.getByLabel('Your name').fill('Stale Sam');
      await p.getByLabel('Table password').fill(cfg.password);
      await p.getByRole('button', { name: /join/i }).click();
      await expect(p.getByText('Waiting for the DM')).toBeVisible();
      return { ctx, p };
    };
    const first = await ask();
    await expect(toast).toContainText('Stale Sam wants to join');
    await first.ctx.close(); // the browser goes away
    await expect(toast).toHaveCount(0);
    const second = await ask();
    await expect(toast).toHaveCount(1);
    await toast.getByRole('button', { name: 'Let in', exact: true }).click();
    await expect(second.p.getByText('Waiting for the DM')).toHaveCount(0);
    await second.ctx.close();
  } finally {
    await dmAct({ type: 'settings', patch: { approval: false } });
  }
});
