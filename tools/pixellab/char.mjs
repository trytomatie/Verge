// The standard sprite workflow (docs/sprite-workflow.md): base frames -> PixelLab character -> PixMiniMax animations
// -> one Verge sheet. Takes one or more character specs and runs all their jobs in one shared queue (the account
// runs ~3 generations at a time). Resumable: <work>/<id>/state.json remembers the character id and every finished
// animation, so a rerun only does what is missing. To redo one direction, set state.groups["<anim>_<direction>"] = "redo"
// and delete state.done["<anim>_<direction>"]: it is drawn again in a fresh group that replaces that direction.
//   node tools/pixellab/char.mjs <work dir> <spec.json> [spec.json...]   (env CONC=3)
// spec: { "id": "chris", "name": "Chris", "kind": "player", "subj": "what he looks like, one noun phrase",
//         "base": { "south": "a.png", "east": "b.png", "north": "c.png" },   // still frames, feet at the bottom
//         "actions": { "atk": "...", "shoot": "...", "cast": "...", "wave": "...", "laugh": "...", "angry": "...", "cheer": "..." },
//         "extra": [{ "n": "sit", "dirs": ["south", "east"], "action": "sits down on a bench and stays seated", "frames": 4 }] }
// Idle = the base frame per facing (no idle animation), unless the spec has actions.idle (e.g. hair moving): then an
// idle animation per facing that starts on the base frame. Left = right mirrored. Writes <work>/<id>/<id>.png + .json.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const TOKEN = fs.readFileSync(path.join(process.env.USERPROFILE || process.env.HOME, '.pixellab-token'), 'utf8').trim();
const API = 'https://api.pixellab.ai/v2';
const CONC = Number(process.env.CONC || 3);
const [work, ...specFiles] = process.argv.slice(2);
if (!work || !specFiles.length) throw new Error('usage: node tools/pixellab/char.mjs <work dir> <spec.json> [...]');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);
async function api(p, body) {
  for (let tries = 0; ; tries++) {
    // a request PixelLab never answers would hang the whole run: time out after 60 s and retry
    let r, t;
    try {
      r = await fetch(API + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
      t = await r.text();
    } catch (e) { if (tries < 20) { log('retry', p, e.name); await sleep(5000); continue; } throw e; } let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
    if (r.ok) return j;
    if ((r.status === 429 || /parallel|concurren/i.test(t)) && tries < 60) { await sleep(10000); continue; }
    throw new Error(`${p} HTTP ${r.status} ${t.slice(0, 500)}`);
  }
}
async function job(id) {
  for (;;) {
    await sleep(8000);
    const r = await api(`/background-jobs/${id}`);
    if (r.status === 'completed') return r;
    if (r.status === 'failed') throw new Error('job failed: ' + JSON.stringify(r.last_response).slice(0, 300));
  }
}
const DEFAULTS = {
  atk: 'attacks with the weapon in a strong swing, then returns to a ready stance',
  cast: 'raises the free hand and casts a spell, a glow of magic light, then lowers the hand',
  wave: 'waves hello with the free hand, smiling',
  laugh: 'laughs heartily, shoulders shaking',
  angry: 'gets angry, stomps a foot and shakes a fist',
  cheer: 'cheers, thrusting the weapon or a fist up above the head',
  shoot: 'pulls a small throwing knife and throws it forward, then returns to a ready stance',
};
// sitting (a still: pack.mjs keeps the last frame), part of every new character since 2026-11-26; the pose spelled
// out per facing, or PixelLab draws a squat
const SIT = {
  south: 'lowers themself and sits on a seat that is not drawn, facing the viewer: hips at knee height, thighs level and pointing toward the viewer, knees bent at a right angle, lower legs hanging straight down with the feet just above the ground, back upright, hands resting on the knees; stays seated',
  east: 'seen from the side, lowers themself and sits on a seat that is not drawn: hips at knee height, thighs level and pointing to the right, knees bent at a right angle, lower legs hanging straight down, back upright, hands resting on the knees; stays seated',
};
// the standard set: walk / run / atk (melee) / shoot (ranged) per facing (east mirrors to west), cast + emotes facing down,
// sit facing down and right (skipped with spec.sit === false); spec.only = ["sit"] limits a run to those animations
// (emotes skipped when spec.emotes === false: monsters do not need them)
const plan = spec => fullPlan(spec).filter(t => !spec.only || spec.only.includes(t.n));
const fullPlan = spec => [
  ...(spec.actions?.idle ? ['south', 'east', 'north'].map(d => ({ n: 'idle', d, body: { action_description: spec.actions.idle, frame_count: 8 } })) : []),
  ...['walk', 'run'].flatMap(n => ['south', 'east', 'north'].map(d => ({ n, d, body: { template_action: n === 'walk' ? 'walking' : 'running' } }))),
  ...['south', 'east', 'north'].map(d => ({ n: 'atk', d, body: { action_description: (d === 'north' ? 'seen from behind with the back to the viewer the whole time and the feet planted, ' : '') + (spec.actions?.atk || DEFAULTS.atk), frame_count: 8 } })),
  ...['south', 'east', 'north'].map(d => ({ n: 'shoot', d, body: { action_description: (d === 'north' ? 'seen from behind: the back of the head and the back face the viewer in every frame, feet planted, the throw or shot goes straight away from the viewer (up the screen); never turns around or sideways, the face is never visible; ' : '') + (spec.actions?.shoot || DEFAULTS.shoot), frame_count: 8 } })),
  ...['cast', ...(spec.emotes === false ? [] : ['wave', 'laugh', 'angry', 'cheer'])].map(n => ({ n, d: 'south', body: { action_description: spec.actions?.[n] || DEFAULTS[n], frame_count: 8 } })),
  ...(spec.sit === false || spec.extra?.some(x => x.n === 'sit') ? [] : ['south', 'east'].map(d => ({ n: 'sit', d, body: { action_description: SIT[d], frame_count: 4 } }))),
  // extra animations beyond the standard set, e.g. { "n": "sit", "dirs": ["south", "east"], "action": "...", "frames": 4 }
  // (x.actions: a description per facing, { "south": "...", "east": "..." }, wins over x.action)
  ...(spec.extra || []).flatMap(x => x.dirs.map(d => ({ n: x.n, d, body: { action_description: x.actions?.[d] || x.action, frame_count: x.frames || 8 } }))),
];

const chars = specFiles.map(f => {
  const spec = JSON.parse(fs.readFileSync(f, 'utf8'));
  const dir = path.resolve(work, spec.id);
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'state.json');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { done: {}, groups: {} };
  const base = Object.fromEntries(Object.entries(spec.base).map(([k, v]) => [k, path.resolve(path.dirname(f), v)]));
  return { spec, dir, state, base, save: () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1)) };
});

