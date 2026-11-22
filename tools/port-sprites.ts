// Ports the Mithos sprite kit atlas (MithosPlayerBridge/sprites/sprites.json) into assets/sprites/:
// one <id>.png per sheet plus index.json ({id, name, kind, w, h, anims}). Re-runnable.
//   node tools/port-sprites.ts [path/to/sprites.json]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = process.argv[2] || 'C:/Users/Chris/RiderProjects/MithosPlayerBridge/sprites/sprites.json';
const out = path.join(ROOT, 'assets', 'sprites');

type Raw = { id: string; name: string; kind: string; w: number; h: number; png: string; a: string | Record<string, [number, number][]> };
const list: Raw[] = JSON.parse(fs.readFileSync(src, 'utf8'));
fs.mkdirSync(out, { recursive: true });

const index = list.map(s => {
  if (!/^[a-z0-9-]+$/i.test(s.id)) throw new Error(`Bad sprite id: ${s.id}`);
  fs.writeFileSync(path.join(out, `${s.id}.png`), Buffer.from(s.png, 'base64'));
  const anims = typeof s.a === 'string' ? JSON.parse(s.a) : s.a;
  return { id: s.id, name: s.name, kind: s.kind, w: s.w, h: s.h, anims };
});
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(`${index.length} sprites -> ${path.relative(ROOT, out)}`);
