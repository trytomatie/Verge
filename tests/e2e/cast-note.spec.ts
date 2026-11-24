// End to end: a player casts Minor Illusion; the bar asks what the illusion looks or sounds like (Esc cancels
// without casting, an empty box can't be sent); the note shows in the DM's queue and log, the DM rules on it.
import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import cfg from './test-config.json' with { type: 'json' };
import type { GameState } from '../../shared/types.ts';

const base = `http://localhost:${cfg.port}`;

async function dmSocket() {
  const r = await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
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
    state: () => state!,
    close: () => ws.close(),
  };
}

test('cast note: the player says what Minor Illusion makes, the DM sees it in the queue and the log', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dm = await dmSocket();
  await dm.act({ type: 'endCombat' }); // a fight left over from another spec
  expect((await dm.act({ type: 'settings', patch: { aiRole: 'off', prep: false } })).ok).toBe(true);
  expect((await dm.act({ type: 'grantSpell', char: 'mop', spell: 'minor illusion', per: 0 })).ok).toBe(true);
  const queued = () => dm.state().queue.filter(q => q.kind === 'cast').length;
  const before = queued();

  await page.goto('/');
  await page.getByLabel('Your name').fill('Ivy');
  await page.getByLabel('Table password').fill(cfg.password);
  await page.getByRole('button', { name: /join/i }).click();
  const claim = page.getByRole('button', { name: /Mop Grubb.*(free|AI|take over)/ });
  await expect(claim.or(page.locator('[data-slot="0"]'))).toBeVisible();
  if (await claim.isVisible()) await claim.click();
  await expect(page.locator('[data-slot="0"]')).toBeVisible();

  const spell = page.locator('[data-slot][aria-label="Minor Illusion"]').first();
  await page.getByRole('tab', { name: 'Actions', exact: true }).click();
  await expect(spell).toBeVisible();

  // Esc cancels: nothing cast
  await spell.click();
  const box = page.getByRole('form', { name: 'Minor Illusion' });
  const field = box.getByLabel('What does the illusion look or sound like?');
  await expect(field).toBeFocused();
  await expect(box.getByRole('button', { name: 'Cast' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);

  // typed and Enter: cast, with the note
  await spell.click();
  await field.fill('A <i>barking</i> dog behind the door');
  await page.screenshot({ path: 'test-results/cast-note-box.png' });
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(queued).toBe(before + 1);
  expect(dm.state().log.some(e => e.key === 'log.castNote' && e.params?.text === 'A <i>barking</i> dog behind the door')).toBe(true);
  await expect(page.locator('.gambit.wait', { hasText: 'barking' })).toBeVisible(); // the player waits for the ruling

  // the DM's screen: the queue card and the log line, as plain text
  const ctx = await browser.newContext();
  const dmPage = await ctx.newPage();
  dmPage.on('pageerror', e => errors.push(e.message));
  await dmPage.goto(`/dm?key=${cfg.dmKey}`);
  const card = dmPage.locator('.card', { hasText: 'Mop Grubb: Minor Illusion: A <i>barking</i> dog behind the door' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('spell');
  await expect(dmPage.locator('i', { hasText: 'barking' })).toHaveCount(0); // never rendered as markup
  await expect(dmPage.getByText(/says what Minor Illusion does: A <i>barking<\/i> dog behind the door/).last()).toBeAttached(); // the log line
  await dmPage.screenshot({ path: 'test-results/cast-note-dm.png' });
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect.poll(queued).toBe(before);
  await expect(page.locator('.gambit.wait', { hasText: 'barking' })).toHaveCount(0);

  await ctx.close();
  dm.close();
  expect(errors).toEqual([]);
});
