// Spell / item effect sheets made with PixelLab's VFX artist (POST /v2/vfx, "lite": 1 generation per effect,
// 1 per change). One spec per effect below; resumable: <work>/state.json keeps every finished effect.
// Token from %USERPROFILE%/.pixellab-token (never printed).
//
//   node tools/pixellab/fx.mjs make <work> [name ...]          make the missing effects (all, or the named ones)
//   node tools/pixellab/fx.mjs change <work> <name> "<what to change>"   rework one effect (1 generation)
//   node tools/pixellab/fx.mjs remake <work> <name>             forget one effect and make it again from its spec
//   node tools/pixellab/fx.mjs pack <work> [outdir]             pack every finished effect into the Verge sheets
//                                                               (default outdir: assets/sprites, + index.json)
//   node tools/pixellab/fx.mjs list                             the specs
//
// A spec: name (the Verge anim name), prompt (what it is, colours, motion), cell (sheet cell size), loop (plays
// until removed, e.g. a cloud lasting a while), anchor ('center' = centred on the point; 'ground' = its base on
// the point: walls, sprouts, columns), use (how the map plays it, for the record), max (most frames kept).
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const TOKEN = fs.readFileSync(path.join(process.env.USERPROFILE, '.pixellab-token'), 'utf8').trim();
const API = 'https://api.pixellab.ai/v2';
const CONC = 2; // jobs at once (other sessions share the account)
const STYLE =
  'Crisp 16-bit SNES-era RPG pixel art effect, seen from a top-down 3/4 RPG view. Hard pixel edges, a small ' +
  'saturated palette with a bright core and darker rim, chunky pixel clusters and sparks, no anti-aliasing, no ' +
  'soft blur, no smooth gradients, no thin vector-like lines or rings: solid chunky shapes (like pixel art smoke ' +
  'puffs) rather than scattered single pixels, bright enough to read on a dark map. Transparent background, no ' +
  'ground tile, no character.';

