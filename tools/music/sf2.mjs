// Minimal SoundFont 2 reader: presets -> instrument zones -> samples, enough to play notes.
import fs from 'fs';

const G = {
  startOfs: 0, endOfs: 1, loopStartOfs: 2, loopEndOfs: 3, startCoarse: 4, endCoarse: 12,
  filterFc: 8, filterQ: 9, pan: 17, delayVol: 33, attackVol: 34, holdVol: 35, decayVol: 36,
  sustainVol: 37, releaseVol: 38, instrument: 41, keyRange: 43, velRange: 44,
  loopStartCoarse: 45, attenuation: 48, loopEndCoarse: 50, coarseTune: 51, fineTune: 52,
  sampleID: 53, sampleModes: 54, scaleTuning: 56, rootKey: 58,
};
const DEFAULTS = {
  [G.filterFc]: 13500, [G.delayVol]: -12000, [G.attackVol]: -12000, [G.holdVol]: -12000,
  [G.decayVol]: -12000, [G.releaseVol]: -12000, [G.scaleTuning]: 100, [G.rootKey]: -1,
};
// generators a preset zone may add to; ranges/ids are never summed
const ADDITIVE = new Set([G.filterFc, G.filterQ, G.pan, G.delayVol, G.attackVol, G.holdVol, G.decayVol,
  G.sustainVol, G.releaseVol, G.attenuation, G.coarseTune, G.fineTune, G.scaleTuning]);

function chunks(buf, start, end, out = {}) {
  let p = start;
  while (p + 8 <= end) {
    const id = buf.toString('ascii', p, p + 4), size = buf.readUInt32LE(p + 4);
    if (id === 'LIST' || id === 'RIFF') chunks(buf, p + 12, p + 8 + size, out);
    else out[id] = { start: p + 8, size };
    p += 8 + size + (size & 1);
  }
  return out;
}

export function loadSf2(path) {
  const buf = fs.readFileSync(path);
  const c = chunks(buf, 0, buf.length);
  const smpl = new Int16Array(buf.buffer.slice(buf.byteOffset + c.smpl.start, buf.byteOffset + c.smpl.start + c.smpl.size));
  const recs = (id, size, fn) => { const r = []; for (let p = c[id].start; p < c[id].start + c[id].size; p += size) r.push(fn(p)); return r; };
  const name = p => buf.toString('ascii', p, p + 20).replace(/\0.*$/, '');
  const phdr = recs('phdr', 38, p => ({ name: name(p), preset: buf.readUInt16LE(p + 20), bank: buf.readUInt16LE(p + 22), bag: buf.readUInt16LE(p + 24) }));
  const bag = id => recs(id, 4, p => buf.readUInt16LE(p));
  const gen = id => recs(id, 4, p => ({ op: buf.readUInt16LE(p), amt: buf.readInt16LE(p + 2), lo: buf[p + 2], hi: buf[p + 3] }));
  const pbag = bag('pbag'), pgen = gen('pgen'), ibag = bag('ibag'), igen = gen('igen');
  const inst = recs('inst', 22, p => ({ name: name(p), bag: buf.readUInt16LE(p + 20) }));
  const shdr = recs('shdr', 46, p => ({
    name: name(p), start: buf.readUInt32LE(p + 20), end: buf.readUInt32LE(p + 24),
    loopStart: buf.readUInt32LE(p + 28), loopEnd: buf.readUInt32LE(p + 32), rate: buf.readUInt32LE(p + 36),
    origPitch: buf[p + 40], pitchCorr: buf.readInt8(p + 41),
  }));

  // zones: list of {gens: Map(op -> gen)}; first zone without the terminal generator is global
  const zonesOf = (bags, gens, from, to, terminal) => {
    const zones = [];
    for (let b = from; b < to; b++) {
      const m = new Map();
      for (let g = bags[b]; g < bags[b + 1]; g++) m.set(gens[g].op, gens[g]);
      zones.push(m);
    }
    let global = null;
    if (zones.length && !zones[0].has(terminal)) global = zones.shift();
    return { global, zones: zones.filter(z => z.has(terminal)) };
  };
  const inRange = (z, g, op, v) => { const r = z.get(op) ?? g?.get(op); return !r || (v >= r.lo && v <= r.hi); };

  function presetList() { return phdr.slice(0, -1).map(p => `${p.bank}:${p.preset} ${p.name}`); }

  // returns the sample regions that sound for (key, vel 0-127)
  function regions(bank, program, key, vel) {
    const pi = phdr.findIndex(p => p.bank === bank && p.preset === program);
    if (pi < 0 || pi === phdr.length - 1) throw new Error(`no preset ${bank}:${program}`);
    const P = zonesOf(pbag, pgen, phdr[pi].bag, phdr[pi + 1].bag, G.instrument);
    const out = [];
    for (const pz of P.zones) {
      if (!inRange(pz, P.global, G.keyRange, key) || !inRange(pz, P.global, G.velRange, vel)) continue;
      const ii = pz.get(G.instrument).amt;
      const I = zonesOf(ibag, igen, inst[ii].bag, inst[ii + 1].bag, G.sampleID);
      for (const iz of I.zones) {
        if (!inRange(iz, I.global, G.keyRange, key) || !inRange(iz, I.global, G.velRange, vel)) continue;
        const v = op => {
          let x = iz.get(op)?.amt ?? I.global?.get(op)?.amt ?? DEFAULTS[op] ?? 0;
          if (ADDITIVE.has(op)) x += pz.get(op)?.amt ?? P.global?.get(op)?.amt ?? 0;
          return x;
        };
        const s = shdr[iz.get(G.sampleID).amt];
        const start = s.start + v(G.startOfs) + 32768 * v(G.startCoarse);
        const end = s.end + v(G.endOfs) + 32768 * v(G.endCoarse);
        const loopStart = s.loopStart + v(G.loopStartOfs) + 32768 * v(G.loopStartCoarse);
        const loopEnd = s.loopEnd + v(G.loopEndOfs) + 32768 * v(G.loopEndCoarse);
        const root = v(G.rootKey) >= 0 ? v(G.rootKey) : s.origPitch;
        const cents = (key - root) * v(G.scaleTuning) + v(G.coarseTune) * 100 + v(G.fineTune) + s.pitchCorr;
        const tc = op => 2 ** (v(op) / 1200);
        out.push({
          data: smpl, start, end, loopStart, loopEnd, loop: (v(G.sampleModes) & 1) === 1,
          ratio: 2 ** (cents / 1200) * s.rate,   // source samples per second at this key
          gain: 10 ** (-0.4 * v(G.attenuation) / 200),
          pan: Math.max(-1, Math.min(1, v(G.pan) / 500)),
          env: { delay: tc(G.delayVol), attack: tc(G.attackVol), hold: tc(G.holdVol), decay: tc(G.decayVol),
                 sustain: 10 ** (-Math.max(0, v(G.sustainVol)) / 200), release: tc(G.releaseVol) },
          cutoff: 8.176 * 2 ** (v(G.filterFc) / 1200),
        });
      }
    }
    return out;
  }
  return { presetList, regions };
}
