// Builds the Windows app icon (desktop/build/icon.ico) from a pixel-art PNG: cropped to its pixels, made
// square, then each size nearest-neighbour: integer scale where it fits (256: 6x, 48: 1x, padded), plain
// nearest-neighbour sampling below the art's size (32, 16). No smoothing anywhere.
// `node tools/make-icon.ts [source.png] [out.ico]`   (default: the gold d20 from the UI icons)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const src = process.argv[2] || path.join(root, 'assets/ui/1x/icon_dice_d20.png');
const out = process.argv[3] || path.join(root, 'desktop/build/icon.ico');
const SIZES = [16, 32, 48, 256];

interface Img {
  w: number;
  h: number;
  px: Buffer; // RGBA
}

/** 8-bit RGBA, non-interlaced PNGs only (what the art pipeline writes). */
function decodePng(buf: Buffer): Img {
  if (buf.readUInt32BE(12) !== 0x49484452) throw new Error('not a PNG');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (buf[24] !== 8 || buf[25] !== 6 || buf[28] !== 0) throw new Error('need an 8-bit RGBA, non-interlaced PNG');
  const idat: Buffer[] = [];
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8);
    if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * 4);
  const stride = w * 4;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, px };
}

const crc32 = (b: Buffer) => zlib.crc32(b);
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng({ w, h, px }: Img): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Crops to the non-transparent pixels and pads to a square. */
function squareCrop(img: Img): Img {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      if (img.px[(y * img.w + x) * 4 + 3]) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, s = Math.max(cw, ch);
  const px = Buffer.alloc(s * s * 4);
  const ox = (s - cw) >> 1, oy = (s - ch) >> 1;
  for (let y = 0; y < ch; y++) img.px.copy(px, ((y + oy) * s + ox) * 4, ((y + y0) * img.w + x0) * 4, ((y + y0) * img.w + x1 + 1) * 4);
  return { w: s, h: s, px };
}

/** The square art at `size`: integer scale centred when it fits, else nearest-neighbour sampling. */
function resize(img: Img, size: number): Img {
  const k = Math.floor(size / img.w);
  const drawn = k >= 1 ? img.w * k : size;
  const off = (size - drawn) >> 1;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < drawn; y++)
    for (let x = 0; x < drawn; x++) {
      const sx = Math.floor((x * img.w) / drawn), sy = Math.floor((y * img.h) / drawn);
      img.px.copy(px, ((y + off) * size + x + off) * 4, (sy * img.w + sx) * 4, (sy * img.w + sx) * 4 + 4);
    }
  return { w: size, h: size, px };
}

/** An .ico holding one PNG per size (Windows Vista and later read PNG entries at any size). */
function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head[e] = size >= 256 ? 0 : size;
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map(p => p.data)]);
}

const art = squareCrop(decodePng(fs.readFileSync(src)));
const pngs = SIZES.map(size => ({ size, data: encodePng(resize(art, size)) }));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, ico(pngs));
fs.writeFileSync(out.replace(/\.ico$/, '.png'), pngs[pngs.length - 1].data); // 256 px, for a look
console.log(`${out}: ${SIZES.join(', ')} px from ${path.relative(root, src)} (${art.w} px square)`);