/** Every effect. Spells first (keys = their SPELL_FX names), then the staff powers (staff_*). */
export const SPECS = [
  // --- cones, walls, areas
  { name: 'fx_cone_cold', cell: 64, anchor: 'center', use: 'cone: played along the cone like burning hands',
    prompt: 'A radial frost explosion, centred, about 48 px across at its biggest: a white-hot icy flash, then a thick irregular cloud of chunky blue-white frost mist puffs billowing outward (like a pixel art smoke explosion, but icy) with jagged ice shards poking out, then breaking into snowflakes and fading. Pale cyan, white and deep blue.' },
  { name: 'fx_ice_storm', cell: 64, anchor: 'center', loop: true, use: 'area: hail falling in a circle, looped',
    prompt: 'A small storm of hail falling onto the ground: chunky white-blue hailstones drop from above and smash on the ground, leaving little ice splinters and frost puffs. Seamless loop. White, pale cyan and blue.' },
  { name: 'fx_wall_ice', cell: 48, anchor: 'ground', use: 'wall: one segment per square along the wall line',
    prompt: 'A jagged wall segment of clear blue ice crystals bursting up out of the ground, shards growing upward, then a cold glint runs over it and a few frost flakes drift off. Ends standing. Cyan, white, deep blue.' },
  { name: 'fx_wall_fire', cell: 48, anchor: 'ground', loop: true, use: 'wall: one segment per square along the wall line, looped',
    prompt: 'A segment of a wall of fire: tall roaring flames rising from a burning line on the ground, licking upward, embers flying. Seamless loop. Orange, yellow core, dark red edges.' },
  { name: 'fx_wall_force', cell: 48, anchor: 'ground', use: 'wall: one segment per square along the wall line',
    prompt: 'A segment of an invisible wall of force flickering into view: a translucent shimmering pane of violet magical energy rising from the ground with hexagon facets glinting, then fading to a faint outline. Violet, pink, white.' },
  { name: 'fx_wall_thorns', cell: 48, anchor: 'ground', use: 'wall: one segment per square along the wall line',
    prompt: 'A segment of a wall of thorns: twisted dark green brambles with sharp thorns grow quickly up out of the ground, curling and tangling, a few leaves falling. Ends standing. Dark green, brown, lime highlights.' },
  { name: 'fx_insect_plague', cell: 64, anchor: 'center', loop: true, use: 'area: a swarm filling a circle, looped',
    prompt: 'A dense buzzing swarm of locusts whirling in a round cloud, darting about: each locust amber-yellow with pale translucent white wings and a dark outline, big enough to read, over a hazy dark-olive dust cloud so the swarm reads as a mass. Seamless loop.' },
  { name: 'fx_globe', cell: 64, anchor: 'center', use: 'aura on the caster',
    prompt: 'A shimmering magical dome of protection forming around a point: a translucent golden-white dome made of chunky glowing hexagon panels flashes into place, shimmers and settles to a faint glow. Gold, pale yellow, white.' },
  // --- auras on a creature
  { name: 'fx_hold', cell: 64, anchor: 'center', use: 'aura on the target',
    prompt: 'A paralysis spell binding a creature: glowing purple magical runic bands and chains wrap around in rings, tighten and lock, sparks crackle. Violet, magenta, white.' },
  { name: 'fx_levitate', cell: 64, anchor: 'center', use: 'aura on the target',
    prompt: 'A levitation spell: soft swirling wind rings and floating sparkles rise upward from the ground, spiralling up. Pale teal, white, light green.' },
  { name: 'fx_enlarge', cell: 64, anchor: 'center', use: 'aura on the target',
    prompt: 'A size change spell: concentric green arcane rings expand outward from the centre with upward arrows of light and sparkles, a growth pulse. Green, mint, white.' },
  { name: 'fx_barkskin', cell: 64, anchor: 'center', use: 'aura on the target',
    prompt: 'Barkskin spell: brown bark plates and small green leaves swirl around and close in like armour, wood chips and leaves settle. Brown, dark green, leaf green.' },
  { name: 'fx_pass_trace', cell: 64, anchor: 'center', use: 'aura on the target',
    prompt: 'A stealth blessing: soft grey-green mist and drifting leaves wrap around and fade away, footprints dissolve. Grey, sage green, pale white.' },
  { name: 'fx_heal_mass', cell: 64, anchor: 'center', use: 'on each healed creature',
    prompt: 'A healing burst: bright green light rises upward in a column of sparkles and small plus-shaped glints, a warm glow then fading. Green, light green, white, a touch of gold.' },
  { name: 'fx_telekinesis', cell: 64, anchor: 'center', use: 'on the target',
    prompt: 'A telekinesis grip: a swirling ring of blue-violet psychic energy wraps around and pulses, small debris pieces lifting in it. Blue, violet, white.' },
  { name: 'fx_passwall', cell: 64, anchor: 'center', use: 'at the aimed point',
    prompt: 'A passage spell: a dark round tunnel opening ripples open in stone, edges glowing with tan arcane runes, dust crumbles. Tan, brown, gold glow, dark centre.' },
  // --- rays / projectiles
  { name: 'fx_enfeeble', cell: 48, anchor: 'center', loop: true, use: 'projectile flying to the target',
    prompt: 'A small sickly ray projectile flying to the right: a black-green necrotic bolt with a wavering tail of dark wisps. Seamless loop. Black, dark purple, sickly green.' },
  { name: 'fx_enfeeble_hit', cell: 64, anchor: 'center', use: 'the ray hits the target',
    prompt: 'A necrotic weakness curse hitting: dark green-black wisps burst and drain downward, sickly sparks fade. Black, dark purple, sickly green.' },
  // --- summons / utility
  { name: 'fx_summon_insect', cell: 64, anchor: 'center', use: 'summon puff where the insect appears',
    prompt: 'A magical summoning puff: an amber green swirl of energy spins, a cloud of tiny insects bursts out and scatters, leaving dust. Amber, olive green, brown.' },
  { name: 'fx_summon_elemental', cell: 64, anchor: 'center', use: 'summon puff where the elemental appears',
    prompt: 'A summoning of an elemental: a swirling vortex of fire, water, earth and air energy spins up from a glowing circle on the ground and bursts. Orange, blue, brown, white.' },
  { name: 'fx_awaken', cell: 64, anchor: 'center', use: 'on the target',
    prompt: 'An awakening spell: golden-green sparkles and small leaves spiral up around and burst into a bright glint like an eye opening. Gold, green, white.' },
  { name: 'fx_locate', cell: 64, anchor: 'center', use: 'on the caster',
    prompt: 'A nature sensing spell: green rings of light ripple outward along the ground with small leaf and paw shapes floating up and fading. Green, lime, white.' },
  { name: 'fx_speak_plants', cell: 64, anchor: 'ground', use: 'on the caster',
    prompt: 'Speak with plants: little green sprouts and grass blades pop up out of the ground and sway, with small swirling leaf sparkles. Green, lime, yellow.' },
  // --- staff powers (not wired: their rules come from feature/item-charges)
  { name: 'staff_striking', cell: 64, anchor: 'center', use: 'on the creature hit',
    prompt: 'A heavy magical impact: a burst of violet force energy shockwave with a star-shaped flash and arcs flying out. Violet, pink, white.' },
  { name: 'staff_withering', cell: 64, anchor: 'center', use: 'on the creature hit',
    prompt: 'A withering necrotic hit: black-purple decay wisps burst out and curl, dead grey flecks fall away. Black, dark purple, grey, sickly green.' },
  { name: 'staff_birdcalls', cell: 48, anchor: 'center', use: 'above the staff tip',
    prompt: 'Birdsong: small yellow and white musical notes float up and wiggle away, with tiny sparkles. Yellow, white, light blue.' },
  { name: 'staff_birds_burst', cell: 64, anchor: 'center', use: 'where the staff was',
    prompt: 'A staff bursting into a flock of small birds: a pop of feathers and little blue and brown birds fly out in all directions and away. Blue, brown, white feathers.' },
  { name: 'staff_flowers', cell: 48, anchor: 'ground', use: 'on the ground at the staff',
    prompt: 'A flower sprouting from the ground: a small green stem grows up and a pink and white blossom opens, with a little sparkle. Green, pink, white, yellow centre.' },
  { name: 'staff_petals', cell: 64, anchor: 'center', use: 'where the staff was',
    prompt: 'A burst of flower petals: pink, white and yellow petals scatter outward and drift down, swirling. Pink, white, yellow.' },
  { name: 'staff_thunder', cell: 64, anchor: 'ground', use: 'on the target',
    prompt: 'A lightning strike from above with a thunderclap: a jagged white-blue bolt slams down to the ground, a bright flash and a ring shockwave with sparks. White, pale blue, blue.' },
  { name: 'staff_python', cell: 64, anchor: 'center', use: 'on the staff: it turns into a snake',
    prompt: 'A transformation puff: a burst of green magical smoke and scale-shaped sparkles swirling around, a snake silhouette forms in the swirl. Green, dark green, yellow.' },
  { name: 'staff_adornment', cell: 32, anchor: 'center', loop: true, use: 'floating above the staff tip',
    prompt: 'A tiny glittering gem trinket floating and bobbing gently up and down, with small twinkling sparkles around it. Seamless loop. Cyan gem, white, gold sparkles.' },
];

