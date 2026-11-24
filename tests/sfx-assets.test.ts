// The designed game sounds in assets/sfx (rendered by tools/sfx-design/render.ts): every cue has at least three
// variants, every file is Ogg Vorbis, and (when ffmpeg is on PATH) the first variant of each cue peaks under -1 dBFS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CUES } from '../client/src/audio/cues.ts';
import { sfxManifest } from '../server/sfxbank.ts';

const dir = path.resolve(import.meta.dirname, '..', 'assets', 'sfx');
const manifest = sfxManifest(dir);

test('every cue has at least three designed variants, all Ogg', () => {
  for (const cue of CUES) {
    const files = manifest[cue] || [];
    assert.ok(files.length >= 3, `${cue}: ${files.length} variants`);
    for (const f of files) assert.equal(fs.readFileSync(path.join(dir, cue, f)).subarray(0, 4).toString('latin1'), 'OggS', `${cue}/${f}`);
  }
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('the first variant of every cue peaks under -1 dBFS', { skip: !hasFfmpeg && 'ffmpeg not on PATH' }, () => {
  for (const cue of CUES) {
    const file = path.join(dir, cue, manifest[cue][0]);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, `${cue}: ffmpeg failed`);
    const b = r.stdout as Buffer, x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    let peak = 0;
    for (const v of x) peak = Math.max(peak, Math.abs(v));
    assert.ok(20 * Math.log10(peak) < -1, `${cue}: peak ${(20 * Math.log10(peak)).toFixed(2)} dBFS`);
  }
});
