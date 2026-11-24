// The game-event sound engine's pure part (client/src/audio/cues.ts), the sample manifest (server/sfxbank.ts),
// the damage type on damage events and the DM's sound space on a scene.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  animCue, armoredOf, CUES, damageCues, distGain, elementOf, ELEMENTS, footfalls, isCue, jitter, onView, panOf, pickVariant, placeOf,
  reverbOf, rollCues, spaceOf, specOf, stepCycle, surfaceOf, turnCue, typeElement, Voices,
} from '../client/src/audio/cues.ts';
import { sfxManifest } from '../server/sfxbank.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

/** A repeatable rng over the given values (cycled). */
const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length];
};

test('cue list: every element has a charge and an impact, every name is unique and has a spec', () => {
  for (const e of ELEMENTS) assert.ok(CUES.includes(`spell.charge.${e}`) && CUES.includes(`spell.impact.${e}`), e);
  assert.equal(new Set(CUES).size, CUES.length);
  for (const c of CUES) {
    const s = specOf(c);
    assert.ok(s.gain > 0 && s.gain <= 1 && s.cap >= 1 && s.len > 0, c);
  }
  assert.ok(isCue('hit.flesh') && !isCue('hit.banana'));
  assert.ok(specOf('ui.click').ui && specOf('ui.click').gain < specOf('hit.flesh').gain / 4, 'UI clicks stay quiet');
  assert.ok(specOf('step.stone').gain < 0.25, 'footsteps stay quiet');
  assert.ok(specOf('crit').duck > 0 && specOf('spell.impact.thunder').duck > 0 && !specOf('hit.flesh').duck);
});

test('pickVariant: never the same variant twice running, every other one reachable', () => {
  assert.equal(pickVariant(1, 0), 0);
  assert.equal(pickVariant(0, -1), 0);
  for (let last = 0; last < 4; last++) {
    const seen = new Set<number>();
    for (const r of [0, 0.2, 0.4, 0.6, 0.8, 0.999]) {
      const i = pickVariant(4, last, () => r);
      assert.notEqual(i, last);
      assert.ok(i >= 0 && i < 4);
      seen.add(i);
    }
    assert.equal(seen.size, 3, `from ${last} the other three come up`);
  }
  // a long random run never repeats
  let last = -1;
  for (let k = 0; k < 500; k++) {
    const i = pickVariant(3, last);
    assert.notEqual(i, last);
    last = i;
  }
  assert.equal(pickVariant(5, -1, () => 0.999), 4, 'no last: any of them');
});

test('jitter: pitch within ±spread, gain only down', () => {
  const s = { ...specOf('hit.flesh'), pitch: 0.06, vol: 0.15 };
  assert.deepEqual(jitter(s, seq(0)), { rate: 0.94, gain: 1 });
  const hi = jitter(s, seq(0.99999, 0.99999));
  assert.ok(hi.rate <= 1.06 && hi.rate > 1.059 && hi.gain >= 0.85 && hi.gain < 0.851);
});

test('Voices: cooldown per cue, cap per cue, a global cap, and voices free up when they end', () => {
  const v = new Voices(5);
  const s = { cooldown: 50, cap: 2, len: 0.5 };
  assert.ok(v.start('hit', s, 0));
  assert.ok(!v.start('hit', s, 20), 'inside the cooldown');
  assert.ok(v.start('hit', s, 60));
  assert.ok(!v.start('hit', s, 200), 'cap 2 reached');
  assert.ok(v.start('miss', s, 200), 'another cue has its own cap');
  assert.ok(v.start('hit', s, 600), 'the first hit ended at 500');
  // ten hits in one frame: only the cap plays
  const w = new Voices(24), burst = Array.from({ length: 10 }, () => w.start('hit.flesh', specOf('hit.flesh'), 1000)).filter(Boolean).length;
  assert.equal(burst, 1, 'same moment: the cooldown lets one through');
  const z = new Voices(24);
  let n = 0;
  for (let t = 0; t < 400; t += 41) n += z.start('hit.flesh', specOf('hit.flesh'), t) ? 1 : 0;
  assert.equal(n, specOf('hit.flesh').cap, 'a fast burst stops at the cap');
  const g = new Voices(3);
  const free = { cooldown: 0, cap: 10, len: 1 };
  assert.deepEqual([1, 2, 3, 4].map(i => g.start(`c${i}`, free, 0)), [true, true, true, false]);
  assert.equal(g.playing, 3);
});

