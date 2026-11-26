// The scene editor as a dialog: a picture's file name becomes a clean scene name, Create stays in view on a laptop
// screen, the grid set-up leads with "Drag one square". Notes boxes have a label and say "Saved".
import { expect, test } from '@playwright/test';
import cfg from './test-config.json' with { type: 'json' };

// a 2 x 2 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==', 'base64');

test('new scene: clean name from the file, Create in view at 1366 x 768, Drag one square first', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.locator('.dmtabs-strip [data-tab="scenes"]').click();
  await page.getByRole('button', { name: '+ New scene' }).click();
  const ed = page.locator('.scened');
  await expect(ed).toBeVisible();
  await expect(ed.getByText('Pick a map picture first.')).toBeVisible();
  await ed.locator('input[type=file]').setInputFiles({ name: '2 Guild Hall 0d2dbcdf.png', mimeType: 'image/png', buffer: PNG });
  await expect(ed.getByLabel('Name', { exact: true })).toHaveValue('Guild Hall');
  await expect(ed.getByRole('button', { name: 'Create scene' })).toBeInViewport();
  await expect(ed.getByRole('button', { name: 'Create scene' })).toBeEnabled();
  // the drag helper comes before the pixel fields
  const drag = (await ed.getByRole('button', { name: 'Drag one square' }).boundingBox())!;
  const size = (await ed.getByText('Square size (px)').boundingBox())!;
  expect(drag.y).toBeLessThan(size.y);
  await expect(ed.getByText('Or type the numbers (pixels):')).toBeVisible();
  await ed.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(ed).toHaveCount(0);
});

test('scene notes: a label, a placeholder and "Saved" after the save', async ({ page }) => {
  await page.goto(`/dm?key=${cfg.dmKey}`);
  await page.locator('.dmtabs-strip [data-tab="scenes"]').click();
  await page.locator('.dm-tabbody .chip').filter({ hasText: /Rat Cellar/ }).first().click();
  const notes = page.getByRole('textbox', { name: 'Scene notes' });
  await expect(notes).toHaveAttribute('placeholder', /Only you see this/);
  const before = await notes.inputValue();
  await notes.fill(`${before} (checked)`);
  await notes.blur();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' }).first()).toBeVisible();
  await notes.fill(before);
  await notes.blur();
});
