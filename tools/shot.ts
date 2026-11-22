// Screenshot of the running table as the DM or a player, for checking layouts by eye.
//   node tools/shot.ts [--url http://localhost:8090] [--config verge.config.json] (--dm | --name Chris [--char Wen])
//                      [--size 1440x900] [--out shot.png] [--wait 1500] [--keys "c"] [--click "text=Start fight"]
//                      [--clip x,y,w,h] [--scale 3]   (a zoomed close-up of part of the page, for small text)
// Uses the installed Chrome (Playwright channel "chrome"); prints the PNG path.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const opt = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const cfg = JSON.parse(fs.readFileSync(path.resolve(opt('--config') || 'verge.config.json'), 'utf8'));
const base = opt('--url') || `http://localhost:${cfg.port}`;
const [w, h] = (opt('--size') || '1440x900').split('x').map(Number);
const out = path.resolve(opt('--out') || 'shot.png');

const r = argv.includes('--dm')
  ? await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })
  : await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: opt('--name') || 'Bot', password: cfg.password }) });
const cookie = r.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error(`login failed: ${r.status}`);
const [name, value] = cookie.split('=');

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: Number(opt('--scale') || 1) });
  await ctx.addCookies([{ name, value, url: base }]);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto(base);
  if (opt('--char')) await page.getByRole('button', { name: new RegExp(opt('--char')!, 'i') }).first().click().catch(() => {});
  await page.waitForTimeout(Number(opt('--wait') || 1500));
  if (opt('--click')) await page.locator(opt('--click')!).first().click();
  for (const k of (opt('--keys') || '').split('')) if (k) await page.keyboard.press(k);
  if (opt('--click') || opt('--keys')) await page.waitForTimeout(700);
  const c = opt('--clip')?.split(',').map(Number);
  await page.screenshot({ path: out, clip: c && { x: c[0], y: c[1], width: c[2], height: c[3] } });
  console.log(out);
  if (errors.length) console.log('page errors:\n  ' + errors.join('\n  '));
} finally {
  await browser.close();
}
