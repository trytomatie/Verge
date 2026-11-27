// Renders the built-in music (shared/audio.ts TRACKS) into assets/music/<id>.ogg and checks each loop point.
//   node tools/music/build.mjs            every track
//   node tools/music/build.mjs skirmish   one track
// Needs ffmpeg on PATH. Fetches the GeneralUser GS soundfont into tools/music/sf/ on the first run.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TRACKS } from '../../shared/audio.ts';

const HERE = import.meta.dirname;
const OUT = path.join(HERE, '..', '..', 'assets', 'music');
const SF = path.join(HERE, 'sf', 'GeneralUser-GS.sf2');
const SF_URL = 'https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2';
// track id -> song file and variant (a song can render more than one track)
const SONGS = {
  'bagpipe-brawl': ['battle-march', 'crazy'], 'steel-drum-showdown': ['final-boss', 'crazy'],
  'chiptune-village': ['village', 'crazy'], 'metal-tavern': ['tavern-jig', 'crazy'], 'calypso-forest': ['forest-path', 'crazy'],
  'funhouse-dungeon': ['dungeon-depths', 'crazy'], 'sad-cowboy': ['campfire', 'crazy'],
  'circus-storm': ['rising-storm', 'crazy'],
};

if (!fs.existsSync(SF)) {
  console.log('fetching the soundfont (32 MB)...');
  const r = await fetch(SF_URL);
  if (!r.ok) throw new Error(`soundfont download failed: ${r.status}`);
  fs.mkdirSync(path.dirname(SF), { recursive: true });
  fs.writeFileSync(SF, Buffer.from(await r.arrayBuffer()));
}

// the loop point: the jump from the last sample to the first, next to the biggest jump inside the song
function seam(wav) {
  const b = fs.readFileSync(wav), n = (b.length - 44) / 4, s = (i, c) => b.readInt16LE(44 + i * 4 + c * 2);
  let inside = 0;
  for (let i = 1; i < n; i++) inside = Math.max(inside, Math.abs(s(i, 0) - s(i - 1, 0)));
  return { jump: Math.max(Math.abs(s(0, 0) - s(n - 1, 0)), Math.abs(s(0, 1) - s(n - 1, 1))), inside };
}

const only = process.argv[2];
const ids = TRACKS.map(t => t.id).filter(id => !only || id === only);
if (!ids.length) throw new Error(`no track ${only}; known: ${TRACKS.map(t => t.id).join(', ')}`);
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-music-'));
try {
  for (const id of ids) {
    const [song, variant] = SONGS[id] || [id];
    const wav = path.join(tmp, `${id}.wav`);
    execFileSync(process.execPath, [path.join(HERE, 'songs', `${song}.mjs`), wav, ...(variant ? [variant] : [])], { stdio: 'inherit' });
    const { jump, inside } = seam(wav);
    if (jump > inside / 2) throw new Error(`${id}: the loop point jumps ${jump} (inside the song at most ${inside}): it would click`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libvorbis', '-q:a', '5', path.join(OUT, `${id}.ogg`)]);
    console.log(`  -> assets/music/${id}.ogg (loop point jump ${jump}, inside up to ${inside})`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
