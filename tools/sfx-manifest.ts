// Rebuilds assets/sfx/index.json from the sample folders (assets/sfx/<cue>/*.ogg|wav|mp3) and lists which cues
// have samples. The server answers /assets/sfx/index.json live from the folders, so the file is a static copy
// for anything that serves assets/ without it.   node tools/sfx-manifest.ts [--check]   (--check: write nothing)
import fs from 'node:fs';
import path from 'node:path';
import { CUES, isCue } from '../client/src/audio/cues.ts';
import { sfxManifest } from '../server/sfxbank.ts';

const dir = path.resolve(import.meta.dirname, '..', 'assets', 'sfx');
const all = sfxManifest(dir), unknown = Object.keys(all).filter(n => !isCue(n));
const manifest = Object.fromEntries(Object.entries(all).filter(([n]) => isCue(n)));
const have = Object.keys(manifest);
for (const n of unknown) console.warn(`not a cue name, skipped: ${n}`);
console.log(`${have.length} of ${CUES.length} cues have samples (${have.reduce((n, c) => n + manifest[c].length, 0)} files)`);
for (const c of have) console.log(`  ${c}: ${manifest[c].length}`);
if (process.argv.includes('--check')) console.log(`synthesized: ${CUES.filter(c => !manifest[c]).join(', ') || 'none'}`);
else {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(manifest, null, 1) + '\n');
  console.log(`wrote ${path.relative(process.cwd(), path.join(dir, 'index.json'))}`);
}