// 1. base frames on one square canvas (feet at the bottom, centred), west = east mirrored; import once (0.25 gen)
for (const c of chars) {
  const metas = await Promise.all(['south', 'east', 'north'].map(d => sharp(c.base[d]).metadata()));
  const S = Math.max(32, Math.ceil(Math.max(...metas.flatMap(m => [m.width, m.height])) / 4) * 4);
  const canvas = async (file, flop) => {
    const m = await sharp(file).metadata();
    let img = sharp(file); if (flop) img = img.flop();
    return sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await img.png().toBuffer(), left: Math.floor((S - m.width) / 2), top: S - m.height }]).png().toBuffer();
  };
  const pads = { south: await canvas(c.base.south), east: await canvas(c.base.east), north: await canvas(c.base.north), west: await canvas(c.base.west || c.base.east, !c.base.west) };
  for (const [d, b] of Object.entries(pads)) { fs.mkdirSync(path.join(c.dir, 'anims', `idle_${d}`), { recursive: true }); if (d !== 'west') fs.writeFileSync(path.join(c.dir, 'anims', `idle_${d}`, 'f00.png'), b); }
  fs.rmSync(path.join(c.dir, 'anims', 'idle_west'), { recursive: true, force: true });
  if (!c.state.character_id) {
    const im = b => ({ type: 'base64', base64: b.toString('base64'), format: 'png' });
    const j = await api('/create-character-v3', { description: c.spec.subj, name: c.spec.name, reference_image: im(pads.south), direction_images: { east: im(pads.east), north: im(pads.north), west: im(pads.west) }, n_directions: 4, view: 'low top-down', no_background: true });
    await job(j.background_job_id);
    c.state.character_id = j.character_id; c.save();
    log(c.spec.id, 'imported as', j.character_id);
  }
}