async function api(p, body) {
  for (let tries = 0; ; tries++) {
    const r = await fetch(API + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 500) }; }
    if (r.ok) return j;
    if ((r.status === 429 || r.status === 503) && tries < 8) { await new Promise(res => setTimeout(res, 15000)); continue; }
    throw new Error(`HTTP ${r.status} ${p}: ${JSON.stringify(j).slice(0, 800)}`);
  }
}
async function poll(id) {
  for (;;) {
    await new Promise(r => setTimeout(r, 7000));
    const j = await api(`/background-jobs/${id}`);
    if (j.status === 'completed') return j;
    if (j.status === 'failed') throw new Error('job failed ' + JSON.stringify(j).slice(0, 800));
  }
}
const load = w => { try { return JSON.parse(fs.readFileSync(path.join(w, 'state.json'), 'utf8')); } catch { return { done: {}, spent: 0, log: [] }; } };
const save = (w, s) => fs.writeFileSync(path.join(w, 'state.json'), JSON.stringify(s, null, 1));
const spec = n => SPECS.find(s => s.name === n) || (() => { throw new Error('no spec ' + n); })();

/** One effect: new (from the spec) or a change (with the saved effect_id + conversation). Downloads its files. */
async function one(work, st, sp, change) {
  const prev = st.done[sp.name];
  const body = change && prev
    ? { description: change, effect_id: prev.effect_id, conversation: prev.conversation, artist: 'lite' }
    : { description: `${sp.prompt} ${STYLE} Fits a ${sp.cell}x${sp.cell} pixel canvas${sp.loop ? ', loops seamlessly' : ', plays once and ends empty'}.`, artist: 'lite', name: sp.name };
  const j = await api('/vfx', body);
  console.log(sp.name, change ? 'change' : 'new', 'quoted', j.quoted_generations ?? JSON.stringify(j.usage ?? {}), 'job', j.background_job_id);
  const r = await poll(j.background_job_id);
  const res = r.last_response || {};
  const gens = r.usage?.generations ?? j.quoted_generations ?? 1;
  const dir = path.join(work, sp.name);
  fs.mkdirSync(dir, { recursive: true });
  const files = res.files || {};
  const list = Array.isArray(files) ? files.map(f => [f.name || path.basename(new URL(f.url).pathname), f.url]) : Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : v.url]);
  for (const [n, u] of list) {
    if (!u || /\.zip$/.test(n)) continue;
    const ext = path.extname(n) || path.extname(new URL(u).pathname);
    const buf = Buffer.from(await (await fetch(u)).arrayBuffer());
    fs.writeFileSync(path.join(dir, (/normals/.test(n) ? 'normals' : 'fx') + ext), buf);
  }
  const { conversation, ...meta } = res;
  delete meta.files;
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, files: list.map(x => x[0]) }, null, 1));
  st.done[sp.name] = { effect_id: res.effect_id, conversation, frames: res.frames, fps: res.fps, canvas: res.canvas, anchor: res.anchor };
  st.spent += gens;
  st.log.push({ name: sp.name, change: change || null, gens, at: new Date().toISOString() });
  save(work, st);
  console.log(sp.name, 'done:', res.frames, 'frames', JSON.stringify(res.canvas), res.fps, 'fps, gens', gens, '| total spent', st.spent, '|', (res.message || '').slice(0, 160));
}

