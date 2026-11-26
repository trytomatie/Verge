// Pack PixelLab animation frames (<animsDir>/<name>_<south|east|north>/fNN.png) into a Verge sprite sheet:
// one row per Verge anim (idle_down, walk_right, atk_up, cast, wave...), one cell per frame, left = right mirrored.
// Each set stands on its own ground line (lowest opaque row over its frames) and the canvas centre; down/up sets
// are re-centred per frame on the head (top of the figure), so a run does not wobble sideways.
// Writes <out>.png, <out>.json (index.json entry with fps per anim) and <out>-preview/<anim>.gif.
// usage: node pack.mjs <animsDir> <out> <id> <name>
import sharp from 'sharp';
import fs from 'node:fs';
const [dir, out, id, name] = process.argv.slice(2);
const DIRS = { south: 'down', north: 'up', east: 'right' };
const FPS = { idle: 6, walk: 10, run: 12, atk: 12, shoot: 12, cast: 10, wave: 8, laugh: 8, angry: 8, cheer: 8, sit: 1 };
const STILL = ['sit']; // a pose: only the animation's last frame goes on the sheet (sitting = settled on the bench)
const ONE_DIR = ['cast', 'wave', 'laugh', 'angry', 'cheer', 'sit_down', 'sit_up', 'sit_right', 'sit_left']; // Verge plays these unrotated (south)
const load = async f => { const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { p: data, w: info.width, h: info.height }; };
const sets = []; // { anim, frames: [{p,w,h,dx}], ground, cx }
for (const sub of fs.readdirSync(dir)) {
  const m = sub.match(/^([a-z]+)_(south|east|north)$/); if (!m || !FPS[m[1]]) continue;
  const [, base, d] = m;
  if (ONE_DIR.includes(base) && d !== 'south') continue;
  const files = fs.readdirSync(`${dir}/${sub}`).filter(f => /^f\d+\.png$/.test(f)).sort();
  const frames = await Promise.all(files.map(f => load(`${dir}/${sub}/${f}`)));
  let ground = 0;
  for (const f of frames) for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) if (f.p[(y * f.w + x) * 4 + 3] > 0) ground = Math.max(ground, y);
  // head x per frame: centroid of the top 12 opaque rows
  const headX = f => { let top = -1, sx = 0, n = 0; for (let y = 0; y < f.h && (top < 0 || y < top + 12); y++) for (let x = 0; x < f.w; x++) if (f.p[(y * f.w + x) * 4 + 3] > 0) { if (top < 0) top = y; sx += x; n++; } return n ? sx / n : f.w / 2; };
  const hx = frames.map(headX), med = [...hx].sort((a, b) => a - b)[hx.length >> 1];
  // only walk / run (feet keep moving anyway) are steadied on the head; actions keep PixelLab's own placement,
  // or a leaning cast would slide the planted feet
  frames.forEach((f, i) => { f.dx = d === 'east' || !['walk', 'run'].includes(base) ? 0 : Math.round(med - hx[i]); });
  const anim = ONE_DIR.includes(base) ? base : `${base}_${DIRS[d]}`;
  sets.push({ anim, base, frames, ground, cx: frames[0].w / 2 });
}
// cell size: widest reach from the centre and tallest figure over every frame
let half = 0, tall = 0;
for (const s of sets) for (const f of s.frames) for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) if (f.p[(y * f.w + x) * 4 + 3] > 0) {
  half = Math.max(half, Math.abs(x + f.dx + 0.5 - s.cx)); tall = Math.max(tall, s.ground - y + 1);
}
const W = Math.ceil(half) * 2 + 2, H = tall + 1;
const cellOf = (s, f, mirror) => {
  const o = Buffer.alloc(W * H * 4);
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const i = (y * f.w + x) * 4; if (!f.p[i + 3]) continue;
    let X = Math.round(x + f.dx - s.cx + W / 2), Y = y - s.ground + H - 1;
    if (mirror) X = W - 1 - X;
    if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    f.p.copy(o, (Y * W + X) * 4, i, i + 4);
  }
  return o;
};
const ORDER = ['idle_down', 'idle_up', 'idle_right', 'idle_left', 'walk_down', 'walk_up', 'walk_right', 'walk_left', 'run_down', 'run_up', 'run_right', 'run_left', 'atk_down', 'atk_up', 'atk_right', 'atk_left', 'shoot_down', 'shoot_up', 'shoot_right', 'shoot_left', 'cast', 'wave', 'laugh', 'angry', 'cheer', 'sit_down', 'sit_up', 'sit_right', 'sit_left'];
const rows = [];
for (const a of ORDER) {
  const mirror = a.endsWith('_left');
  const s = sets.find(q => q.anim === (mirror ? a.replace('_left', '_right') : a));
  if (s) rows.push({ a, cells: (STILL.includes(a.split('_')[0]) ? s.frames.slice(-1) : s.frames).map(f => cellOf(s, f, mirror)) });
}
const cols = Math.max(...rows.map(r => r.cells.length));
const comp = [], anims = {};
rows.forEach((r, ri) => { anims[r.a] = r.cells.map((c, ci) => { comp.push({ input: c, raw: { width: W, height: H, channels: 4 }, left: ci * W, top: ri * H }); return [ci * W, ri * H]; }); });
await sharp({ create: { width: cols * W, height: rows.length * H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comp).png().toFile(`${out}.png`);
const fps = {}; for (const r of rows) fps[r.a.split('_')[0]] = FPS[r.a.split('_')[0]];
const entry = { id, name, kind: 'player', w: W, h: H, anims, fps };
fs.writeFileSync(`${out}.json`, JSON.stringify(entry, null, 1));
// previews: each anim as a GIF at x4 on map brown, at its own speed
fs.mkdirSync(`${out}-preview`, { recursive: true });
const K = 4;
for (const r of rows) {
  const pages = await Promise.all(r.cells.map(c => sharp(c, { raw: { width: W, height: H, channels: 4 } }).resize(W * K, H * K, { kernel: 'nearest' }).flatten({ background: '#6b5a3e' }).raw().toBuffer()));
  await sharp(Buffer.concat(pages), { raw: { width: W * K, height: H * K * pages.length, channels: 3, pageHeight: H * K } }).gif({ delay: Math.round(1000 / FPS[r.a.split('_')[0]]), loop: 0 }).toFile(`${out}-preview/${r.a}.gif`);
}
console.log('cell', W, 'x', H, '| rows', rows.map(r => `${r.a}:${r.cells.length}`).join(' '));
