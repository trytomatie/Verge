// Grid extract that keeps every frame on the full template box (no trimming), so frames stay registered.
// usage: node gx.mjs <raw.png> <template.json> <outdir> <name1,name2,...>   ("-" skips a box)
// Per cell: median colour of the centre 4x4 patch; magenta-ish -> transparent. Writes <outdir>/<name>.png (gw x gh).
import sharp from 'sharp';
import fs from 'node:fs';
const [raw, tj, out, names] = process.argv.slice(2);
const m = JSON.parse(fs.readFileSync(tj, 'utf8'));
const { data, info } = await sharp(raw).resize(m.w, m.h, { kernel: 'nearest' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, C = m.cell;
const bg = (r, g, b) => r > 150 && b > 150 && g < 120 && Math.abs(r - b) < 90;
fs.mkdirSync(out, { recursive: true });
const list = names.split(',');
for (let f = 0; f < list.length; f++) {
  if (list[f] === '-') continue;
  const { x0, y0 } = m.frames[f];
  const px = Buffer.alloc(m.gw * m.gh * 4);
  for (let cy = 0; cy < m.gh; cy++) for (let cx = 0; cx < m.gw; cx++) {
    const rs = [], gs = [], bs = [];
    for (let y = 2; y < C - 2; y++) for (let x = 2; x < C - 2; x++) {
      const i = ((y0 + cy * C + y) * W + x0 + cx * C + x) * 3;
      rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
    }
    const med = a => a.sort((p, q) => p - q)[a.length >> 1];
    const r = med(rs), g = med(gs), b = med(bs);
    if (bg(r, g, b)) continue;
    const j = (cy * m.gw + cx) * 4;
    px[j] = r; px[j + 1] = g; px[j + 2] = b; px[j + 3] = 255;
  }
  // magenta spill (grid lines blended into edge cells): on the edge -> drop, inside -> darkest neighbour colour
  const op = (x, y) => x >= 0 && y >= 0 && x < m.gw && y < m.gh && px[(y * m.gw + x) * 4 + 3];
  const pink = j => px[j] - px[j + 1] > 45 && px[j + 2] - px[j + 1] > 45;
  for (let pass = 0; pass < 2; pass++) for (let y = 0; y < m.gh; y++) for (let x = 0; x < m.gw; x++) {
    const j = (y * m.gw + x) * 4; if (!px[j + 3] || !pink(j)) continue;
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy]);
    if (nb.some(([X, Y]) => !op(X, Y))) { px[j + 3] = 0; continue; }
    let best = null;
    for (const [X, Y] of nb) { const k = (Y * m.gw + X) * 4; if (pink(k)) continue; const l = px[k] + px[k + 1] + px[k + 2]; if (!best || l < best[0]) best = [l, k]; }
    if (best) { px[j] = px[best[1]]; px[j + 1] = px[best[1] + 1]; px[j + 2] = px[best[1] + 2]; }
  }
  // drop specks: opaque cells with no opaque 4-neighbour
  const o = Buffer.from(px);
  for (let y = 0; y < m.gh; y++) for (let x = 0; x < m.gw; x++) {
    const j = (y * m.gw + x) * 4; if (!px[j + 3]) continue;
    const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => { const X = x + dx, Y = y + dy; return X >= 0 && Y >= 0 && X < m.gw && Y < m.gh && px[(Y * m.gw + X) * 4 + 3]; }).length;
    if (!n) o[j + 3] = 0;
  }
  await sharp(o, { raw: { width: m.gw, height: m.gh, channels: 4 } }).png().toFile(`${out}/${list[f]}.png`);
}
console.log('wrote', list.filter(n => n !== '-').length, 'frames to', out);
