// End to end: fight difficulty on the DM screen. The DM picks Hard in Table rules, starts a fight against two
// kobolds, sees the rating tag on the initiative panel (Trivial, with the numbers in its tooltip) and scales the
// fight: kobolds from the library join until the tag reads on target.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';
import { rateTable } from '../../shared/difficulty.ts';
import { isBlocked } from '../../shared/collision.ts';

const base = `http://localhost:${cfg.port}`;
const SHOT = 'C:\\Users\\Chris\\AppData\\Local\\Temp\\claude\\5ae0eb266b172ca3\\1a2bac78-0d77-4a91-9b5e-c1c9b6017b17\\scratchpad\\difficulty-tag.png';

async function socket(path: string) {
  const r = await fetch(`${base}${path}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const ws = new WebSocket(`ws://localhost:${cfg.port}/ws`, { headers: { cookie } });
  let state: GameState | undefined;
  let n = 0;
  const waits = new Map<number, (v: { ok: boolean; error?: string; data?: any }) => void>();
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') waits.get(m.id)?.(m);
  });
  await new Promise(res => ws.on('open', res));
  return {
    act: (a: Record<string, unknown>) => new Promise<{ ok: boolean; error?: string; data?: any }>(res => { const id = ++n; waits.set(id, res); ws.send(JSON.stringify({ t: 'act', id, a })); }),
    state: () => state!,
    close: () => ws.close(),
  };
}
const sceneOf = (s: GameState) => s.scenes[s.activeScene];

test('difficulty: the DM sets Hard, starts a fight, sees the rating tag and scales the fight to it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await socket(`/dm?key=${cfg.dmKey}`);
  await expect.poll(() => !!dm.state()).toBe(true);
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false, difficulty: 'normal' } });
  const id = dm.state().activeScene;
  if (sceneOf(dm.state()).grid.feet === 1) await dm.act({ type: 'sceneUpdate', id, fine: false });
  // the seed's creatures have no CR: give the kobold one and a kind; a brute of the same kind to scale with
  const kob = dm.state().library['kobold-crumb-thief'];
  await dm.act({ type: 'libraryUpdate', id: kob.id, npc: { ...kob, cr: '1/8', type: 'humanoid (kobold)' } });
  if (!Object.values(dm.state().library).some(t => t.sheet.name === 'Kobold Brute'))
    await dm.act({ type: 'libraryAdd', npc: { ...kob, id: undefined, cr: '1', type: 'humanoid (kobold)', sheet: { ...kob.sheet, name: 'Kobold Brute' } } });
  // only two kobolds as enemies in the fight: the others hide meanwhile (later specs need them back)
  const st = () => dm.state(), sc = () => sceneOf(st());
  const had = new Set(Object.keys(sc().tokens)), hid: string[] = [];
  for (const t of Object.values(sc().tokens)) {
    const c = t.charId ? st().characters[t.charId] : undefined;
    if (c?.kind === 'npc' && c.side === 'enemy' && !t.hidden) {
      await dm.act({ type: 'updateToken', token: t.id, hidden: true });
      hid.push(t.id);
    }
  }
  const free = (x: number, y: number) => !isBlocked(sc(), x, y) && !Object.values(sc().tokens).some(t => x < t.x + t.size && t.x <= x && y < t.y + t.size && t.y <= y);
  let placed = 0;
  for (let y = 2; y < sc().grid.rows && placed < 2; y++) for (let x = sc().grid.cols - 4; x < sc().grid.cols - 1 && placed < 2; x++) {
    if (!free(x, y)) continue;
    await dm.act({ type: 'placeToken', libraryId: kob.id, x, y });
    placed++;
  }

  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.waitForFunction(() => !!(window as any).__vergeMap);
  // Table rules: Difficulty -> Hard
  await page.getByRole('button', { name: 'settings' }).click();
  const pick = page.getByLabel('Difficulty');
  await expect(pick).toHaveValue('normal');
  await pick.selectOption('hard');
  await expect.poll(() => st().settings.difficulty).toBe('hard');

  // start the fight from the initiative panel: the tag rates it
  await page.locator('button.chip', { hasText: 'Start fight' }).click();
  await expect.poll(() => !!st().combat).toBe(true);
  const r = rateTable(st())!;
  expect(r.verdict).toBe('below');
  const tag = page.locator('.diff-tag');
  await expect(tag).toBeVisible();
  await expect(tag).toHaveAttribute('data-verdict', 'below');
  await expect(tag).toHaveText(r.a.rating[0].toUpperCase() + r.a.rating.slice(1));
  await expect(tag).toHaveAttribute('title', `${r.a.adjusted} adjusted XP against ${r.party} heroes. Hard wants ${r.target.lo} to ${r.target.hi}.`);
  const scale = page.getByRole('button', { name: 'Scale to Hard' });
  await expect(scale).toBeVisible();
  await page.locator('.diff').locator('xpath=ancestor::div[contains(@class,"win")][1]').screenshot({ path: SHOT });

  // scale it: kobolds join the fight and the tag reads on target, the button goes
  const order = st().combat!.order.length;
  await scale.click();
  await expect(tag).toHaveAttribute('data-verdict', 'on');
  await expect(scale).toHaveCount(0);
  expect(st().combat!.order.length).toBeGreaterThan(order);
  expect(rateTable(st())!.verdict).toBe('on');
  await page.locator('.diff').locator('xpath=ancestor::div[contains(@class,"win")][1]').screenshot({ path: SHOT.replace('.png', '-scaled.png') });

  // leave the table as it was: our kobolds go, the hidden enemies come back
  await dm.act({ type: 'endCombat' });
  await dm.act({ type: 'settings', patch: { difficulty: 'normal' } });
  for (const tid of Object.keys(sc().tokens)) if (!had.has(tid)) await dm.act({ type: 'removeToken', token: tid });
  for (const tid of hid) await dm.act({ type: 'updateToken', token: tid, hidden: false });
  dm.close();
  expect(errors).toEqual([]);
});