async function make(work, names, limit = 300) {
  fs.mkdirSync(work, { recursive: true });
  const st = load(work);
  const todo = (names.length ? names.map(spec) : SPECS).filter(s => !st.done[s.name]);
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const sp = todo[i++];
      if (st.spent >= limit) return console.log('budget reached, stop');
      try { await one(work, st, sp); } catch (e) { console.error(sp.name, 'FAILED', e.message); }
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
}

/** Frames of one effect's spritesheet (from its JSON: frames with x/y/w/h), trimmed together to the cell. */
async function framesOf(work, sp) {
  const dir = path.join(work, sp.name);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'fx.json'), 'utf8'));
  const raw = Array.isArray(meta.frames) ? meta.frames : Object.values(meta.frames);
  const img = sharp(path.join(dir, 'fx.png'));
  const out = [];
  for (const f of raw) {
    const r = f.frame || f;
    out.push({ buf: await img.clone().extract({ left: r.x, top: r.y, width: r.w, height: r.h }).png().toBuffer(), w: r.w, h: r.h, ms: f.duration || 0 });
  }
  return { frames: out, meta };
}

/** Pack every finished effect into one sheet per cell size: fx-staff-<cell>.png + index.json entries. Each
 *  effect's frames keep their own pixels (never rescaled), cut out by the union box of all its frames, placed
 *  on the cell (see below) and cropped to the cell if bigger. */
