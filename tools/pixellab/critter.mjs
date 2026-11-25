// Small creatures (familiars, Bag of Tricks beasts...), the simple way: one PixelLab Pro Flash image per creature
// holding three still views side by side (front, right side, back), cut into cells, a programmatic 2-frame walk
// (a 1 px bob; fliers flap by the bob too), packed with pack.mjs into a Verge sheet (left = right mirrored).
//   node tools/pixellab/critter.mjs gen  <work> <id> "<description>" [seed=1]   one image, about 5-6 generations
//   node tools/pixellab/critter.mjs pack <work> <id> "<Name>" [raw.png]         cells + sheet -> <work>/<id>/<id>.{png,json}
//   then: node tools/pixellab/install.mjs <work> <id>    (puts the sheet into assets/sprites + index.json)
// The style image is the archer's three idle views (Verge's chunky outline and shading). Each view is drawn in a
// 48x48 box; the creature is trimmed and stood on its own ground line. Size 0.5 tokens draw a sprite px at half the
// humanoids' size, so a 20-30 px critter reads like a small animal next to the ~53 px people.
// Token: %USERPROFILE%/.pixellab-token (never printed). Look at <work>/<id>/raw-s<seed>.png before packing.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [step, work, id, arg, extra] = process.argv.slice(2);
if (!step || !work || !id) throw new Error('usage: critter.mjs gen|pack <work> <id> ...');
const root = path.resolve(import.meta.dirname, '../..');
const B = 48; // one view box
const dir = path.join(work, id);
fs.mkdirSync(dir, { recursive: true });

/** The style image: the top 48 rows of the archer's idle down / right / up cells side by side (at most the canvas
 *  size, a crop keeps the pixel grid). */
