// Map markers (loot, dropped weapons, hazards, items, signs) with PixelLab: 16 objects of 64x64 per call from
// POST /v2/create-1-direction-object (a "consistent-style pack"), styled after catalog objects (assets/objects)
// given as 64x64 style images. 10 generations per call.
//   node tools/pixellab/markers.mjs gen <workdir> <batch.json> [batch ...]
//     batch.json: { "id": "loot", "description": "<shared look>", "items": [{ "id": "coins-small", "d": "..." }, ...] }
//     writes <workdir>/<batch id>/<item id>.png (index order; slots past the items come back as extra<i>.png, drawn
//     from the description) and <workdir>/<batch id>/state.json. A finished batch is skipped; delete its folder to
//     redo it. The pack stays in review on PixelLab (nothing to keep there: the PNGs are downloaded).
//   node tools/pixellab/markers.mjs sheet <dir with PNGs> <out.png> [cols=8]
//     a contact sheet: every picture at 2x on a grass-green square grid, its file name under it
// Token: %USERPROFILE%/.pixellab-token (never printed).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '../..');
const API = 'https://api.pixellab.ai/v2';
const token = () => fs.readFileSync(path.join(process.env.USERPROFILE, '.pixellab-token'), 'utf8').trim();
const S = 64;

async function api(p, body) {
  const r = await fetch(API + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${JSON.stringify(j).slice(0, 800)}`);
  return j;
}

/** A catalog picture trimmed and centred (bottom-aligned) on a 64x64 canvas; crop: [left, top] of a 64x64 window
 *  of a wider picture instead. */
async function styleImage(file, crop) {
  const src = path.join(root, 'assets/objects', file);
  let buf;
  if (crop) buf = await sharp(src).extract({ left: crop[0], top: crop[1], width: S, height: S }).png().toBuffer();
  else {
    const t = await sharp(src).trim().png().toBuffer({ resolveWithObject: true });
    if (t.info.width > S || t.info.height > S) throw new Error(`${file} is ${t.info.width}x${t.info.height} after trimming`);
    buf = await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: t.data, left: Math.floor((S - t.info.width) / 2), top: S - t.info.height - 2 }]).png().toBuffer();
  }
  return { type: 'base64', base64: buf.toString('base64'), format: 'png' };
}

const STYLE = [['grain-sack.png'], ['barrel.png'], ['bed.png'], ['junk-pile.png', [60, 14]]];

async function gen(work, batchFile) {
  const b = JSON.parse(fs.readFileSync(batchFile, 'utf8'));
  const d = path.join(work, b.id);
  const stFile = path.join(d, 'state.json');
  const st = fs.existsSync(stFile) ? JSON.parse(fs.readFileSync(stFile, 'utf8')) : {};
  if (st.done) return console.log(b.id, 'done already');
  fs.mkdirSync(d, { recursive: true });
  if (!st.object) {
    const style_images = await Promise.all((b.style || STYLE).map(([f, c]) => styleImage(f, c)));
    const j = await api('/create-1-direction-object', { description: b.description, view: 'top-down', style_images, item_descriptions: b.items.map(i => i.d) });
    Object.assign(st, { object: j.object_id, job: j.background_job_id, usage: j.usage ?? null });
    fs.writeFileSync(stFile, JSON.stringify(st, null, 1));
    console.log(b.id, 'queued', JSON.stringify(j.usage ?? null));
  }
  let o;
  for (;;) {
    await new Promise(r => setTimeout(r, 8000));
    o = await api(`/objects/${st.object}`);
    if (o.status === 'failed') throw new Error(`${b.id} failed ${JSON.stringify(o).slice(0, 600)}`);
    if (o.status !== 'processing' && o.status !== 'pending' && o.status !== 'queued') break;
  }
  fs.writeFileSync(path.join(d, 'object.json'), JSON.stringify(o, (k, v) => typeof v === 'string' && v.length > 300 ? v.slice(0, 80) + '...' : v, 1));
  const urls = frameUrls(o);
  if (!urls.length) throw new Error(`${b.id}: no frames in ${JSON.stringify(o).slice(0, 800)}`);
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    const buf = u.startsWith('http') ? Buffer.from(await (await fetch(u)).arrayBuffer()) : Buffer.from(u.replace(/^data:image\/png;base64,/, ''), 'base64');
    await sharp(buf).png().toFile(path.join(d, `${b.items[i]?.id || 'extra' + i}.png`));
  }
  st.done = true;
  fs.writeFileSync(stFile, JSON.stringify(st, null, 1));
  console.log(b.id, 'saved', urls.length, 'pictures');
}

/** The candidate pictures of a review object (or the one picture of a finished one), in index order. */
function frameUrls(o) {
  if (Array.isArray(o.frame_urls) && o.frame_urls.length) return o.frame_urls;
  const found = [];
  const walk = (v, k) => {
    if (typeof v === 'string' && (/^https?:.*\.png/i.test(v) || v.startsWith('data:image/png'))) found.push([k, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, k));
    else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk);
  };
  walk(o.review_frames ?? o.review ?? o.frames ?? o, '');
  return found.map(f => f[1]);
}

async function sheet(dir, out, cols = 8) {
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
  const C = 2 * S + 16, L = 14, rows = Math.ceil(files.length / cols);
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    const x = (i % cols) * C, y = Math.floor(i / cols) * (C + L);
    const img = await sharp(path.join(dir, files[i])).metadata();
    const big = await sharp(path.join(dir, files[i])).resize({ width: img.width * 2, height: img.height * 2, kernel: 'nearest' }).png().toBuffer();
    parts.push({ input: big, left: x + Math.max(0, Math.floor((C - img.width * 2) / 2)), top: y + Math.max(0, C - 8 - img.height * 2) });
    const label = files[i].replace(/(\.[0-9a-f]{8})?\.png$/, '').slice(0, 20);
    parts.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${C}" height="${L}"><text x="${C / 2}" y="11" font-family="Arial" font-size="11" fill="#fff" text-anchor="middle">${label}</text></svg>`), left: x, top: y + C });
  }
  const grid = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cols * C}" height="${rows * (C + L)}">${Array.from({ length: rows * cols }, (_, i) => `<rect x="${(i % cols) * C + 8}" y="${Math.floor(i / cols) * (C + L) + 8}" width="${C - 16}" height="${C - 16}" fill="none" stroke="#6f8a5f" stroke-width="1"/>`).join('')}</svg>`);
  await sharp({ create: { width: cols * C, height: rows * (C + L), channels: 4, background: '#4f6b45' } }).composite([{ input: grid, left: 0, top: 0 }, ...parts]).png().toFile(out);
  console.log('sheet', out, files.length, 'pictures');
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'gen') {
  const [work, ...batches] = a;
  await Promise.all(batches.map(f => gen(work, f).catch(e => console.error(String(e)))));
} else if (cmd === 'sheet') await sheet(a[0], a[1], Number(a[2]) || 8);
else console.log('usage: markers.mjs gen <workdir> <batch.json> ... | sheet <dir> <out.png> [cols]');