test('pan and distance: gentle stereo across the view, quieter far away, never silent', () => {
  assert.equal(panOf(500, 1000), 0);
  assert.equal(panOf(0, 1000), -0.6);
  assert.equal(panOf(1000, 1000), 0.6);
  assert.equal(panOf(-400, 1000), -0.6, 'off screen: clamped');
  assert.equal(panOf(750, 1000), 0.3);
  assert.equal(panOf(10, 0), 0);
  assert.equal(distGain(0), 1);
  assert.equal(distGain(4), 1);
  assert.ok(distGain(10) < 1 && distGain(10) > distGain(20));
  assert.equal(distGain(500), 0.3);
  const p = placeOf(900, 300, 500, 300, 1000, 50); // 8 squares to the right
  assert.ok(Math.abs(p.pan - 0.48) < 1e-9);
  assert.equal(p.gain, distGain(8));
  assert.ok(onView(10, 10, 100, 100) && !onView(-50, 10, 100, 100) && onView(-30, 10, 100, 100, 40));
});

test('spaceOf: the DM wins, then the name, then the ambience, then darkness; indoor by default', () => {
  assert.equal(spaceOf({ name: 'Cellar', space: 'outdoor' }), 'outdoor');
  assert.equal(spaceOf({ name: 'The Old Cellar' }), 'cave');
  assert.equal(spaceOf({ name: 'Goblin caves' }), 'cave');
  assert.equal(spaceOf({ name: 'Forest road' }), 'outdoor');
  assert.equal(spaceOf({ name: 'Rusty Anchor Tavern' }), 'indoor');
  assert.equal(spaceOf({ name: 'Höhle des Drachen' }), 'cave');
  assert.equal(spaceOf({ name: 'Somewhere' }, ['proc:dungeon']), 'cave');
  assert.equal(spaceOf({ name: 'Somewhere' }, ['proc:rain']), 'outdoor');
  assert.equal(spaceOf({ name: 'Somewhere' }, ['proc:fire']), 'indoor');
  assert.equal(spaceOf({ name: 'Somewhere', light: 'dark' }), 'cave');
  assert.equal(spaceOf({ name: 'Somewhere' }), 'indoor');
  assert.equal(spaceOf(undefined), 'indoor');
});

test('reverbOf: outdoor dry and short, a cave long and wet, indoor between', () => {
  const o = reverbOf('outdoor'), i = reverbOf('indoor'), c = reverbOf('cave');
  assert.ok(o.wet < i.wet && i.wet < c.wet);
  assert.ok(o.seconds < i.seconds && i.seconds < c.seconds);
});

test('surfaceOf: puddles splash, then the name, then the room', () => {
  const sc = { name: 'Bakery', surfaces: { '3,4': { k: 'water' }, '5,5': { k: 'ice' } } };
  assert.equal(surfaceOf(sc, 3, 4, 'indoor'), 'water');
  assert.equal(surfaceOf(sc, 5, 5, 'indoor'), 'stone');
  assert.equal(surfaceOf(sc, 0, 0, 'indoor'), 'wood');
  assert.equal(surfaceOf({ name: 'Dark forest' }, 0, 0, 'outdoor'), 'grass');
  assert.equal(surfaceOf({ name: 'The Old Inn' }, 0, 0, 'indoor'), 'wood');
  assert.equal(surfaceOf({ name: 'Temple of Pelor' }, 0, 0, 'indoor'), 'stone');
  assert.equal(surfaceOf({ name: 'Crossroads' }, 0, 0, 'outdoor'), 'dirt');
  assert.equal(surfaceOf({ name: 'Crypt' }, 0, 0, 'cave'), 'stone');
});

test('footfalls: one at the start and at every half cycle; running sheets step faster', () => {
  const walk = stepCycle(8, 10, 125); // 8 frames at 10 fps = 800 ms a cycle
  assert.equal(walk, 800);
  assert.equal(stepCycle(3, undefined, 125), 500, 'old sheets: 1,2,3,2 at stepMs');
  assert.deepEqual([0, 399, 400, 799, 800, 1200].map(t => footfalls(t, walk)), [1, 1, 2, 2, 3, 4]);
  const run = stepCycle(8, 16, 125);
  assert.ok(footfalls(1600, run) > footfalls(1600, walk));
  assert.equal(footfalls(-5, walk), 0);
  assert.equal(footfalls(100, 0), 0);
});

test('elements: from the spell data, healing, schools, words; weapons have none', () => {
  assert.equal(elementOf('fire bolt'), 'fire');
  assert.equal(elementOf('Ray of Frost'), 'cold');
  assert.equal(elementOf('cure wounds'), 'healing');
  assert.equal(elementOf('magic missile'), 'force');
  assert.equal(elementOf('thunderwave'), 'thunder');
  assert.equal(elementOf('sacred flame'), 'radiant');
  assert.equal(elementOf('vicious mockery'), 'psychic');
  assert.equal(elementOf('misty step'), 'force', 'no damage type: by its school (conjuration)');
  assert.equal(elementOf('bless'), 'radiant', 'a buff shines');
  assert.equal(elementOf('charm person'), 'psychic', 'no type, not a buff: by its school (enchantment)');
  assert.equal(elementOf('fx_dagger'), null);
  assert.equal(elementOf('alchemist fire'), 'fire');
  assert.equal(typeElement('slashing'), null);
  assert.equal(typeElement('Fire damage'), 'fire');
  assert.equal(typeElement(undefined), null);
});