async function pack(work, outdir) {
  const st = load(work);
  const bySize = new Map();
  for (const sp of SPECS) if (st.done[sp.name] && fs.existsSync(path.join(work, sp.name, 'fx.json'))) (bySize.get(sp.cell) || bySize.set(sp.cell, []).get(sp.cell)).push(sp);
  const idxFile = path.join(outdir, 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  const list = Array.isArray(idx) ? idx : idx.sprites;
  for (const [cell, specs] of bySize) {
    const rows = [];
    for (const sp of specs) {
      const { frames, meta } = await framesOf(work, sp);
      const keep = frames.slice(0, sp.max || 16);
      // the frames' union box (all frames share a canvas), so the effect is cut out the same way in every frame
      let box = null;
      for (const f of keep) {
        const { data, info } = await sharp(f.buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 8) {
          box = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
        }
      }
      if (!box) { console.log(sp.name, 'is empty, skipped'); continue; }
      rows.push({ sp, keep, box, ms: Math.round(keep.reduce((a, f) => a + (f.ms || 0), 0) / keep.length) || Math.round(1000 / (st.done[sp.name].fps || 12)) });
    }
    const W = Math.max(...rows.map(r => r.keep.length)) * cell, H = rows.length * cell;
    const comps = [], anims = {}, fps = {}, loops = [];
    for (const [ri, r] of rows.entries()) {
      const bw = r.box.x1 - r.box.x0 + 1, bh = r.box.y1 - r.box.y0 + 1, fw = r.keep[0].w, fh = r.keep[0].h;
      // where the box goes in the cell: 'ground' stands it on the bottom edge; 'center' keeps the artist's canvas
      // centred on the cell (its pivot) when the box still fits, else centres the box itself
      const fitsX = r.box.x0 + Math.round((cell - fw) / 2) >= 0 && r.box.x1 + Math.round((cell - fw) / 2) < cell;
      const fitsY = r.box.y0 + Math.round((cell - fh) / 2) >= 0 && r.box.y1 + Math.round((cell - fh) / 2) < cell;
      const left = fitsX ? r.box.x0 + Math.round((cell - fw) / 2) : Math.round((cell - bw) / 2);
      const top = r.sp.anchor === 'ground' ? cell - bh : fitsY ? r.box.y0 + Math.round((cell - fh) / 2) : Math.round((cell - bh) / 2);
      // crop when the box is bigger than the cell ('ground' keeps the bottom)
      const cx = Math.max(0, -left), cy = Math.max(0, -top);
      const ew = Math.min(bw - cx, cell), eh = Math.min(bh - cy, cell);
      if (bw > cell || bh > cell) console.log(`${r.sp.name}: ${bw}x${bh} cropped into ${cell}`);
      anims[r.sp.name] = r.keep.map((_, i) => [i * cell, ri * cell]);
      fps[r.sp.name] = Math.round(1000 / r.ms);
      if (r.sp.loop) loops.push(r.sp.name);
      for (const [i, f] of r.keep.entries()) {
        const part = await sharp(f.buf).extract({ left: r.box.x0 + cx, top: r.box.y0 + cy, width: ew, height: eh }).png().toBuffer();
        comps.push({ input: part, left: i * cell + Math.max(0, left), top: ri * cell + Math.max(0, top) });
      }
    }
    const id = `fx-staff-${cell}`;
    await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(comps).png().toFile(path.join(outdir, `${id}.png`));
    const entry = { id, name: `Fx Staff ${cell}`, kind: 'fx', w: cell, h: cell, anims, fps, loops }; // the server adds `v`
    const at = list.findIndex(e => e.id === id);
    if (at >= 0) list[at] = entry; else list.push(entry);
    console.log(id, W + 'x' + H, Object.keys(anims).length, 'anims');
  }
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + '\n');
}

const [cmd, work, ...rest] = process.argv.slice(2);
if (cmd === 'list') for (const s of SPECS) console.log(s.name.padEnd(22), String(s.cell).padEnd(3), s.loop ? 'loop' : 'once', s.anchor.padEnd(7), s.use);
else if (cmd === 'make') await make(work, rest);
else if (cmd === 'change') { const st = load(work); await one(work, st, spec(rest[0]), rest[1]); }
else if (cmd === 'changes') {
  // changes <work> <changes.json>: {"name": "what to change", ...}, CONC at a time in this one process
  const st = load(work), todo = Object.entries(JSON.parse(fs.readFileSync(rest[0], 'utf8')));
  let i = 0;
  const worker = async () => { while (i < todo.length) { const [n, c] = todo[i++]; try { await one(work, st, spec(n), c); } catch (e) { console.error(n, 'FAILED', e.message); } } };
  await Promise.all(Array.from({ length: CONC }, worker));
}
else if (cmd === 'remake') { const st = load(work); delete st.done[rest[0]]; save(work, st); await make(work, [rest[0]]); }
else if (cmd === 'pack') await pack(work, rest[0] || 'assets/sprites');
else if (cmd === 'balance') console.log(JSON.stringify((await api('/balance')).subscription));
else console.log('usage: see the top of tools/pixellab/fx.mjs');
