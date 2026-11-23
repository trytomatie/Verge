// Built looks (shared/look.ts): the recipe in a sprite id, the parts atlas, and the bake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  bakeLook, CELL_H, cleanSpriteId, CELL_W, COLOR_SLOTS, DEFAULT_LOOK, EYES, FIXED, HAIR, isLook, LOOK_KEYS, LOOK_SLOTS, lookId, optionsOf, parseLook, pieceKey, randomLook, SKIN,
  type PartsIndex, type Pixels,
} from '../shared/look.ts';

const dir = path.join(import.meta.dirname, '..', 'assets', 'looks');
const parts: PartsIndex = JSON.parse(fs.readFileSync(path.join(dir, 'parts.json'), 'utf8'));
const atlas: Pixels = await sharp(path.join(dir, 'parts.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true }).then(r => ({ w: r.info.width, h: r.info.height, data: r.data }));
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const colours = (p: Pixels, x0 = 0, y0 = 0, w = p.w, h = p.h) => {
  const s = new Set<string>();
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * p.w + x) * 4; if (p.data[i + 3]) s.add(hex(p.data[i], p.data[i + 1], p.data[i + 2])); }
  return s;
};

test('a look id round-trips, fills defaults, drops unknown keys and values, and is the same for the same look', () => {
  const l = { ...DEFAULT_LOOK, hair: 'long', hairColor: 'blond', skin: 'dark', beard: 'full' };
  assert.deepEqual(parseLook(lookId(l)), l);
  assert.ok(isLook(lookId(l)) && !isLook('john') && !isLook(undefined));
  assert.deepEqual(parseLook('look:hair=mohawk,wings=yes,eyes=green'), { ...DEFAULT_LOOK, eyes: 'green' });
  assert.equal(lookId({ eyes: 'green', hair: 'bun' }), lookId(parseLook('look:hair=bun,eyes=green')));
  for (let i = 0; i < 20; i++) { const r = randomLook(); for (const k of LOOK_KEYS) assert.ok(optionsOf(k).includes(r[k])); }
});

test('a sprite id from a client: file names and looks pass (looks normalised), anything else is dropped', () => {
  assert.equal(cleanSpriteId('john'), 'john');
  assert.equal(cleanSpriteId('look:hair=bun'), lookId({ hair: 'bun' }));
  for (const bad of ['../x', 'a b', '', 7, undefined, 'x'.repeat(41)]) assert.equal(cleanSpriteId(bad), undefined);
});

test('the atlas only uses ramp colours, and the key ramps never clash with each other or with drawn colours', () => {
  const all = [...Object.values(SKIN), ...Object.values(HAIR), ...Object.values(EYES), ...Object.values(FIXED)].flat();
  for (const c of colours(atlas)) assert.ok(all.includes(c), `stray colour ${c} (quantised PNG?)`);
  const keys = [Object.values(SKIN)[0], Object.values(HAIR)[0], Object.values(EYES)[0]];
  const others = (i: number) => [...keys.filter((_k, j) => j !== i).flat(), ...Object.values(FIXED).flat()];
  keys.forEach((k, i) => k.forEach(c => assert.ok(!others(i).includes(c), `key colour ${c} is used elsewhere`)));
});

test('every variant has its pieces in the atlas (the up view may fall back to the down one)', () => {
  const has = (part: string, v: string, f: 'down' | 'up' | 'right', layer: string) => !!(parts.pieces[pieceKey(part, v, f, layer)] || (f === 'up' && parts.pieces[pieceKey(part, v, 'down', layer)]));
  for (const f of ['down', 'up', 'right'] as const) {
    for (const r of LOOK_SLOTS.race) assert.ok(has('head', r, f, 'base'), `head ${r} ${f}`);
    for (const o of LOOK_SLOTS.outfit) for (const p of [['body', 'base'], ['leg', 'base'], ['arm', 'hang'], ['arm', 'up']]) assert.ok(has(p[0], o, f, p[1]), `${p.join(' ')} ${o} ${f}`);
    for (const h of LOOK_SLOTS.hair.filter(h => h !== 'none')) assert.ok(has('hair', h, f, 'front'), `hair ${h} ${f}`);
    for (const b of LOOK_SLOTS.beard.filter(b => b !== 'none')) if (f !== 'up') assert.ok(has('beard', b, f, 'base'), `beard ${b} ${f}`);
  }
  assert.ok(parts.pieces[pieceKey('arm', 'tunic', 'right', 'fwd')]);
  assert.ok(fs.statSync(path.join(dir, 'parts.png')).size < 20000, 'the shared atlas stays small');
});

