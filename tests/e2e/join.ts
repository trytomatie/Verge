// Joining the e2e table as a player through the login form. A name the table already knows needs that player's
// cookie (server/lobby.ts loginPlayer): from a fresh browser context the login waits for the DM, so this helper
// lets it in over a DM socket. While the name's previous page is still connected (the last test's context
// is closing) the server answers "already at the table": it tries again for a few seconds.
import type { Page } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };

/** As the DM: lets `player` in if they are waiting in the lobby (else changes nothing). */
export async function dmApproveIfWaiting(player: string) {
  const r = await fetch(`http://localhost:${cfg.port}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return new Promise<{ ok: boolean; error?: string }>((res, rej) => {
    const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
    let asked = false;
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.t === 'state' && !asked) {
        asked = true;
        if (m.s.players[player]?.lobby !== 'waiting') return void (ws.close(), res({ ok: true }));
        ws.send(JSON.stringify({ t: 'act', id: 1, a: { type: 'approve', player } }));
      }
      if (m.t === 'res' && m.id === 1) (ws.close(), res(m));
    });
    ws.on('error', rej);
  });
}

/** The DM top bar's time ⋯ menu (client/src/dm/TimePicker.tsx): opens it and picks an entry. */
export async function timeMenu(page: Page, entry: string) {
  await page.getByRole('button', { name: 'Time options' }).click();
  await page.getByRole('menu', { name: 'Time options' }).getByRole('menuitem', { name: entry }).click();
}

/** Opens `url` (default '/'), logs in as `name` with the table password and gets let in. */
export async function joinTable(page: Page, name: string, url = '/') {
  await page.goto(url);
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Table password').fill(cfg.password);
  const until = Date.now() + 10_000;
  for (;;) {
    const answer = page.waitForResponse(r => r.url().endsWith('/api/login'));
    await page.getByRole('button', { name: /join/i }).click();
    const r = await answer;
    if (r.status() === 409 && Date.now() < until) {
      await page.waitForTimeout(200);
      continue;
    }
    if (r.status() !== 200) throw new Error(`login as ${name}: HTTP ${r.status()}`);
    break;
  }
  // the page reloads at once, so the answer's body may be gone: the player id is in the login cookie (exp.p:<id>.mac)
  let id: string | undefined;
  for (let i = 0; i < 20 && !id; i++) {
    const c = (await page.context().cookies()).find(x => x.name === 'verge');
    id = c?.value.split('.')[1]?.match(/^p:(.+)$/)?.[1];
    if (!id) await page.waitForTimeout(100);
  }
  if (!id) throw new Error(`login as ${name}: no cookie`);
  const ok = await dmApproveIfWaiting(id);
  if (!ok.ok) throw new Error(`could not let ${name} in: ${ok.error}`);
}