test('event -> cues: attacks, hits by kind, crits, misses, heals, spells, ticks', () => {
  assert.equal(animCue('atk'), 'swing.light');
  assert.equal(animCue('atk', 2), 'swing.heavy');
  assert.equal(animCue('shoot'), 'bow.release');
  assert.equal(animCue('cast'), null, 'casts sound with their fx');
  assert.equal(animCue('hurt'), null);
  const hit = { amount: 5 };
  assert.deepEqual(damageCues(hit, { by: 'melee' }), ['hit.flesh']);
  assert.deepEqual(damageCues(hit, { by: 'melee', armored: true }), ['hit.armor']);
  assert.deepEqual(damageCues({ ...hit, crit: true }, { by: 'melee' }), ['hit.flesh', 'crit']);
  assert.deepEqual(damageCues(hit, { by: 'ranged' }), ['arrow.hit']);
  assert.deepEqual(damageCues({ amount: 0, miss: true }, { by: 'melee' }), ['miss']);
  assert.deepEqual(damageCues({ amount: 0, miss: true }, { by: 'spell' }), [], 'a missed spell still lands its own impact');
  assert.deepEqual(damageCues({ amount: 7, heal: true }), ['heal']);
  assert.deepEqual(damageCues({ amount: 0, heal: true }), [], 'healing nothing makes no chime');
  assert.deepEqual(damageCues({ amount: 9, kind: 'fire' }, { landing: true }), [], 'the spell impact is the hit');
  assert.deepEqual(damageCues({ amount: 9, kind: 'fire', crit: true }, { by: 'spell' }), ['crit']);
  assert.deepEqual(damageCues({ amount: 3, kind: 'fire' }), ['spell.impact.fire'], 'burning on its own (a surface, a tick)');
  assert.deepEqual(damageCues({ amount: 3, kind: 'fire' }, { by: 'melee' }), ['hit.flesh'], 'a flaming blade is still a blade');
  assert.deepEqual(damageCues({ amount: 3 }), ['hit.flesh'], 'the DM changing HP');
  assert.ok(armoredOf({ sheet: { ac: 18 } }) && armoredOf({ sheet: { ac: 13, name: 'Skeleton' } }) && !armoredOf({ sheet: { ac: 12, name: 'Kobold' } }) && !armoredOf(undefined));
  assert.deepEqual(rollCues([{ sides: 20 }], 20), { n: 1, sting: 'dice.nat20' });
  assert.deepEqual(rollCues([{ sides: 20 }, { sides: 20, dropped: true }], 1), { n: 2, sting: 'dice.nat1' });
  assert.deepEqual(rollCues(Array.from({ length: 12 }, () => ({ sides: 6 })), null), { n: 8, sting: null });
  assert.equal(turnCue(true), 'turn.mine');
  assert.equal(turnCue(false), 'turn.start');
});

test('sfxManifest: sound files per folder, sorted; other files and empty folders left out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-sfx-'));
  try {
    assert.deepEqual(sfxManifest(path.join(dir, 'missing')), {});
    fs.mkdirSync(path.join(dir, 'hit.flesh'));
    fs.mkdirSync(path.join(dir, 'step.stone'));
    fs.mkdirSync(path.join(dir, 'crit'));
    for (const f of ['b.ogg', 'a.wav', 'notes.txt']) fs.writeFileSync(path.join(dir, 'hit.flesh', f), '');
    fs.writeFileSync(path.join(dir, 'step.stone', '1.MP3'), '');
    fs.writeFileSync(path.join(dir, 'index.json'), '{}');
    assert.deepEqual(sfxManifest(dir), { 'hit.flesh': ['a.wav', 'b.ogg'], 'step.stone': ['1.MP3'] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('damage events carry the damage type; the DM sets a scene\'s sound space', () => {
  const events: GameEvent[] = [];
  const s = makeState();
  const table = createTable(s, { rng: sides => sides, onEvent: e => events.push(e) });
  const DM = { role: 'dm' } as const;
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 1, y: 2 }).data as { token: string };
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  const dmg = events.find((e): e is Extract<GameEvent, { type: 'damage' }> => e.type === 'damage');
  assert.equal(dmg?.kind, 'piercing');
  assert.equal(table.act(DM, { type: 'sceneUpdate', id: 's1', space: 'cave' }).ok, true);
  assert.equal(table.state.scenes.s1.space, 'cave');
  assert.match(table.act(DM, { type: 'sceneUpdate', id: 's1', space: 'space' }).error || '', /outdoor, indoor or cave/);
  assert.equal(table.state.scenes.s1.space, 'cave');
  table.act(DM, { type: 'sceneUpdate', id: 's1', space: '' });
  assert.equal(table.state.scenes.s1.space, undefined);
  assert.ok(table.act({ role: 'player', id: 'p1' }, { type: 'sceneUpdate', id: 's1', space: 'cave' }).error);
});
