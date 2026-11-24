// One 40x40 UI icon with PixelLab (bitforge, transparent background), styled after icons we already have.
// usage: node tools/pixellab/icon.mjs <outdir> <style icon id> "<description>" [count=4] [seed0=1]
//   env PRO=1: Pro Flash (~5 generations each, far better at a scene of two things; the style icon lends palette,
//   outline, detail and shading, not its subject). Otherwise bitforge (1 each).
//   env STYLE=0..100 (bitforge): style transfer from that icon (default 0: it only lends its palette; above ~30 it copies the icon)
//   e.g. node tools/pixellab/icon.mjs out icon_dm_wall "a stone wall with a red grid over it" 4
// Writes <outdir>/v<seed>.png (40x40) for count seeds and prints the cost. Then pick one and run
// tools/pixellab/icon-module.mjs to put it in art/ui/modules (export.py makes assets/ui/1x/<id>.png).
// Token: %USERPROFILE%/.pixellab-token (never printed).
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const [outdir, styleId, description, countArg, seedArg] = process.argv.slice(2);
if (!outdir || !styleId || !description) throw new Error('usage: icon.mjs <outdir> <style icon id> "<description>" [count] [seed0]');
const TOKEN = fs.readFileSync(path.join(process.env.USERPROFILE, '.pixellab-token'), 'utf8').trim();
const API = 'https://api.pixellab.ai/v2';
const S = 40;
const root = path.resolve(import.meta.dirname, '../..');

/** An icon from assets/ui/1x centred on a 40x40 transparent canvas, as the API's base64 image. */
async function canvas(id) {
  const file = path.join(root, 'assets/ui/1x', `${id}.png`);
  const m = await sharp(file).metadata();
  const buf = await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: file, left: Math.floor((S - m.width) / 2), top: Math.floor((S - m.height) / 2) }]).png().toBuffer();
  return { type: 'base64', base64: buf.toString('base64'), format: 'png' };
}

async function api(p, body) {
  const r = await fetch(API + p, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  if (!r.ok) throw new Error(`HTTP ${r.status} ${JSON.stringify(j).slice(0, 800)}`);
  return j;
}

fs.mkdirSync(outdir, { recursive: true });
const style = await canvas(styleId);
const STRENGTH = Number(process.env.STYLE) || 0;
// the palette: the style icon and the other DM icons it should sit with, side by side
const palette = await (async () => {
  const ids = [styleId, 'icon_dm_wall', 'icon_dm_fog_auto', 'icon_dm_vision'];
  const parts = await Promise.all(ids.map(canvas));
  const buf = await sharp({ create: { width: S * ids.length, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(parts.map((p, i) => ({ input: Buffer.from(p.base64, 'base64'), left: i * S, top: 0 }))).png().toBuffer();
  return { type: 'base64', base64: buf.toString('base64'), format: 'png' };
})();
const n = Number(countArg) || 4, seed0 = Number(seedArg) || 1;
let spent = 0;
const get = async p => (await fetch(API + p, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
async function pro(seed) {
  const job = await api('/create-image-pro-flash', {
    description: `${description}. Game UI icon, chunky pixel art, thick dark outline, bold readable shapes, centred, fills the canvas.`,
    image_size: { width: S, height: S },
    no_background: true,
    style_image: { image: style, size: { width: S, height: S }, usage_description: 'style only: palette, outline, detail and shading; not the subject' },
    style_options: { color_palette: true, outline: true, detail: true, shading: true },
    seed,
  });
  const id = job.background_job_id ?? job.id;
  for (;;) {
    await new Promise(r => setTimeout(r, 5000));
    const st = await get(`/background-jobs/${id}`);
    if (st.status === 'completed') return st.last_response ?? st;
    if (st.status === 'failed') throw new Error('failed ' + JSON.stringify(st).slice(0, 600));
  }
}
for (let seed = seed0; seed < seed0 + n; seed++) {
  const j = process.env.PRO ? await pro(seed) : await api('/create-image-bitforge', {
    description: `${description}. Game UI icon, chunky pixel art, thick dark outline, bold readable shapes, warm lighting, centred.`,
    negative_description: 'text, letters, blurry, gradient background, frame, border box',
    image_size: { width: S, height: S },
    no_background: true,
    ...(STRENGTH > 0 ? { style_image: style, style_strength: STRENGTH } : { color_image: palette }),
    text_guidance_scale: 10,
    outline: 'single color black outline',
    shading: 'medium shading',
    detail: 'medium detail',
    seed,
  });
  const img = j.image?.base64 ?? j.data?.image?.base64 ?? j.images?.[0]?.base64 ?? j.images?.[0]?.image?.base64;
  if (!img) throw new Error('no image in reply: ' + JSON.stringify(Object.keys(j)));
  await sharp(Buffer.from(img, 'base64')).png().toFile(path.join(outdir, `v${seed}.png`));
  const usd = j.usage?.usd ?? j.usage?.generations ?? j.usage;
  spent += typeof usd === 'number' ? usd : 0;
  console.log(`v${seed}.png`, 'usage', JSON.stringify(j.usage ?? null));
}
console.log('done', n, 'images; usage total', spent);
