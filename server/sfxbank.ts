// The game-event sound samples: assets/sfx/<cue>/*.ogg|wav|mp3, one folder per cue (names in
// client/src/audio/cues.ts CUES). sfxManifest lists them as { cue: [file, ...] }; the server answers
// /assets/sfx/index.json with it live (app.ts), tools/sfx-manifest.ts writes it to the file for builds.
import fs from 'node:fs';
import path from 'node:path';

export const SFX_EXT = /\.(ogg|wav|mp3)$/i;

/** { folder: files } of every folder with sound files (sorted). The client ignores folders that name no cue. */
export function sfxManifest(dir: string): Record<string, string[]> {
  const manifest: Record<string, string[]> = {};
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  } catch {
    return manifest;
  }
  for (const n of names) {
    const files = fs.readdirSync(path.join(dir, n)).filter(f => SFX_EXT.test(f)).sort();
    if (files.length) manifest[n] = files;
  }
  return manifest;
}
