import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { castFx, GLYPHS, SPELL_FX, spellFxOf, STAFF_FX, type SpellFx } from '../client/src/map/spellfx.ts';
import type { Effects } from '../client/src/map/effects.ts';
import { SPELLS } from '../shared/spells.ts';

test('staff spells have their own look, and every effect sheet a look names is in assets/sprites', () => {
  const STAFF_SPELLS = ['cone of cold', 'ice storm', 'wall of ice', 'wall of fire', 'wall of force', 'wall of thorns', 'globe of invulnerability',
    'hold monster', 'levitate', 'ray of enfeeblement', 'mass cure wounds', 'giant insect', 'insect plague', 'conjure elemental', 'passwall',
    'telekinesis', 'enlarge/reduce', 'awaken', 'barkskin', 'locate animals or plants', 'speak with plants', 'pass without trace'];
  for (const k of STAFF_SPELLS) {
    assert.ok(SPELLS[k], `${k} is a spell`);
    assert.ok(SPELL_FX[k]?.sprite, `${k}: its own sheet look`);
  }
  const index = JSON.parse(fs.readFileSync(new URL('../assets/sprites/index.json', import.meta.url), 'utf8')) as { kind: string; id: string; anims: Record<string, unknown> }[];
  const anims = new Set(index.filter(s => s.kind === 'fx').flatMap(s => Object.keys(s.anims)));
  for (const [k, f] of Object.entries(SPELL_FX)) for (const n of [f.sprite, f.sprite2]) if (n) assert.ok(anims.has(n), `${k}: no fx anim ${n}`);
  for (const n of STAFF_FX) assert.ok(anims.has(n), `staff power: no fx anim ${n}`);
  for (const s of index.filter(s => s.kind === 'fx')) assert.ok(fs.existsSync(new URL(`../assets/sprites/${s.id}.png`, import.meta.url)), `${s.id}.png`);
});

test('every spell resolves to a look (hand-tuned or derived from its data); only fire spells use the fire sheet', () => {
  for (const k of Object.keys(SPELLS)) {
    const f = spellFxOf(k);
    assert.ok(f, `no look for ${k}`);
    if (f.s === 'sheet') assert.equal(SPELLS[k].type, 'fire', k);
  }
  for (const [k, f] of Object.entries(SPELL_FX)) if (f.glyph) assert.ok(GLYPHS[f.glyph], `${k}: glyph ${f.glyph}`);
  assert.equal(spellFxOf('Fireball')?.s, 'sheet');
  assert.equal(spellFxOf('magic missile')?.s, 'darts');
  assert.equal(spellFxOf('ray of frost')?.s, 'beam');
  assert.equal(spellFxOf('sacred flame')?.c, spellFxOf('bless')?.c); // both holy gold
  assert.equal(spellFxOf('holy ward')?.s, 'aura'); // not in the rules table but clearly magic
  assert.equal(spellFxOf('slash'), null); // not a spell: the weapon/sheet effects decide
  assert.equal(spellFxOf('flask'), null);
});

test('hand-tuned looks are distinct: no two share recipe, colours and picture', () => {
  const sig = (f: SpellFx) => [f.s, f.c, f.c2, f.glyph, f.sigil, f.r, f.spread, f.sprite].join('|');
  const seen = new Map<string, string>();
  for (const [k, f] of Object.entries(SPELL_FX)) {
    if (f.s === 'sheet') continue;
    assert.ok(!seen.has(sig(f)), `${k} looks like ${seen.get(sig(f))}`);
    seen.set(sig(f), k);
  }
});

test('castFx runs every look, returns when it lands and stays within the particle budget', () => {
  let n = 0;
  // a stand-in Effects that counts particles: sparks 1, trails per point, pictures per pixel, the rest ~30
  const fx = new Proxy({}, { get: (_t, p) => (p === 'spark' ? () => n++ : (...a: unknown[]) => {
    n += p === 'trail' ? (a[0] as unknown[]).length : p === 'glyph' ? (a[0] as string[]).join('').replace(/\./g, '').length : 30;
    const end = a.find(x => typeof x === 'function') as ((p: object, t: number) => void) | undefined; end?.({ x: 0, y: 0 }, 0); }) }) as unknown as Effects;
  const from = { x: 100, y: 100 }, to = { x: 600, y: 300 };
  for (const k of new Set([...Object.keys(SPELLS), ...Object.keys(SPELL_FX)])) {
    const f = spellFxOf(k)!;
    n = 0;
    const hit = castFx(fx, f, { u: 100, from, to, t0: 1000, k: 0, point: false });
    if (f.s !== 'sheet' && f.s !== 'blink' && SPELLS[k] && (SPELLS[k].dmg || SPELLS[k].kind === 'heal')) assert.ok(hit !== undefined && hit >= 1000, `${k} lands`);
    assert.ok(n < 400, `${k}: ${n} particles`);
    castFx(fx, f, { u: 100, from: null, to, t0: 0, k: 1, point: true }); // no caster, an aim point
  }
});
