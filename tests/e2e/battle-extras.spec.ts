// End to end: battle extras. A player plays Brother Ostric; in a fight the AI DM hands them Zib too
// (assign_battle over MCP). The player screen shows both PCs, switches to Zib on Zib's turn, the player
// uses Dodge from Zib's bar; when the fight ends Zib goes back to the AI DM and the switch row is gone.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

/** A DM socket: act() sends an action and waits for its answer; state() is the latest state. */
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
const turnOf = (s: GameState) => {
  const cb = s.combat;
  const tk = cb && s.scenes[s.activeScene]?.tokens[cb.order[cb.turn]?.tokenId];
  return tk?.charId;
};

test('a battle extra: the player gets its turn, acts with its bar, and it goes back when the fight ends', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'full', playersRollInit: false, prep: false } })).ok).toBe(true);
  const ai = new Client({ name: 'e2e', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await ai.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;

  await page.goto('/');
  await page.getByLabel('Your name').fill('Ula');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: /Brother Ostric/ }).click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  expect(await call('assign_battle', { char: 'Zib', player: 'Ula' })).toMatch(/Only during a fight/);
  expect(await call('start_combat', { tokens: ['Brother Ostric', 'Zib'] })).not.toMatch(/Refused/);
  expect(await call('assign_battle', { char: 'Zib', player: 'Ula' })).toMatch(/Ula also plays Zib in this fight/);

  const pcs = page.getByRole('group', { name: 'Your characters' });
  await expect(pcs.getByRole('button')).toHaveCount(2);
  await expect(pcs.getByRole('button', { name: /Zib/ })).toHaveAttribute('title', 'Zib: yours for this fight');

  // Zib's turn: the screen switches to Zib by itself
  await expect.poll(async () => {
    if (turnOf(dm.state()) !== 'zib') await dm.act({ type: 'nextTurn' });
    return turnOf(dm.state());
  }, { timeout: 10_000 }).toBe('zib');
  await expect(pcs.getByRole('button', { name: /Zib/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Zib · / })).toBeVisible(); // the bar's portrait
  await page.screenshot({ path: 'test-results/battle-extras-player.png' });

  await page.getByRole('tab', { name: 'Actions', exact: true }).click();
  await page.locator('[data-slot][aria-label="Dodge"]').click();
  await expect.poll(() => dm.state().characters.zib.conditions.includes('dodging')).toBe(true);

  // the player may look at their own PC meanwhile
  await pcs.getByRole('button', { name: /Brother Ostric/ }).click();
  await expect(page.getByRole('button', { name: /^Brother Ostric · / })).toBeVisible();

  expect(await call('end_combat')).toMatch(/Zib goes back from Ula to the AI DM/);
  await expect(pcs).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Brother Ostric · / })).toBeVisible();
  expect(dm.state().combat).toBeNull();
  expect(errors).toEqual([]);
  await ai.close();
  dm.close();
});
