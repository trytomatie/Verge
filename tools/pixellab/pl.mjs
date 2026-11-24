// PixelLab API helper. Token from %USERPROFILE%/.pixellab-token (never printed).
// usage: node pl.mjs <step> ...   steps:
//   skel <in.png> <out.json>                                   estimate skeleton (0.1 gen)
//   walk <in.png> <skel.json> <outdir> <direction> <frames> [action] [description]   skeleton v3 with written motion
//   outfit <ref.png> <framesdir> <outdir> [instructions]       transfer outfit onto every PNG in framesdir (sorted)
//   balance
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const TOKEN = fs.readFileSync(path.join(process.env.USERPROFILE, '.pixellab-token'), 'utf8').trim();
const API = 'https://api.pixellab.ai/v2';
const S = 64; // canvas we send: 64x64, the 52x60 frame bottom-centred
async function api(p, body) {
  const r = await fetch(API + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 500) }; }
  if (!r.ok) { console.error('HTTP', r.status, JSON.stringify(j).slice(0, 1500)); process.exit(1); }
  return j;
}
const b64 = async (file) => {
  const m = await sharp(file).metadata();
  const buf = await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: file, left: Math.floor((S - m.width) / 2), top: S - m.height }]).png().toBuffer();
  return { type: 'base64', base64: buf.toString('base64'), format: 'png' };
};
async function poll(id) {
  for (;;) {
    await new Promise(r => setTimeout(r, 8000));
    const j = await api(`/background-jobs/${id}`);
    if (j.status === 'completed') return j;
    if (j.status === 'failed') { console.error('failed', JSON.stringify(j).slice(0, 1500)); process.exit(1); }
    process.stdout.write('.');
  }
}
async function saveImages(list, outdir) {
  fs.mkdirSync(outdir, { recursive: true });
  let i = 0;
  for (const im of list) {
    const data = im.base64 ?? im.image?.base64 ?? im;
    await sharp(Buffer.from(data, 'base64')).png().toFile(`${outdir}/f${String(i++).padStart(2, '0')}.png`);
  }
  console.log('\nsaved', i, 'frames to', outdir);
}
const [step, ...a] = process.argv.slice(2);
if (step === 'balance') console.log(JSON.stringify(await api('/balance')));
if (step === 'skel') {
  const j = await api('/estimate-skeleton', { image: await b64(a[0]) });
  fs.writeFileSync(a[1], JSON.stringify(j.keypoints, null, 1));
  console.log('usage', JSON.stringify(j.usage), 'joints', j.keypoints.length);
}
if (step === 'walk') {
  const [img, skel, outdir, direction, frames, action = 'walk', description = 'bald human adult in grey underpants, barefoot, empty hands'] = a;
  const kp = JSON.parse(fs.readFileSync(skel, 'utf8')).map(k => ({ x: k.x, y: k.y, label: k.label, z_index: Math.round(k.z_index ?? 0) }));
  const j = await api('/animate-with-skeleton-v3', { description, action, direction, view: 'low top-down', first_frame: await b64(img), first_frame_keypoints: kp, write_motion_frames: Number(frames), no_background: true });
  console.log('usage', JSON.stringify(j.usage), 'job', j.background_job_id);
  const r = await poll(j.background_job_id);
  fs.mkdirSync(outdir, { recursive: true });
  fs.writeFileSync(`${outdir}/keypoints.json`, JSON.stringify(r.last_response.keypoints ?? null));
  await saveImages(r.last_response.images, outdir);
}
// pose <in.png> <skel.json> <keypoints.json> <outdir> <direction> <action> <description>: same motion, another body
if (step === 'pose') {
  const [img, skel, kpf, outdir, direction, action, description] = a;
  const kp0 = JSON.parse(fs.readFileSync(skel, 'utf8')).map(k => ({ x: k.x, y: k.y, label: k.label, z_index: Math.round(k.z_index ?? 0) }));
  const kps = JSON.parse(fs.readFileSync(kpf, 'utf8')).map(f => f.map(k => ({ x: k.x, y: k.y, label: k.label, z_index: Math.round(k.z_index ?? 0), ...(k.depth != null ? { depth: k.depth } : {}) })));
  const j = await api('/animate-with-skeleton-v3', { description, action, direction, view: 'low top-down', first_frame: await b64(img), first_frame_keypoints: kp0, keypoints: kps, no_background: true });
  console.log('job', j.background_job_id);
  const r = await poll(j.background_job_id);
  await saveImages(r.last_response.images, outdir);
}
// style <outdir> <description> <style1.png,style2.png> [style description]: images in the style of the references
if (step === 'style') {
  const [outdir, description, list, sdesc] = a;
  const style_images = [];
  for (const f of list.split(',')) { const m = await sharp(f).metadata(); style_images.push({ image: { type: 'base64', base64: fs.readFileSync(f).toString('base64'), format: 'png' }, width: m.width, height: m.height }); }
  const body = { style_images, description, no_background: true };
  if (sdesc) body.style_description = sdesc;
  const j = await api('/generate-with-style-v2', body);
  console.log('usage', JSON.stringify(j.usage), 'job', j.background_job_id);
  const r = await poll(j.background_job_id);
  console.log('final usage', JSON.stringify(r.usage));
  await saveImages(r.last_response.images, outdir);
}
// char <south.png> <description> : 4-direction character from a south-facing sprite (v3), prints the response
if (step === 'char') {
  const [img, description] = a;
  const j = await api('/create-character-v3', { description, reference_image: { type: 'base64', base64: fs.readFileSync(img).toString('base64'), format: 'png' }, n_directions: 4, view: 'low top-down', no_background: true });
  console.log(JSON.stringify(j).slice(0, 1500));
  if (j.background_job_id) { const r = await poll(j.background_job_id); console.log('\nfinal', JSON.stringify(r.usage), JSON.stringify(r.last_response).slice(0, 600)); }
}
// import <dir with south/east/north/west.png> <description> : 4-direction character from existing art (0.25 gen)
if (step === 'import') {
  const [d, description] = a;
  const im = f => ({ type: 'base64', base64: fs.readFileSync(`${d}/${f}.png`).toString('base64'), format: 'png' });
  const j = await api('/create-character-v3', { description, reference_image: im('south'), direction_images: { east: im('east'), north: im('north'), west: im('west') }, n_directions: 4, view: 'low top-down', no_background: true });
  console.log(JSON.stringify(j).slice(0, 600));
  if (j.background_job_id) { const r = await poll(j.background_job_id); console.log('\nfinal', JSON.stringify(r.usage)); }
}
// anim <character_id> <template> <dir,dir> : template animation, prints the response and waits for every job
if (step === 'anim') {
  const [id, template, dirs] = a;
  const j = await api('/characters/animations', { character_id: id, template_animation_id: template, mode: 'template', directions: dirs.split(',') });
  console.log(JSON.stringify(j).slice(0, 1500));
  for (const jid of j.background_job_ids ?? (j.background_job_id ? [j.background_job_id] : [])) { const r = await poll(jid); console.log('\nfinal', JSON.stringify(r.usage)); }
}
// animx <character_id> <mode> <direction> <json extra> : any animation mode, one direction, waits for the job
if (step === 'animx') {
  const [id, mode, dir, extra = '{}'] = a;
  const j = await api('/characters/animations', { character_id: id, mode, directions: [dir], ...JSON.parse(extra) });
  console.log(JSON.stringify(j).slice(0, 800));
  for (const jid of j.background_job_ids ?? []) { const r = await poll(jid); console.log('\nfinal', JSON.stringify(r.usage)); }
}
// redo <character_id> <direction> <outdir> <json body> : one pixminimax animation, downloaded straight to outdir
if (step === 'redo') {
  const [id, dir, outdir, extra] = a;
  const j = await api('/characters/animations', { character_id: id, mode: 'pixminimax', directions: [dir], ...JSON.parse(extra) });
  const r = await poll(j.background_job_ids[0]);
  console.log('\nusage', JSON.stringify(r.usage));
  const c = await api(`/characters/${id}`);
  const g = c.animations.find(x => x.animation_group_id === j.animation_group_id).directions.find(d => d.direction === dir);
  fs.rmSync(outdir, { recursive: true, force: true }); fs.mkdirSync(outdir, { recursive: true });
  let i = 0; for (const u of g.frames) fs.writeFileSync(`${outdir}/f${String(i++).padStart(2, '0')}.png`, Buffer.from(await (await fetch(u)).arrayBuffer()));
  console.log('saved', i, 'frames to', outdir);
}
// get <character_id> : character details
if (step === 'get') console.log(JSON.stringify(await api(`/characters/${a[0]}`), (k, v) => typeof v === 'string' && v.length > 200 ? v.slice(0, 60) + '…' : v, 1).slice(0, 6000));
if (step === 'outfit') {
  const [ref, dir, outdir, instr] = a;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
  const frames = [];
  const fr = async f => ({ image: await b64(f), size: { width: S, height: S } });
  for (const f of files) frames.push(await fr(`${dir}/${f}`));
  const body = { reference_image: await fr(ref), frames, image_size: { width: S, height: S }, no_background: true };
  if (instr) body.additional_instructions = instr;
  const j = await api('/transfer-outfit-v2', body);
  console.log('usage', JSON.stringify(j.usage), 'job', j.background_job_id);
  const r = await poll(j.background_job_id);
  await saveImages(r.last_response.images, outdir);
}
