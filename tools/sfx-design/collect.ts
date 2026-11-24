// Copies the ingredients the recipes use (sources.ts) out of the raw sample folders into
// tools/sfx-design/sources/<key>.flac: mono, 48 kHz, lossless, cut to `max` seconds, so the pipeline needs
// nothing outside the repo.   node tools/sfx-design/collect.ts <raw root> [--force]
// <raw root> holds the unpacked packs as sfx-x2/... and sfx-x/... (the paths in sources.ts).
import fs from 'node:fs';
import path from 'node:path';
import { decode, peakOf, scale, slice, SR, writeFlac } from './dsp.ts';
import { SRC } from './sources.ts';

const root = process.argv[2];
if (!root) {
  console.error('usage: node tools/sfx-design/collect.ts <raw root> [--force]');
  process.exit(1);
}
const out = path.resolve(import.meta.dirname, 'sources'), force = process.argv.includes('--force');
let made = 0;
for (const [key, s] of Object.entries(SRC)) {
  const dst = path.join(out, `${key}.flac`);
  if (!force && fs.existsSync(dst)) continue;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const b = decode(path.join(root, s.file));
  const part = slice(b, Math.round((s.from ?? 0) * SR), Math.round((s.max ?? 2) * SR)), pk = peakOf(part).peak;
  writeFlac(pk > 0.98 ? scale(part, 0.98 / pk) : part, dst); // 16-bit: float sources that peak over 0 dBFS come down first (layers are normalized anyway)
  made++;
}
const keep = new Set(Object.keys(SRC).map(k => path.join(out, `${k}.flac`)));
const walk = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const stale = walk(out).filter(f => !keep.has(f));
for (const f of stale) fs.rmSync(f);
console.log(`${made} copied, ${stale.length} unused removed, ${keep.size} sources`);
