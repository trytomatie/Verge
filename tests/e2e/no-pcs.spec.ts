// End to end: a player let in with no character to pick and no permission to create one (a new campaign has no
// PCs) is told to wait; the DM gets a notice and lets players create characters with one click.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import { dmApproveIfWaiting, joinTable } from './join.ts';
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

/** A socket for a cookie: act() sends an action and waits for its answer; state() is the latest state. */
async function socket(cookie: string) {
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
    state: async () => { for (let i = 0; i < 50 && !state; i++) await new Promise(r => setTimeout(r, 50)); return state!; },
    close: () => ws.close(),
  };
}

const dmCookie = async () => (await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];

/** A player over the API who takes `char`, so nobody else can pick it while this socket is open. */
async function holder(name: string, char: string) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name, password: cfg.password }) });
  const { id } = await r.json();
  await dmApproveIfWaiting(id);
  const s = await socket(r.headers.get('set-cookie')!.split(';')[0]);
  await s.state();
  const res = await s.act({ type: 'claim', char });
  if (!res.ok) throw new Error(`${name} could not take ${char}: ${res.error}`);
  return { id, close: s.close };
}

test('no character to pick: the player is told to wait, the DM lets players create one', async ({ page, browser }) => {
  const dm = await socket(await dmCookie());
  expect((await dm.act({ type: 'settings', patch: { allowCreate: false } })).ok).toBe(true);
  // every PC played by someone who is here: nothing left to pick
  const st = await dm.state();
  const free = Object.values(st.characters).filter(c => c.kind === 'pc' && !(c.player && st.players[c.player]?.online));
  const holders = [];
  for (const [i, c] of free.entries()) holders.push(await holder(`Holder${i}`, c.id));
  try {
    await joinTable(page, 'Lena');
    await expect(page.getByText('No character to pick yet')).toBeVisible();
    await expect(page.getByText('The DM has been told')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new character' })).toHaveCount(0);

    const dmPage = await browser.newPage();
    await dmPage.goto(`/dm?key=${cfg.dmKey}`);
    const notice = dmPage.locator('.stuck-notice');
    await expect(notice).toContainText('Waiting with no character to pick: Lena');
    await notice.screenshot({ path: 'test-results/no-pcs-notice.png' });
    // the popup sits on the map, clear of the top bar (scene select, Undo...) and the initiative rail
    const bar = (await dmPage.locator('.dmtopbar').boundingBox())!, box = (await notice.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(box.x).toBeGreaterThan(bar.x);
    // closing the popup keeps the player in the DM queue until it is solved
    const card = dmPage.locator('.stuck-card');
    await expect(card).toContainText('Lena: waiting with no character to pick');
    await expect(dmPage.getByText('Nothing waiting.')).toHaveCount(0);
    await notice.getByRole('button', { name: 'Close' }).click();
    await expect(notice).toHaveCount(0);
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Let players create characters' }).click();
    await expect(card).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create a new character' })).toBeVisible();
    await expect(page.getByText('No character to pick yet')).toHaveCount(0);
    await dmPage.close();
  } finally {
    // the holders let their PCs go (kicked: their PCs are free again), and the setting goes back
    for (const h of holders) (h.close(), await dm.act({ type: 'kick', player: h.id }));
    await dm.act({ type: 'settings', patch: { allowCreate: false } });
    dm.close();
  }
});
