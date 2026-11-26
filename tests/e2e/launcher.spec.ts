// The Windows app's launcher (client/launcher.html) with a stand-in for window.verge (desktop/preload.ts): New
// campaign from an empty list, the picked campaign, the scroll hint, Advanced (port, folders) opening after a port
// error, and the data folder path wrapping only at its backslashes.
import { expect, test, type Page } from '@playwright/test';

type Camp = { id: string; name: string };

/** Loads the launcher with a fake bridge; calls land in window.__calls. */
async function open(page: Page, campaigns: Camp[], startCode?: 'port') {
  await page.addInitScript(([list, code]) => {
    const w = window as unknown as Record<string, unknown>;
    const camps = list as Camp[];
    const calls: unknown[][] = [];
    w.__calls = calls;
    w.verge = {
      info: async () => ({ lang: 'en', campaigns: camps, active: camps[0]?.id || '', port: 8090, mode: 'off', dataDir: 'C:\\Users\\Someone\\AppData\\Roaming\\VergeDataFolderWithALongName', configFile: '' }),
      start: async (...a: unknown[]) => (calls.push(['start', ...a]), code ? { ok: false, title: 'Port 8090 is in use', error: 'Another program uses port 8090.', code } : { ok: true, url: 'http://localhost:8090' }),
      create: async (name: string) => {
        calls.push(['create', name]);
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        camps.push({ id, name });
        camps.sort((a, b) => a.id.localeCompare(b.id));
        return { ok: true, id };
      },
      open: async (what: string) => void calls.push(['open', what]),
      quit: async () => void calls.push(['quit']),
    };
  }, [campaigns, startCode] as const);
  await page.goto('/launcher.html');
}

test('an empty list offers New campaign; Create picks the new campaign and Start uses it', async ({ page }) => {
  await open(page, []);
  await expect(page.getByText('No campaigns yet. Name your first one to begin.')).toBeVisible();
  const name = page.getByLabel('Name of the new campaign');
  await expect(name).toBeFocused();
  await expect(page.getByRole('button', { name: 'Start table' })).toBeDisabled();
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('alert')).toHaveText('Give the campaign a name.');
  await name.fill('The Sunken Keep');
  await page.getByRole('button', { name: 'Create' }).click();
  const chip = page.getByRole('radio', { name: 'The Sunken Keep' });
  await expect(chip).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Start table' }).click();
  expect(await page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls)).toContainEqual(['start', 'the-sunken-keep', 8090, false]);
});

test('the port sits under Advanced, which opens itself after a port error; one data folder button', async ({ page }) => {
  await open(page, [{ id: 'a', name: 'Alpha' }], 'port');
  const port = page.getByRole('spinbutton');
  await expect(port).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open data folder' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open saves folder' })).toBeHidden();
  // the path wraps only at a backslash
  expect(await page.locator('.launcher-where wbr').count()).toBeGreaterThan(3);
  await page.getByRole('button', { name: 'Start table' }).click();
  await expect(page.getByText('Port 8090 is in use')).toBeVisible();
  await expect(port).toBeVisible();
  await expect(port).toBeFocused();
  await page.getByRole('button', { name: 'Open saves folder' }).click();
  expect(await page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls)).toContainEqual(['open', 'saves']);
});

test('a long list: the picked campaign is marked, "More below" shows until the end, no chip is squashed', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 720 });
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `c${String(i).padStart(2, '0')}`, name: `My campaign number ${i}` }));
  await open(page, many);
  await expect(page.getByRole('radio', { name: 'My campaign number 0' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('More below')).toBeVisible();
  for (const b of await page.getByRole('radio').all()) expect((await b.boundingBox())?.height || 0).toBeGreaterThanOrEqual(30);
  await page.getByRole('radio', { name: 'My campaign number 3' }).click();
  await expect(page.getByRole('radio', { name: 'My campaign number 3' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'My campaign number 0' })).toHaveAttribute('aria-checked', 'false');
  await page.locator('.launcher-list').evaluate(e => e.scrollTo(0, e.scrollHeight));
  await expect(page.getByText('More below')).toBeHidden();
  // New campaign with a list: a button first, the field after a click
  await page.getByRole('button', { name: '+ New campaign...' }).click();
  await expect(page.getByLabel('Name of the new campaign')).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Name of the new campaign')).toBeHidden();
});
