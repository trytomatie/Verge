// Overview of a packed sheet: every anim side by side in one animated GIF (each at its own fps, labelled) plus
// a still PNG of all frames. For reviewing a character in one look.
//   node tools/pixellab/overview.mjs <sheet.png> <entry.json> <out prefix> [scale=3]
import fs from 'node:fs';
import sharp from 'sharp';

const [png, json, out, k = '3'] = process.argv.slice(2);
const e = JSON.parse(fs.readFileSync(json, 'utf8'));
const K = Number(k), W = e.w * K, H = e.h * K, LBL = 14, COLS = 6;
const names = Object.keys(e.anims);
const cells = {};
for (const n of names) cells[n] = await Promise.all(e.anims[n].map(([x, y]) => sharp(png).extract({ left: x, top: y, width: e.w, height: e.h }).resize(W, H, { kernel: 'nearest' }).png().toBuffer()));
const label = t => Buffer.from(`<svg width="${W}" height="${LBL}"><text x="2" y="11" font-size="11" font-family="Arial" fill="#fff">${t}</text></svg>`);
const rows = Math.ceil(names.length / COLS), CW = W + 6, CH = H + LBL + 4;
const fps = n => e.fps?.[n.split('_')[0]] || 8;
// GIF: 50 ms ticks over 2.4 s; each anim shows frame floor(t * fps) of its own strip
const TICK = 50, TICKS = 48, pages = [];
for (let i = 0; i < TICKS; i++) {
  const comp = [];
  names.forEach((n, j) => {
    const f = cells[n][Math.floor((i * TICK * fps(n)) / 1000) % cells[n].length];
    comp.push({ input: f, left: (j % COLS) * CW, top: Math.floor(j / COLS) * CH + LBL }, { input: label(n), left: (j % COLS) * CW, top: Math.floor(j / COLS) * CH });
  });
  pages.push(await sharp({ create: { width: COLS * CW, height: rows * CH, channels: 3, background: '#6b5a3e' } }).composite(comp).removeAlpha().raw().toBuffer());
}
await sharp(Buffer.concat(pages), { raw: { width: COLS * CW, height: rows * CH * TICKS, channels: 3, pageHeight: rows * CH } }).gif({ delay: TICK, loop: 0 }).toFile(`${out}-all.gif`);
// still: one row per anim, all its frames
const maxF = Math.max(...names.map(n => cells[n].length)), comp = [];
names.forEach((n, r) => { comp.push({ input: label(n), left: 0, top: r * CH }); cells[n].forEach((f, c) => comp.push({ input: f, left: c * CW, top: r * CH + LBL })); });
await sharp({ create: { width: maxF * CW, height: names.length * CH, channels: 3, background: '#6b5a3e' } }).composite(comp).png().toFile(`${out}-all.png`);
console.log('wrote', `${out}-all.gif`, `${out}-all.png`);
