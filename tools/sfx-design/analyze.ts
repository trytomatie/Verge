// Prints the measurements of any audio files (for picking ingredients and checking renders by numbers):
//   node tools/sfx-design/analyze.ts <file>... [--env]
// dur, peak, peak time, attack, loudness (max momentary / short-term), crest, centroid, band shares, 2-5 kHz spike,
// and with --env the peak dB per 25 ms.
import path from 'node:path';
import { decode } from './dsp.ts';
import { envelope, measure } from './measure.ts';

const files = process.argv.slice(2).filter(a => !a.startsWith('--'));
const env = process.argv.includes('--env');
for (const f of files) {
  try {
    const b = decode(f), m = measure(b), bd = m.bands;
    console.log(
      `${path.basename(f).slice(0, 60).padEnd(60)} ${m.dur.toFixed(2)}s pk ${m.peakDb.toFixed(1)} @${m.peakMs.toFixed(0)}ms on ${m.onsetMs.toFixed(0)} att ${m.attackMs.toFixed(0)} ` +
        `M ${m.lufsM.toFixed(1)} cr ${m.crest.toFixed(1)} cen ${m.centroid.toFixed(0)} sub ${bd.sub} low ${bd.low} mid ${bd.mid} pres ${bd.pres} air ${bd.air} spk ${m.spike.toFixed(0)}`,
    );
    if (env) console.log('   ' + envelope(b, 25, 40).join(' '));
  } catch (e) {
    console.log(`${f}: ${(e as Error).message.slice(0, 200)}`);
  }
}