test('baking makes a sheet in the hand-made layout: 72x62 cells, idle/walk/atk per direction, cast and emotes', () => {
  const { pixels, info } = bakeLook(lookId(DEFAULT_LOOK), atlas, parts, 'Ana');
  assert.equal(info.name, 'Ana');
  assert.equal(info.w, CELL_W);
  assert.equal(info.h, CELL_H);
  for (const a of ['idle', 'walk', 'atk']) for (const d of ['down', 'up', 'left', 'right']) assert.ok(info.anims[`${a}_${d}`]?.length >= 2, `${a}_${d}`);
  for (const a of ['cast', 'wave', 'cheer']) assert.ok(info.anims[a]?.length >= 2, a);
  for (const frames of Object.values(info.anims)) {
    for (const [x, y] of frames) {
      assert.ok(x + CELL_W <= pixels.w && y + CELL_H <= pixels.h);
      assert.ok(colours(pixels, x, y, CELL_W, CELL_H).size > 5, `frame at ${x},${y} is drawn`);
    }
  }
  // feet on the bottom rows, like the hand-made sprites (so tokens stand on their square the same way)
  const [x0, y0] = info.anims.idle_down[0];
  const rowFilled = (y: number) => [...Array(CELL_W).keys()].some(x => pixels.data[((y0 + y) * pixels.w + x0 + x) * 4 + 3]);
  assert.ok(rowFilled(CELL_H - 2) && !rowFilled(0), 'stands on the bottom of the cell');
});

test('left frames are the right ones mirrored', () => {
  const { pixels: p, info } = bakeLook(lookId({ hair: 'long' }), atlas, parts);
  const [rx, ry] = info.anims.walk_right[0];
  const [lx, ly] = info.anims.walk_left[0];
  for (let y = 0; y < CELL_H; y++) for (let x = 0; x < CELL_W; x++) {
    const a = ((ry + y) * p.w + rx + x) * 4, b = ((ly + y) * p.w + lx + CELL_W - 1 - x) * 4;
    for (let k = 0; k < 4; k++) assert.equal(p.data[a + k], p.data[b + k]);
  }
});

test('colour choices swap the key ramps for the chosen ones; clothes keep their colours', () => {
  for (const [slot, table] of Object.entries(COLOR_SLOTS)) {
    const pick = Object.keys(table)[2];
    const look = { ...DEFAULT_LOOK, hair: 'short', [slot]: pick };
    const c = colours(bakeLook(lookId(look), atlas, parts).pixels);
    const key = Object.values(table)[0].filter(x => !table[pick].includes(x));
    assert.ok(key.every(x => !c.has(x)), `${slot}: no key colour left`);
    assert.ok(table[pick].some(x => c.has(x)), `${slot}: chosen ramp used`);
    assert.ok(FIXED.tunic.some(x => c.has(x)), 'the tunic keeps its green');
  }
});

test('shape choices change the drawing', () => {
  const sheet = (l: object) => Buffer.from(bakeLook(lookId(l), atlas, parts).pixels.data).toString('base64');
  const base = sheet({});
  for (const [slot, opts] of Object.entries(LOOK_SLOTS)) for (const o of opts.slice(1)) assert.notEqual(sheet({ [slot]: o }), base, `${slot}=${o}`);
});
