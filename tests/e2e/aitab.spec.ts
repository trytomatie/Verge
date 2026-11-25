// End to end: the helpers on the DM's AI tab. The pace readout: time since the last fight, NPC talk and
// discovery; a quest added shows as a discovery just now.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };

const base = `http://localhost:${cfg.port}`;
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

test('AI tab: the player hints switch is on by default and turns off', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  const sw = page.getByTestId('player-hints').getByRole('switch', { name: 'Tell the AI DM what each player enjoys' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click(); // back on for the other tests
  await expect(sw).toHaveAttribute('aria-checked', 'true');
});

test('AI tab: the pace readout shows the last discovery', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  const pace = page.getByTestId('pace');
  await expect(pace.getByText('Pace', { exact: true })).toBeVisible();
  await expect(pace.getByText('Last discovery')).toBeVisible();
  await dmAct({ type: 'questAdd', title: 'Rats in the cellar' });
  await expect(pace.locator('.row', { hasText: 'Last discovery' })).toContainText('just now');
});
