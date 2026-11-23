// End to end: the DM allows character creation; a player creates a level-1 fighter through every step,
// the DM grants two levels, and the player levels up to 2 and then 3 (picking the subclass).
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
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

test('a player creates a fighter, then levels up to 2 and 3', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  expect((await dm.act({ type: 'settings', patch: { allowCreate: true } })).ok).toBe(true);

  await page.goto('/');
  await page.getByLabel('Your name').fill('Nora');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  await page.getByRole('button', { name: 'Create a new character' }).click();
  const cc = page.locator('.cc');
  const pick = (name: string | RegExp) => cc.getByRole('button', { name, exact: typeof name === 'string' }).first().click();

  // tooltips: hover shows the race's numbers and traits (in <body>, not inside the scroll box); focus works too
  await cc.getByRole('button', { name: 'Dwarf', exact: true }).hover();
  await expect(page.locator('body > .pixeltip')).toContainText('CON +2');
  await expect(page.locator('body > .pixeltip')).toContainText('Stonecunning');
  await cc.getByRole('button', { name: 'Elf', exact: true }).focus();
  await expect(page.locator('body > .pixeltip')).toContainText('Trance');
  // a list's tooltip goes past the details, never over the picks it describes (playtest 1)
  const tipAt = (await page.locator('body > .pixeltip').boundingBox())!, detail = (await cc.locator('.cc-detail').first().boundingBox())!;
  expect(tipAt.x).toBeGreaterThanOrEqual(detail.x + detail.width);

  // race: human (+1 everywhere), one extra language
  await pick('Human');
  await pick('Elvish');
  await pick('Next');
  // class: fighter; its suggested build fills in Defense and two skills
  await pick(/^Fighter d10/);
  for (const name of ['Defense', 'Perception', 'Survival']) await expect(cc.getByRole('button', { name, exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
  await pick('Next');
  // background: soldier with a gaming set
  await pick('Soldier');
  await pick('Dice set');
  await pick('Next');
  // abilities: the standard array
  await pick('Standard array');
  const values = ['15', '13', '14', '8', '12', '10'];
  for (let i = 0; i < 6; i++) await cc.locator('.cc-abil select').nth(i).selectOption(values[i]);
  await pick('Next');
  await expect(cc.getByText('No spells to choose at this level.')).toBeVisible();
  await pick('Next');
  await cc.locator('.cc-name').fill('Nora Vex');
  await pick('Next');
  await expect(cc.getByText('Ready.')).toBeVisible();
  await pick('Create');
  await expect(page.locator('.cc')).toHaveCount(0);

  await expect.poll(() => Object.values(dm.state().characters).find(c => c.sheet.name === 'Nora Vex')?.sheet.cls).toBe('Fighter 1');
  const nora = Object.values(dm.state().characters).find(c => c.sheet.name === 'Nora Vex')!;
  expect(nora.sheet.abilities).toEqual({ str: 16, dex: 14, con: 15, int: 9, wis: 13, cha: 11 });
  expect(nora.sheet.hp.max).toBe(12);
  expect(nora.player).toBeTruthy();

  // the DM grants two levels; the player takes them one by one
  expect((await dm.act({ type: 'grantLevel', char: nora.id, n: 2 })).ok).toBe(true);
  await page.getByRole('button', { name: 'Level up ready' }).click();
  await page.locator('.cc').getByRole('button', { name: /Take the average/ }).click();
  await page.locator('.cc').getByRole('button', { name: 'Level up', exact: true }).click();
  await expect.poll(() => dm.state().characters[nora.id].sheet.level).toBe(2);
  expect(dm.state().characters[nora.id].sheet.hp.max).toBe(12 + 8);

  await page.getByRole('button', { name: 'Level up ready' }).click();
  await page.locator('.cc').getByRole('button', { name: 'Champion', exact: true }).click();
  await page.locator('.cc').getByRole('button', { name: /^Roll d10/ }).click();
  await page.locator('.cc').getByRole('button', { name: 'Level up', exact: true }).click();
  await expect.poll(() => dm.state().characters[nora.id].sheet.cls).toBe('Fighter 3 (Champion)');
  expect(dm.state().characters[nora.id].levelUps).toBeUndefined();
  await expect(page.getByRole('button', { name: 'Level up ready' })).toHaveCount(0);
  dm.close();
  expect(errors).toEqual([]);
});
