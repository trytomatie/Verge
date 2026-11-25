// Install packed sheets from char.mjs into assets/sprites: copies <work>/<id>/<id>.png and puts its entry into
// index.json (replacing an existing id, keeping its name and kind; a new npc / fx goes after the last of its kind,
// a new player before the first non-player sprite).
//   node tools/pixellab/install.mjs <work dir> <id> [id...]   (env SPRITES=<dir> installs into another sprites folder,
//   e.g. a private campaign's sprites/, instead of assets/sprites)
import fs from 'node:fs';
import path from 'node:path';

const [work, ...ids] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const sdir = process.env.SPRITES ? path.resolve(process.env.SPRITES) : path.join(root, 'assets/sprites');
const idxFile = path.join(sdir, 'index.json');
const index = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
for (const id of ids) {
  const e = JSON.parse(fs.readFileSync(path.join(work, id, `${id}.json`), 'utf8'));
  fs.copyFileSync(path.join(work, id, `${id}.png`), path.join(sdir, `${id}.png`));
  const i = index.findIndex(s => s.id === id);
  if (i >= 0) { e.name = index[i].name; e.kind = index[i].kind; index[i] = e; }
  else if (e.kind !== 'player' && index.some(s => s.kind === e.kind)) index.splice(index.findLastIndex(s => s.kind === e.kind) + 1, 0, e);
  else { const k = index.findIndex(s => s.kind !== 'player'); index.splice(k < 0 ? index.length : k, 0, e); }
  console.log(i >= 0 ? 'replaced' : 'added', id, `${e.w}x${e.h}`);
}
fs.writeFileSync(idxFile, JSON.stringify(index, null, 1) + '\n');