async function styleStrip() {
  const index = JSON.parse(fs.readFileSync(path.join(root, 'assets/sprites/index.json'), 'utf8'));
  const s = index.find(x => x.id === 'archer');
  const file = path.join(root, 'assets/sprites/archer.png');
  const cells = [];
  for (const k of ['idle_down', 'idle_right', 'idle_up']) {
    const [x, y] = s.anims[k][0];
    const c = await sharp(file).extract({ left: x, top: y, width: s.w, height: s.h }).trim({ threshold: 0 }).png().toBuffer({ resolveWithObject: true });
    const w = Math.min(B, c.info.width), h = Math.min(B, c.info.height);
    cells.push(await sharp(c.data).extract({ left: (c.info.width - w) >> 1, top: 0, width: w, height: h }).png().toBuffer({ resolveWithObject: true }));
  }
  const buf = await sharp({ create: { width: B * 3, height: B, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(cells.map((c, i) => ({ input: c.data, left: i * B + ((B - c.info.width) >> 1), top: 0 }))).png().toBuffer();
  return { buf, width: B * 3, height: B };
}

if (step === 'gen') {
  const TOKEN = fs.readFileSync(path.join(process.env.USERPROFILE, '.pixellab-token'), 'utf8').trim();
  const API = 'https://api.pixellab.ai/v2';
  const seed = Number(extra) || 1;
  const st = await styleStrip();
  const body = {
    description: `${arg}. Three views of the same small creature side by side in three equal boxes, left to right: front view facing the viewer, right side view facing right, back view facing away. Same creature, same size and colours in all three, feet or lowest point at the same height. 3/4 top-down RPG game sprite, chunky pixel art, dark outline, simple bold shapes, readable at small size, transparent background, nothing else in the image.`,
    image_size: { width: B * 3, height: B },
    no_background: true,
    style_image: { image: { type: 'base64', base64: st.buf.toString('base64'), format: 'png' }, size: { width: st.width, height: st.height }, usage_description: 'style only: pixel size, palette, dark outline and shading of these game sprites (front, right side, back views); not the subject' },
    style_options: { color_palette: false, outline: true, detail: true, shading: true },
    seed,
  };
  const r = await fetch(API + '/create-image-pro-flash', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const job = await r.json();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${JSON.stringify(job).slice(0, 800)}`);
  const jid = job.background_job_id ?? job.id;
  let res;
  for (;;) {
    await new Promise(ok => setTimeout(ok, 5000));
    const q = await (await fetch(`${API}/background-jobs/${jid}`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
    if (q.status === 'completed') { res = q.last_response ?? q; break; }
    if (q.status === 'failed') throw new Error('failed ' + JSON.stringify(q).slice(0, 600));
  }
  const img = res.image?.base64 ?? res.images?.[0]?.base64 ?? res.images?.[0]?.image?.base64;
  if (!img) throw new Error('no image in reply: ' + JSON.stringify(Object.keys(res)));
  const out = path.join(dir, `raw-s${seed}.png`);
  await sharp(Buffer.from(img, 'base64')).png().toFile(out);
  console.log(out, 'usage', JSON.stringify(res.usage ?? job.usage ?? null));
}

if (step === 'pack') {
  const name = arg || id;
  const raw = extra || path.join(dir, fs.readdirSync(dir).filter(f => /^raw-s\d+\.png$/.test(f)).sort()[0]);
  // alpha cleaned (faint pixels dropped, the rest opaque)
  const img = await sharp(raw).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: IW, height: IH } = img.info;
  for (let p = 3; p < img.data.length; p += 4) img.data[p] = img.data[p] < 128 ? 0 : 255;
  // the three views: runs of non-empty columns, the closest neighbours merged until three are left (a wing may
  // reach past its 48 px box, so fixed thirds would cut it); no clear gaps -> thirds
  let runs = [];
  for (let x = 0; x < IW; x++) {
    let on = false;
    for (let y = 0; y < IH && !on; y++) on = img.data[(y * IW + x) * 4 + 3] > 0;
    if (on) { const r = runs.at(-1); if (r && r[1] === x - 1) r[1] = x; else runs.push([x, x]); }
  }
  while (runs.length > 3) {
    let k = 0;
    for (let i = 1; i < runs.length - 1; i++) if (runs[i + 1][0] - runs[i][1] < runs[k + 1][0] - runs[k][1]) k = i;
    runs.splice(k, 2, [runs[k][0], runs[k + 1][1]]);
  }
  if (runs.length < 3) runs = [0, 1, 2].map(i => [i * (IW / 3), (i + 1) * (IW / 3) - 1].map(Math.round));
  const anims = path.join(dir, 'anims');
  fs.rmSync(anims, { recursive: true, force: true });
  for (const [i, d] of ['south', 'east', 'north'].entries()) {
    const [x0, x1] = runs[i];
    const { data, info } = await sharp(img.data, { raw: img.info }).extract({ left: x0, top: 0, width: x1 - x0 + 1, height: IH }).raw().toBuffer({ resolveWithObject: true });
    const view = await sharp(data, { raw: info }).trim({ threshold: 0 }).png().toBuffer({ resolveWithObject: true });
    const W = view.info.width + 2, H = view.info.height + 2;
    const frame = (dy) => sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: view.data, left: 1, top: 1 + dy }]).png();
    fs.mkdirSync(path.join(anims, `idle_${d}`), { recursive: true });
    fs.mkdirSync(path.join(anims, `walk_${d}`), { recursive: true });
    await frame(1).toFile(path.join(anims, `idle_${d}`, 'f00.png'));
    await frame(1).toFile(path.join(anims, `walk_${d}`, 'f00.png'));
    await frame(0).toFile(path.join(anims, `walk_${d}`, 'f01.png')); // 1 px up
    console.log(d, `${view.info.width}x${view.info.height}`);
  }
  const out = path.join(dir, id);
  execFileSync(process.execPath, [path.join(import.meta.dirname, 'pack.mjs'), anims, out, id, name], { stdio: 'inherit' });
  const e = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
  e.kind = 'npc';
  e.fps = { ...(e.fps || {}), walk: 6 }; // a slow bob, not a buzz
  fs.writeFileSync(out + '.json', JSON.stringify(e));
  console.log('packed', out + '.png', `${e.w}x${e.h}`);
}