// 2. every missing animation, CONC at a time across all characters; later facings join the first facing's group
const tasks = chars.flatMap(c => plan(c.spec).filter(t => !c.state.done[`${t.n}_${t.d}`]).map(t => ({ ...t, c })));
tasks.sort((a, b) => (a.c.state.groups[a.n] ? 1 : 0) - (b.c.state.groups[b.n] ? 1 : 0));
log(tasks.length, 'animations to make');
let used = 0;
async function run(t) {
  const { c } = t;
  const key = `${t.n}_${t.d}`;
  while (t.d !== 'south' && c.state.groups[key] !== 'redo' && plan(c.spec).some(x => x.n === t.n && x.d === 'south') && !c.state.groups[t.n]) await sleep(3000);
  // attacks and shots facing up: skeleton-v3 (one 3D motion drawn from the character's own skeleton) keeps the back
  // view; PixMiniMax kept turning the character toward the camera there. ~3 generations instead of 1.
  const skel = t.d === 'north' && (t.n === 'atk' || t.n === 'shoot');
  const body = { character_id: c.state.character_id, mode: skel ? 'skeleton-v3' : 'pixminimax', directions: [t.d], animation_name: t.n, ...t.body };
  if (skel) body.action_description = c.spec.actions?.[t.n] || DEFAULTS[t.n];
  else if (!t.body.template_action) Object.assign(body, { subject_description: c.spec.subj, keep_first_frame: t.n === 'idle' });
  const redo = c.state.groups[key] === 'redo' || skel; // skeleton facings always get their own group (name_direction)
  if (redo) body.animation_name = `${t.n}-${t.d}-redo`;
  else if (c.state.groups[t.n]) body.animation_group_id = c.state.groups[t.n];
  const j = await api('/characters/animations', body);
  if (redo) { c.state.groups[key] = j.animation_group_id; c.save(); }
  else if (!c.state.groups[t.n]) { c.state.groups[t.n] = j.animation_group_id; c.save(); }
  const r = await job(j.background_job_ids[0]);
  used += r.usage?.generations ?? 0;
  c.state.done[key] = true; c.save();
  log('done', c.spec.id, key, JSON.stringify(r.usage));
}
const queue = [...tasks];
await Promise.all(Array.from({ length: CONC }, async () => {
  while (queue.length) { const t = queue.shift(); try { await run(t); } catch (e) {
    // HTTP 409 "already has <direction>": an earlier, interrupted run made it after all; just download it
    if (/HTTP 409 .*already has/.test(e.message)) { t.c.state.done[`${t.n}_${t.d}`] = true; t.c.save(); log('already made', t.c.spec.id, t.n, t.d); }
    else log('ERROR', t.c.spec.id, t.n, t.d, String(e.message).slice(0, 300));
  } }
}));
log('generations used', used);

// 3. download every finished animation, pack the sheet. The file host sometimes answers 503 "too busy" with a JSON
//    body, so a frame only counts once it really is a PNG.
async function png(u) {
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(60000) });
      const b = Buffer.from(await r.arrayBuffer());
      if (r.ok && b.subarray(0, 4).toString('hex') === '89504e47') return b;
      if (tries >= 20) throw new Error(`no PNG from ${u}: HTTP ${r.status} ${b.subarray(0, 80)}`);
    } catch (e) { if (tries >= 20) throw e; }
    await sleep(3000 + tries * 2000);
  }
}
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
for (const c of chars) {
  const info = await api(`/characters/${c.state.character_id}`);
  // state.groups: name -> group; "name_direction" -> a group holding a redone direction (wins over the name's group)
  for (const a of info.animations) {
    const key = Object.entries(c.state.groups).find(([, g]) => g === a.animation_group_id)?.[0];
    // (a "redo" placeholder never matches a real group id)
    if (!key) continue;
    const [name, only] = key.split('_');
    for (const d of a.directions) {
      if (only ? d.direction !== only : c.state.groups[`${name}_${d.direction}`]) continue;
      const out = path.join(c.dir, 'anims', `${name}_${d.direction}`);
      fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
      let i = 0;
      for (const u of d.frames) fs.writeFileSync(path.join(out, `f${String(i++).padStart(2, '0')}.png`), await png(u));
    }
  }
  try {
    execFileSync(process.execPath, [path.join(here, 'pack.mjs'), path.join(c.dir, 'anims'), path.join(c.dir, c.spec.id), c.spec.id, c.spec.name], { stdio: 'inherit' });
  } catch (e) { log('PACK FAILED', c.spec.id, String(e.message).slice(0, 200)); continue; }
  const e = JSON.parse(fs.readFileSync(path.join(c.dir, `${c.spec.id}.json`), 'utf8'));
  e.kind = c.spec.kind || 'player';
  fs.writeFileSync(path.join(c.dir, `${c.spec.id}.json`), JSON.stringify(e, null, 1));
  const missing = plan(c.spec).filter(t => !c.state.done[`${t.n}_${t.d}`]).map(t => `${t.n}_${t.d}`);
  log(c.spec.id, 'packed', missing.length ? `MISSING ${missing.join(' ')}` : 'complete');
}
