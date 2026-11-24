// Renders the designed game sounds from their recipes into assets/sfx/<cue>/<cue>-<n>.ogg (Vorbis q6, mono,
// 48 kHz), then decodes every file again and measures it (loudness, peak, attack, crest, bands).
//   node tools/sfx-design/render.ts [cue or prefix ...] [--wav <dir>] [--png <dir>] [--out <dir>]
// No cue names = all of them. --wav also writes WAV copies (a folder to listen through), --png a spectrogram of
// each cue's first variant. The table is printed and saved to tools/sfx-design/levels.txt on a full render.
// Ingredients come from tools/sfx-design/sources/ (see collect.ts); every render is seeded, so it is repeatable.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CUES, type CueName } from '../../client/src/audio/cues.ts';
import { decode, hash, rng, writeOgg, writeWav } from './dsp.ts';
import { render, used } from './design.ts';
import { SRC } from './sources.ts';
import { measure } from './measure.ts';
import { RECIPES, VARIANTS } from './recipes.ts';

const argv = process.argv.slice(2);
const opt = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flags = new Set(['--wav', '--png', '--out']);
const names = argv.filter((a, i) => !a.startsWith('--') && !flags.has(argv[i - 1]));
const root = path.resolve(import.meta.dirname, '..', '..');
const out = path.resolve(opt('--out') ?? path.join(root, 'assets', 'sfx'));
const wavDir = opt('--wav'), pngDir = opt('--png');
const cues = CUES.filter(c => !names.length || names.some(n => c === n || c.startsWith(n)));

const rows: string[] = [];
const credits = new Map<string, Set<string>>(); // library -> cues
const everUsed = new Set<string>();
const head = `${'cue'.padEnd(22)} n  lufsM(min..max)  lufsS  peak  att  crest  sub%  pres%  dur   lim`;
console.log(head);
for (const cue of cues) {
  const dir = path.join(out, cue);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (/\.(ogg|wav|mp3)$/i.test(f)) fs.rmSync(path.join(dir, f));
  const ms: ReturnType<typeof measure>[] = [];
  let lim = 0;
  used.clear();
  for (let v = 0; v < VARIANTS; v++) {
    const d = RECIPES[cue as CueName](v, rng(hash(`${cue}#${v}`)));
    const { buf, limitDb } = render(d);
    lim = Math.max(lim, limitDb);
    const file = path.join(dir, `${cue}-${v + 1}.ogg`);
    writeOgg(buf, file);
    ms.push(measure(decode(file)));
    if (wavDir) {
      fs.mkdirSync(wavDir, { recursive: true });
      writeWav(buf, path.join(wavDir, `${cue}-${v + 1}.wav`));
    }
    if (pngDir && v === 0) {
      fs.mkdirSync(pngDir, { recursive: true });
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-lavfi', 'showspectrumpic=s=900x420:legend=1:scale=log:fscale=log:color=intensity', path.join(pngDir, `${cue}.png`)]);
    }
  }
  for (const k of used) {
    everUsed.add(k);
    const lib = SRC[k].lib;
    if (!credits.has(lib)) credits.set(lib, new Set());
    credits.get(lib)!.add(cue);
  }
  const avg = (f: (m: (typeof ms)[0]) => number) => ms.reduce((s, m) => s + f(m), 0) / ms.length;
  const lo = Math.min(...ms.map(m => m.lufsM)), hi = Math.max(...ms.map(m => m.lufsM));
  const row =
    `${cue.padEnd(22)} ${ms.length}  ${avg(m => m.lufsM).toFixed(1).padStart(5)} (${lo.toFixed(1)}..${hi.toFixed(1)})  ${avg(m => m.lufsS).toFixed(1).padStart(5)}  ` +
    `${Math.max(...ms.map(m => m.peakDb)).toFixed(1).padStart(4)}  ${Math.max(...ms.map(m => m.attackMs)).toFixed(0).padStart(3)}  ${avg(m => m.crest).toFixed(1).padStart(5)}  ` +
    `${avg(m => m.bands.sub).toFixed(0).padStart(4)}  ${avg(m => m.bands.pres).toFixed(0).padStart(5)}  ${avg(m => m.dur).toFixed(2)}  ${lim.toFixed(1)}`;
  rows.push(row);
  console.log(row);
}
if (!names.length && out === path.join(root, 'assets', 'sfx')) {
  fs.writeFileSync(
    path.join(import.meta.dirname, 'levels.txt'),
    `# Measured from the encoded files by render.ts. lufsM: max momentary loudness (400 ms), lufsS: max short-term (3 s),\n` +
      `# peak: highest sample peak (dBFS) of the variants, att: slowest onset-to-peak (ms), crest: peak over loud-part RMS (dB),\n` +
      `# sub% / pres%: energy share under 120 Hz / in 2-5 kHz, dur: mean length (s), lim: most dB the limiter took off.\n${head}\n${rows.join('\n')}\n`,
  );
  const unused = Object.keys(SRC).filter(k => !everUsed.has(k));
  if (unused.length) console.warn(`sources.ts entries no recipe uses: ${unused.join(', ')}`);
  const synthOnly = cues.filter(c => ![...credits.values()].some(s => s.has(c)));
  const libs = [...credits.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  fs.writeFileSync(
    path.join(out, 'CREDITS.md'),
    `# Game sound credits\n\nThe sounds in these folders were designed for Verge by layering, processing and mixing short pieces of the\n` +
      `libraries below with synthesized layers (sub thumps, clicks, noise sweeps, bells, pads). Recipes and the exact\n` +
      `ingredient files: \`tools/sfx-design/\` (\`sources.ts\` names each file). Generated by \`tools/sfx-design/render.ts\`.\n\n` +
      `| Library | Used in |\n|---|---|\n${libs.map(([lib, cs]) => `| ${lib} | ${[...cs].map(c => `\`${c}\``).join(' ')} |`).join('\n')}\n` +
      (synthOnly.length ? `\nFully synthesized (no recordings): ${synthOnly.map(c => `\`${c}\``).join(' ')}.\n` : ''),
  );
}
