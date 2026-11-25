// Every spell's look on the map, in one table: spell key -> recipe (`s`), colours (c = body, c2 = bright),
// and a few knobs (r = squares, n = count, hit = the impact, glyph/sigil = the picture, w/jag/dur = beams).
// The recipes below draw them with the pixel-particle primitives of effects.ts; the 'sheet' ones use the fire
// sprite sheet in stage.ts. castFx returns when the spell lands, so damage numbers wait for it. Pure data +
// draw calls, no Pixi import, so tests can check the table.
import { SPELLS, type SpellDef } from '../../../shared/spells.ts';
import type { Effects } from './effects.ts';

type P = { x: number; y: number };
export type Style =
  | 'sheet' | 'bolt' | 'darts' | 'orb' | 'splash' | 'beam' | 'rays' | 'tether' | 'line' | 'zap' | 'lash' | 'touch' | 'column' | 'rise' | 'quick'
  | 'aura' | 'burst' | 'ring' | 'nova' | 'cone' | 'cloud' | 'puff' | 'vines' | 'sigil' | 'mark' | 'ward' | 'chains' | 'glyphs' | 'whisper'
  | 'bell' | 'blink' | 'weapon' | 'summon' | 'pulse' | 'shimmer' | 'rumble' | 'glow' | 'lights' | 'hand' | 'sparkle' | 'mend' | 'streak' | 'shout' | 'smite' | 'strike'
  | 'fx';
/** How an 'fx' look plays its sheet (`sprite`, made with PixelLab: tools/pixellab/fx.mjs): segments along a wall
 *  across the aim, copies filling a circle of `r` squares, on the target, on the caster, or flying as a shot
 *  (`sprite2` = the impact). `dur` = how long a looping sheet plays, `scale` = its size, `ground` = stands on the feet. */
export type Play = 'wall' | 'area' | 'on' | 'self' | 'shot';
export type Hit = 'burst' | 'frost' | 'shards' | 'drops' | 'cloud' | 'sparkle' | 'dark' | 'rise' | 'none';
export type Sigil = 'star' | 'tri' | 'diamond' | 'hex' | 'sun' | 'circle' | 'cross' | 'eye' | 'web';
export interface SpellFx {
  s: Style; c: number; c2: number;
  r?: number; n?: number; hit?: Hit; glyph?: keyof typeof GLYPHS; sigil?: Sigil; motion?: 'up' | 'down' | 'drift' | 'pop';
  cycle?: number[]; w?: number; jag?: number; dur?: number; spread?: number; sprite?: string; self?: boolean; // sprite: an effect sheet played along a cone; self: centred on the caster
  play?: Play; sprite2?: string; scale?: number; ground?: boolean; // the 'fx' recipe (see Play)
}

/* ---- pixel pictures ('#' = c, 'o' = c2) ---- */

export const GLYPHS = {
  heart: ['.##.##.', '#o#####', '#######', '.#####.', '..###..', '...#...'],
  z: ['####', '..#.', '.#..', '####'],
  note: ['..##', '..#o', '..#.', '###.', '###.'],
  bang: ['##', '##', '##', '..', '##'],
  plus: ['..#..', '..#..', '##o##', '..#..', '..#..'],
  bell: ['..#..', '.###.', '.#o#.', '.###.', '#####', '..#..'],
  hand: ['.#.#.#..', '.#.#.#..', '.#.#.#.#', '.######.', '#######.', '.#####..', '..####..'],
  sword: ['.......o', '......o.', '.....#..', '#...#...', '.#.#....', '..#.....', '.#.#....', '#.......'],
  leaf: ['..###', '.##o#', '##o#.', '#o#..', '#....'],
  paw: ['.#.#.', '#.#.#', '.....', '.###.', '#####', '.###.'],
  feather: ['...##', '..#o#', '.#o#.', '#o#..', '#....'],
  berry: ['..#..', '.ooo.', 'oo#oo', 'ooooo', '.ooo.'],
  rune: ['#.#', '###', '#.#', '#.#'],
  rune2: ['###', '#..', '###', '..#'],
  arrow: ['..#..', '.###.', '#####', '..#..', '..#..'],
  bird: ['#...#', '##.##', '.#o#.', '..#..'],
  smile: ['#...#', '.....', '#...#', '.###.'],
  link: ['.##.', '#..#', '#..#', '.##.'],
  skull: ['.###.', '#####', '#.#.#', '#####', '.#.#.'],
  drop: ['..#..', '.###.', '#####', '#o###', '.###.'],
  wing: ['#....', '##...', '###..', '####.', '.####'],
  lock: ['.##.', '#..#', '####', '#oo#', '####'],
  key: ['.##.....', '#..#####', '.##..#.#'],
  spark: ['#...#', '.#.#.', '..o..', '.#.#.', '#...#'],
  dagger: ['....o', '...#.', '..#..', '##...', '#....'],
  ha: ['#.#.###', '#.#.#.#', '###.###', '#.#.#.#', '#.#.#.#'],
  disk: ['.#####.', '#ooooo#', '.#####.'],
  horse: ['...##', '.####', '####.', '#..#.'],
};

/* ---- colours ---- */

type C2 = [number, number];
const FIRE: C2 = [0xf97316, 0xfde047], ICE: C2 = [0x38bdf8, 0xe0f2fe], FORCE: C2 = [0x8b5cf6, 0xf0abfc], SHOCK: C2 = [0x60a5fa, 0xffffff];
const GOLD: C2 = [0xfacc15, 0xfffbeb], THUNDER: C2 = [0x93c5fd, 0xffffff], NECRO: C2 = [0x7e22ce, 0xa3e635], POISON: C2 = [0x65a30d, 0xd9f99d];
const ACID: C2 = [0x84cc16, 0xecfccb], PSY: C2 = [0xc026d3, 0xf5d0fe], GREEN: C2 = [0x22c55e, 0xdcfce7], NATURE: C2 = [0x4d7c0f, 0xbef264];
const CHARM: C2 = [0xec4899, 0xfce7f3], ARCANE: C2 = [0x60a5fa, 0xf0f9ff], MIST: C2 = [0x94a3b8, 0xf1f5f9], DUST: C2 = [0xa8a29e, 0xf5f5f4];
export const PRISM = [0xef4444, 0xf97316, 0xfacc15, 0x22c55e, 0x3b82f6, 0xa855f7];

const L = (s: Style, [c, c2]: C2, o: Partial<SpellFx> = {}): SpellFx => ({ s, c, c2, ...o });

/** Hand-tuned looks; every other spell in SPELLS gets derivedFx (tests/spellfx.test.ts checks all resolve). */
export const SPELL_FX: Record<string, SpellFx> = {
  // cantrips
  'fire bolt': L('sheet', FIRE),
  'produce flame': L('sheet', FIRE),
  'ray of frost': L('beam', ICE, { w: 2, hit: 'frost' }),
  'chill touch': L('hand', [0x0f766e, 0x99f6e4], { hit: 'dark' }),
  'eldritch blast': L('beam', FORCE, { w: 3, jag: 0.06, dur: 380 }),
  'shocking grasp': L('zap', SHOCK),
  'thorn whip': L('lash', NATURE, { hit: 'shards' }),
  'sacred flame': L('column', GOLD),
  'toll the dead': L('bell', [0x6b21a8, 0xd1d5db]),
  'poison spray': L('puff', POISON),
  'vicious mockery': L('glyphs', PSY, { glyph: 'note', n: 4, motion: 'drift' }),
  'acid splash': L('splash', ACID, { hit: 'drops' }),
  'word of radiance': L('nova', GOLD, { r: 1, n: 1 }),
  'thunderclap': L('nova', THUNDER, { r: 1, n: 2 }),
  'sword burst': L('nova', FORCE, { r: 1, n: 3 }), // Xanathar's / Tasha's: the cheap ones; the rest derive
  'lightning lure': L('lash', SHOCK),
  'green-flame blade': L('zap', GREEN),
  'frostbite': L('puff', ICE),
  'guidance': L('aura', [0xfde68a, 0xffffff]),
  'spare the dying': L('rise', [0xcbd5e1, 0xffffff], { hit: 'cloud' }),
  'light': L('glow', [0xfde68a, 0xffffff]),
  'mage hand': L('hand', [0x67e8f9, 0xecfeff]),
  'prestidigitation': L('sparkle', [0xf0abfc, 0xffffff]),
  'minor illusion': L('shimmer', [0x67e8f9, 0xf5d0fe], { r: 0.7 }),
  'mending': L('mend', GOLD),
  'message': L('bolt', [0xbae6fd, 0xffffff], { r: 0.8, w: 0.5, hit: 'none' }), // r = bend, w = head size: a small curving wisp
  'druidcraft': L('glyphs', NATURE, { glyph: 'leaf', n: 4, motion: 'down' }),
  'thaumaturgy': L('rumble', DUST),
  'resistance': L('ward', MIST),
  'true strike': L('mark', [0xfde68a, 0xffffff], { sigil: 'cross' }),
  'friends': L('glyphs', [0xf9a8d4, 0xffffff], { glyph: 'smile', n: 2, motion: 'up' }),
  'dancing lights': L('lights', [0xfde047, 0xffffff]),
  // 1st level
  'magic missile': L('darts', FORCE),
  'guiding bolt': L('orb', GOLD, { hit: 'sparkle' }),
  'inflict wounds': L('touch', NECRO, { hit: 'dark' }),
  'witch bolt': L('tether', SHOCK, { w: 2, jag: 0.18, dur: 1300 }),
  'chromatic orb': L('orb', [0xffffff, 0xffffff], { cycle: PRISM }),
  'ray of sickness': L('beam', [0x65a30d, 0xecfccb], { w: 2, jag: 0.03, hit: 'cloud' }),
  'burning hands': L('cone', FIRE, { r: 3, n: 110, spread: 1, sprite: 'fire_explode' }),
  'thunderwave': L('cone', THUNDER, { r: 3, n: 80, spread: 1.6 }),
  'dissonant whispers': L('whisper', [0x6d28d9, 0xc4b5fd]),
  'cure wounds': L('touch', GREEN, { hit: 'rise' }),
  'healing word': L('quick', GREEN),
  'bless': L('sigil', GOLD, { sigil: 'star' }),
  'bane': L('sigil', [0x991b1b, 0xfca5a5], { sigil: 'tri' }),
  'shield of faith': L('ward', [0xfacc15, 0xdbeafe], { sigil: 'hex' }),
  'mage armor': L('ward', [0x818cf8, 0xe0e7ff], { sigil: 'diamond' }),
  "hunter's mark": L('mark', NATURE, { sigil: 'cross' }),
  'hex': L('mark', [0x7e22ce, 0xd8b4fe], { sigil: 'eye' }),
  'divine favor': L('sigil', [0xf59e0b, 0xfffbeb], { sigil: 'sun' }),
  'sleep': L('glyphs', [0x93c5fd, 0xe0e7ff], { glyph: 'z', n: 6, motion: 'drift', r: 2 }),
  'faerie fire': L('shimmer', [0xc084fc, 0xfce7f3], { r: 2 }),
  'entangle': L('vines', NATURE, { r: 2 }),
  'detect magic': L('pulse', [0xa78bfa, 0xede9fe], { r: 3, n: 3 }),
  'identify': L('mark', ARCANE, { sigil: 'eye' }),
  'feather fall': L('glyphs', [0xe5e7eb, 0xffffff], { glyph: 'feather', n: 5, motion: 'down' }),
  'find familiar': L('summon', [0x60a5fa, 0xe0f2fe], { glyph: 'bird' }),
  'comprehend languages': L('glyphs', GOLD, { glyph: 'rune', n: 4, motion: 'up' }),
  'speak with animals': L('glyphs', NATURE, { glyph: 'paw', n: 3, motion: 'up' }),
  'disguise self': L('shimmer', [0xa78bfa, 0xf5d0fe], { r: 0.6, hit: 'cloud' }),
  'silent image': L('shimmer', [0x67e8f9, 0xffffff], { r: 1.5 }),
  'fog cloud': L('cloud', [0x8b95a5, 0xaab3c0], { r: 4 }),
  'jump': L('glyphs', [0x34d399, 0xd1fae5], { glyph: 'arrow', n: 1, motion: 'up', hit: 'drops' }),
  'longstrider': L('streak', [0x2dd4bf, 0xccfbf1]),
  'expeditious retreat': L('streak', [0xfbbf24, 0xfef3c7], { n: 22 }),
  'charm person': L('glyphs', CHARM, { glyph: 'heart', n: 3, motion: 'up' }),
  'command': L('shout', [0xef4444, 0xfde68a]),
  'heroism': L('aura', [0xf59e0b, 0xfef3c7], { hit: 'sparkle' }),
  'sanctuary': L('sigil', [0xe5e7eb, 0xfffbeb], { sigil: 'circle' }),
  'protection from evil and good': L('ward', [0x38bdf8, 0xfffbeb], { sigil: 'star' }),
  'goodberry': L('glyphs', [0x15803d, 0xef4444], { glyph: 'berry', n: 5, motion: 'pop' }),
  'animal friendship': L('glyphs', CHARM, { glyph: 'paw', n: 2, motion: 'up', hit: 'sparkle' }),
  'alarm': L('bell', [0xfacc15, 0xfffbeb], { hit: 'none' }),
  'unseen servant': L('summon', MIST, { glyph: 'hand' }),
  // 2nd and 3rd level
  'shatter': L('ring', THUNDER, { r: 2, hit: 'shards' }),
  'scorching ray': L('rays', FIRE, { w: 2 }),
  'spiritual weapon': L('weapon', FORCE),
  'misty step': L('blink', MIST),
  'hold person': L('chains', [0xeab308, 0xfef9c3]),
  'aid': L('quick', GOLD),
  'fireball': L('sheet', FIRE),
  'lightning bolt': L('line', SHOCK, { r: 20 }),
  // iconic spells beyond the first set (the rest derive their look from their data: derivedFx)
  'shield': L('ward', [0x3b82f6, 0xdbeafe], { sigil: 'hex' }),
  'blade ward': L('ward', [0x64748b, 0xe2e8f0], { sigil: 'diamond' }),
  'armor of agathys': L('ward', ICE, { sigil: 'hex', hit: 'frost' }),
  'arms of hadar': L('vines', [0x3b0764, 0xa855f7], { r: 2, self: true }),
  'color spray': L('cone', [0xffffff, 0xffffff], { r: 3, n: 110, spread: 1, cycle: PRISM }),
  'hellish rebuke': L('column', [0xdc2626, 0xfdba74]),
  "tasha's hideous laughter": L('glyphs', [0xf472b6, 0xfef08a], { glyph: 'ha', n: 3, motion: 'drift' }),
  'searing smite': L('smite', FIRE),
  'thunderous smite': L('smite', THUNDER, { hit: 'burst' }),
  'wrathful smite': L('smite', PSY),
  'branding smite': L('smite', GOLD),
  'blinding smite': L('smite', [0xfef9c3, 0xffffff], { hit: 'sparkle' }),
  'false life': L('rise', [0x7e22ce, 0xd8b4fe]),
  'grease': L('cloud', [0x854d0e, 0xca8a04], { r: 1 }),
  'cloud of daggers': L('glyphs', [0xcbd5e1, 0xffffff], { glyph: 'dagger', n: 6, motion: 'drift', r: 0.6 }),
  'darkness': L('cloud', [0x0b0b12, 0x1f2937], { r: 3 }),
  'flame blade': L('weapon', FIRE),
  'flaming sphere': L('orb', FIRE),
  "melf's acid arrow": L('bolt', ACID, { hit: 'drops' }),
  'moonbeam': L('column', [0xbae6fd, 0xffffff]),
  'spike growth': L('vines', [0x78350f, 0xa3e635], { r: 3 }),
  'web': L('sigil', [0xd1d5db, 0xffffff], { sigil: 'web', r: 2 }),
  'blur': L('shimmer', [0x818cf8, 0xe0e7ff], { r: 0.5 }),
  'invisibility': L('shimmer', [0xe0f2fe, 0xffffff], { r: 0.5, hit: 'cloud' }),
  'mirror image': L('shimmer', [0xc4b5fd, 0xffffff], { r: 0.9 }),
  'warding bond': L('tether', [0xfacc15, 0xfffbeb], { w: 1, jag: 0, dur: 900 }),
  'gust of wind': L('cone', [0xe5e7eb, 0xffffff], { r: 8, n: 90, spread: 0.35 }),
  'prayer of healing': L('quick', [0x4ade80, 0xfef9c3]),
  'lesser restoration': L('rise', [0x5eead4, 0xf0fdfa]),
  'spirit guardians': L('pulse', GOLD, { r: 3, n: 2 }),
  'hypnotic pattern': L('shimmer', [0xf0abfc, 0xa5f3fc], { r: 3 }),
  'call lightning': L('strike', SHOCK),
  'counterspell': L('shout', [0x3b82f6, 0xdbeafe]),
  'haste': L('streak', [0xfde047, 0xffffff], { n: 24 }),
  'slow': L('streak', [0x6366f1, 0xc7d2fe], { n: 10 }),
  'revivify': L('column', [0x4ade80, 0xffffff]),
  'mass healing word': L('quick', [0x4ade80, 0xffffff]),
  'aura of vitality': L('pulse', GREEN, { r: 2, n: 3 }),
  'beacon of hope': L('column', [0xfef08a, 0xffffff]),
  'animate dead': L('summon', NECRO, { glyph: 'skull' }),
  'daylight': L('glow', [0xfef9c3, 0xffffff]),
  'dispel magic': L('ring', [0xa78bfa, 0xffffff], { r: 1, hit: 'sparkle' }),
  'conjure barrage': L('cone', [0x94a3b8, 0xffffff], { r: 12, n: 100, spread: 0.9 }),
  'fear': L('cone', [0x581c87, 0xc4b5fd], { r: 6, n: 90, spread: 1 }),
  'sleet storm': L('cloud', ICE, { r: 4 }),
  'stinking cloud': L('cloud', [0x84cc16, 0xbef264], { r: 4 }),
  'hunger of hadar': L('cloud', [0x0f0a1a, 0x312e81], { r: 4 }),
  'vampiric touch': L('tether', [0x991b1b, 0xfca5a5], { w: 2, jag: 0.05, dur: 700 }),
  'blink': L('blink', [0xa78bfa, 0xede9fe]),
  'fly': L('glyphs', [0xe5e7eb, 0xffffff], { glyph: 'wing', n: 2, motion: 'up' }),
  'heat metal': L('aura', [0xef4444, 0xfdba74], { hit: 'burst' }),
  'compelled duel': L('tether', [0xdc2626, 0xfecaca], { w: 1, jag: 0, dur: 900 }),
  'magic weapon': L('smite', ARCANE),
  'elemental weapon': L('smite', [0xf97316, 0x93c5fd]),
  'crown of madness': L('mark', [0x7c3aed, 0xfde047], { sigil: 'sun' }),
  'lightning arrow': L('bolt', [0x60a5fa, 0xffffff], { hit: 'shards' }),
  'conjure animals': L('summon', NATURE, { glyph: 'paw' }),
  'find steed': L('summon', [0xe5e7eb, 0xffffff], { glyph: 'horse' }),
  'phantom steed': L('summon', [0x6b7280, 0xe5e7eb], { glyph: 'horse' }),
  'glyph of warding': L('sigil', [0x60a5fa, 0xe0f2fe], { sigil: 'hex' }),
  'magic circle': L('sigil', [0x60a5fa, 0xffffff], { sigil: 'star', r: 2 }),
  'speak with dead': L('glyphs', [0x9ca3af, 0xd1d5db], { glyph: 'skull', n: 2, motion: 'up' }),
  'create or destroy water': L('glyphs', ICE, { glyph: 'drop', n: 5, motion: 'down' }),
  'knock': L('glyphs', GOLD, { glyph: 'key', n: 1, motion: 'up' }),
  'arcane lock': L('glyphs', ARCANE, { glyph: 'lock', n: 1, motion: 'up' }),
  "tenser's floating disk": L('summon', ARCANE, { glyph: 'disk' }),
  // spells cast from staffs, drawn as PixelLab sheets (fx-staff-*.png, tools/pixellab/fx.mjs)
  'cone of cold': L('cone', ICE, { r: 12, n: 70, spread: 1, sprite: 'fx_cone_cold' }),
  'ice storm': L('fx', [0x93c5fd, 0xffffff], { play: 'area', sprite: 'fx_ice_storm', r: 4, dur: 2000 }),
  'wall of ice': L('fx', ICE, { play: 'wall', sprite: 'fx_wall_ice', r: 20 }),
  'wall of fire': L('fx', FIRE, { play: 'wall', sprite: 'fx_wall_fire', r: 12, dur: 2600 }),
  'wall of force': L('fx', FORCE, { play: 'wall', sprite: 'fx_wall_force', r: 10 }),
  'wall of thorns': L('fx', NATURE, { play: 'wall', sprite: 'fx_wall_thorns', r: 12 }),
  'insect plague': L('fx', [0x854d0e, 0xfacc15], { play: 'area', sprite: 'fx_insect_plague', r: 4, dur: 2600 }),
  'globe of invulnerability': L('fx', GOLD, { play: 'self', sprite: 'fx_globe', scale: 2.5 }),
  'hold monster': L('fx', [0xa855f7, 0xf5d0fe], { play: 'on', sprite: 'fx_hold', scale: 1.3 }),
  'levitate': L('fx', [0x5eead4, 0xffffff], { play: 'on', sprite: 'fx_levitate' }),
  'enlarge/reduce': L('fx', [0x22c55e, 0xd1fae5], { play: 'on', sprite: 'fx_enlarge', scale: 1.2 }),
  'barkskin': L('fx', [0x78350f, 0x84cc16], { play: 'on', sprite: 'fx_barkskin' }),
  'pass without trace': L('fx', MIST, { play: 'self', sprite: 'fx_pass_trace', scale: 1.5 }),
  'mass cure wounds': L('fx', GREEN, { play: 'on', sprite: 'fx_heal_mass' }),
  'telekinesis': L('fx', [0x6366f1, 0xe0e7ff], { play: 'on', sprite: 'fx_telekinesis' }),
  'passwall': L('fx', [0xa16207, 0xfde68a], { play: 'on', sprite: 'fx_passwall', scale: 1.4 }),
  'ray of enfeeblement': L('fx', [0x3b0764, 0x84cc16], { play: 'shot', sprite: 'fx_enfeeble', sprite2: 'fx_enfeeble_hit' }),
  'giant insect': L('fx', [0xb45309, 0xd9f99d], { play: 'on', sprite: 'fx_summon_insect', scale: 1.4 }),
  'conjure elemental': L('fx', [0xf97316, 0x93c5fd], { play: 'on', sprite: 'fx_summon_elemental', scale: 1.2 }),
  'awaken': L('fx', [0xeab308, 0xbbf7d0], { play: 'on', sprite: 'fx_awaken' }),
  'locate animals or plants': L('fx', [0x16a34a, 0xecfccb], { play: 'self', sprite: 'fx_locate', scale: 1.6 }),
  'speak with plants': L('fx', [0x65a30d, 0xfef08a], { play: 'self', sprite: 'fx_speak_plants', scale: 1.4, ground: true }),
};

/** Effect sheets of the staff powers that aren't spells (their rules: branch feature/item-charges); not wired here. */
export const STAFF_FX = ['staff_striking', 'staff_withering', 'staff_birdcalls', 'staff_birds_burst', 'staff_flowers', 'staff_petals', 'staff_thunder', 'staff_python', 'staff_adornment'];

const SCHOOL_COL: Record<string, C2> = {
  abj: [0x60a5fa, 0xe0f2fe], con: [0xf59e0b, 0xfef3c7], div: [0xe0e7ff, 0xffffff], enc: [0xf472b6, 0xfce7f3],
  evo: [0xa78bfa, 0xf5f3ff], ill: [0x67e8f9, 0xf5d0fe], nec: [0x6b21a8, 0xa3e635], tra: [0x34d399, 0xd1fae5],
};

/** A look from a spell's data, for spells without a hand-tuned entry: damage type and shape for harmful ones,
 *  the school's colour and habit (abjuration wards, divination pulses, illusion shimmers...) for the rest. */
export function derivedFx(sp: SpellDef): SpellFx {
  const school = (sp as { school?: string }).school || 'evo', col = (sp.type && TYPE_COL[sp.type]) || SCHOOL_COL[school] || ARCANE;
  if (sp.type === 'fire' && (sp.kind === 'atk' || sp.shape === 'circle')) return L('sheet', FIRE);
  if (sp.kind === 'heal') return L('rise', GREEN);
  if (sp.kind === 'move') return L('blink', col);
  if (sp.kind === 'area') {
    const r = (sp.size || 5) / 5;
    if (sp.origin === 'self' && sp.shape === 'line') return L('line', col, { r });
    if (sp.origin === 'self' && (sp.shape === 'cone' || sp.shape === 'cube')) return L('cone', col, { r, spread: sp.shape === 'cube' ? 1.6 : 1 });
    if (sp.origin === 'self') return L('nova', col, { r });
    if (sp.type === 'poison' || (school === 'con' && !sp.type)) return L('cloud', col, { r: r / 2 });
    if (!sp.type) return L(school === 'tra' ? 'vines' : 'shimmer', col, { r: r / 2 });
    return L(sp.type === 'radiant' ? 'column' : 'ring', col, { r: r / 2, hit: 'burst' });
  }
  if (sp.type && (sp.kind === 'atk' || sp.kind === 'auto')) return L('bolt', col);
  if (sp.type && sp.kind === 'save') return L(sp.type === 'radiant' ? 'column' : sp.type === 'psychic' ? 'whisper' : 'burst', col);
  if (sp.kind === 'mark') return sp.self ? L('smite', col) : L('mark', col, { sigil: 'cross' });
  if (sp.kind === 'save') return L(school === 'enc' || school === 'ill' ? 'whisper' : school === 'nec' ? 'mark' : 'chains', col, { sigil: 'tri' });
  if (sp.kind === 'buff') return school === 'abj' ? L('ward', col, { sigil: 'circle' }) : L('aura', col, { hit: 'sparkle' });
  const util: Record<string, Style> = { abj: 'sigil', con: 'summon', div: 'pulse', enc: 'glyphs', evo: 'glow', ill: 'shimmer', nec: 'cloud', tra: 'sparkle' };
  return L(util[school] || 'aura', col, { sigil: 'circle', glyph: school === 'enc' ? 'heart' : 'spark', r: school === 'div' ? 2 : 0.6, n: 2 });
}

const TYPE_COL: Record<string, C2> = { force: FORCE, radiant: GOLD, cold: ICE, lightning: SHOCK, thunder: THUNDER, necrotic: NECRO, poison: POISON, acid: ACID, psychic: PSY, fire: FIRE };

/** The look of a spell 'fx' event, or null when it isn't magic (weapons, thrown things: the sprite sheets decide).
 *  Spells not in the table (a DM's "holy ward", Shield) get a generic look from their name or rules entry. */
export function spellFxOf(name: string): SpellFx | null {
  const n = String(name || '').toLowerCase().trim();
  if (SPELL_FX[n]) return SPELL_FX[n];
  const sp = SPELLS[n];
  if (sp) return derivedFx(sp);
  if (/heal/.test(n)) return L('rise', GREEN);
  if (/shield|ward|mage|magic|arcane|holy|bless/.test(n)) return L('aura', /holy|bless/.test(n) ? GOLD : ARCANE);
  return null;
}

/* ---- the recipes ---- */

export interface CastAt { u: number; from: P | null; to: P | null; t0: number; k: number; point: boolean }

const TAU = Math.PI * 2;
const ell = (p: P, rx: number, ry: number, step: number, a0 = 0, arc = TAU): P[] => {
  const n = Math.max(8, Math.ceil((arc * Math.max(rx, ry)) / step));
  return Array.from({ length: n }, (_, i) => ({ x: p.x + Math.cos(a0 + (i / n) * arc) * rx, y: p.y + Math.sin(a0 + (i / n) * arc) * ry }));
};
const seg = (a: P, b: P, step: number): P[] => {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
  return Array.from({ length: n + 1 }, (_, j) => ({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n }));
};
/** A closed polygon of n corners, visiting every `skip`-th one (5/2 = a pentagram), as points `step` apart. */
const poly = (p: P, rx: number, ry: number, n: number, skip: number, rot: number, step: number): P[] => {
  const v = Array.from({ length: n + 1 }, (_, i) => ((i * skip) % n) * (TAU / n) + rot).map(a => ({ x: p.x + Math.cos(a) * rx, y: p.y + Math.sin(a) * ry }));
  return v.slice(1).flatMap((b, i) => seg(v[i], b, step));
};
const rnd = (a: number) => (Math.random() - 0.5) * 2 * a;

/** The sigil's lines: flat on the ground (ry squashed) or upright over the head (marks). */
function sigilPts(kind: Sigil, p: P, rx: number, ry: number, step: number): P[] {
  const out = ell(p, rx, ry, step);
  const add = (pts: P[]) => out.push(...pts);
  switch (kind) {
    case 'star': add(poly(p, rx * 0.92, ry * 0.92, 5, 2, -Math.PI / 2, step)); break;
    case 'tri': add(poly(p, rx * 0.92, ry * 0.92, 3, 1, Math.PI / 2, step)); break;
    case 'diamond': add(poly(p, rx * 0.92, ry * 0.92, 4, 1, 0, step)); break;
    case 'hex': add(poly(p, rx * 0.92, ry * 0.92, 6, 1, 0, step)); add(ell(p, rx * 0.55, ry * 0.55, step)); break;
    case 'circle': add(ell(p, rx * 0.7, ry * 0.7, step)); add(ell(p, rx * 0.4, ry * 0.4, step)); break;
    case 'sun': for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; add(seg({ x: p.x + Math.cos(a) * rx * 1.1, y: p.y + Math.sin(a) * ry * 1.1 }, { x: p.x + Math.cos(a) * rx * 1.5, y: p.y + Math.sin(a) * ry * 1.5 }, step)); } break;
    case 'cross': for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU; add(seg({ x: p.x + Math.cos(a) * rx * 0.45, y: p.y + Math.sin(a) * ry * 0.45 }, { x: p.x + Math.cos(a) * rx * 1.35, y: p.y + Math.sin(a) * ry * 1.35 }, step)); } add([p]); break;
    case 'eye': {
      out.length = 0; // a lens of two arcs and a pupil
      const h = ry * 0.55;
      for (let i = 0; i <= 24; i++) { const f = i / 24, x = p.x - rx + 2 * rx * f, y = Math.sin(f * Math.PI) * h; out.push({ x, y: p.y - y }, { x, y: p.y + y }); }
      add(ell(p, rx * 0.3, ry * 0.3, step));
      add([p]);
      break;
    }
    case 'web': {
      out.length = 0; // spokes and rings of a spider web
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; add(seg(p, { x: p.x + Math.cos(a) * rx, y: p.y + Math.sin(a) * ry }, step)); }
      for (const k of [0.35, 0.65, 1]) add(poly(p, rx * k, ry * k, 8, 1, 0, step));
      break;
    }
  }
  return out;
}

/** The impact at p, time t. */
function impact(fx: Effects, f: SpellFx, kind: Hit, p: P, t: number, u: number) {
  const { c, c2 } = f;
  switch (kind) {
    case 'none': return;
    case 'frost':
      fx.burst(p.x, p.y, c, c2, t, u, 0.5, 20);
      for (let i = 0; i < 8; i++) fx.spark(p.x + rnd(u * 0.3), p.y + rnd(u * 0.25), 0, 0, t + 60 + i * 20, 900, 0xffffff, c, 2);
      return;
    case 'shards':
      fx.burst(p.x, p.y, c, c2, t, u, 0.4, 10);
      for (let i = 0; i < 16; i++) fx.spark(p.x, p.y, rnd(u * 0.0012), -u * (0.0006 + Math.random() * 0.0008), t, 520, c2, c, Math.random() < 0.4 ? 2 : 1, u * 0.000004);
      return;
    case 'drops':
      for (let i = 0; i < 20; i++) fx.spark(p.x + rnd(u * 0.1), p.y, rnd(u * 0.0010), -u * (0.0005 + Math.random() * 0.0009), t + Math.random() * 60, 600, c2, c, Math.random() < 0.5 ? 2 : 1, u * 0.0000045);
      fx.burst(p.x, p.y, c, c2, t, u, 0.35, 10);
      return;
    case 'cloud': fx.burst(p.x, p.y, c, c2, t, u, 0.3, 8); return fx.cloud(p.x, p.y, c, c2, t, u, 0.55, 1000, 16);
    case 'sparkle': fx.burst(p.x, p.y, c, c2, t, u, 0.5, 18); return fx.aura(p.x, p.y, c, c2, t + 80, u);
    case 'dark': fx.burst(p.x, p.y, c, c2, t, u, 0.4, 14); return fx.rise(p.x, p.y, c, c2, t + 40, u);
    case 'rise': return fx.rise(p.x, p.y, c, c2, t, u);
    default: return fx.burst(p.x, p.y, c, c2, t, u, 0.6, 26);
  }
}

/** Draws spell look `f` (caster at `from`, target token or aim point `to`); returns when it lands (for the
 *  damage number), or undefined when it lands at once / never. `k` = this cast's n-th target (staggered). */
export function castFx(fx: Effects, f: SpellFx, a: CastAt): number | undefined {
  const { u, from, to, k } = a, { c, c2 } = f, px = u / 40;
  const hand = from && { x: from.x, y: from.y - u * 0.2 };
  const target = (to || from)!;
  if (!target) return;
  const head = { x: target.x, y: target.y - u * 0.45 }, feet = { x: target.x, y: target.y + u * 0.3 };
  const r = f.r ?? 1, n = f.n ?? 1;
  if (hand && !k) fx.charge(hand.x, hand.y, c, c2, a.t0, u);
  const go = a.t0 + (hand ? 260 : 0); // after the wind-up
  const aimed = !!(hand && to && (hand.x !== to.x || hand.y !== to.y));
  const hit = f.hit ?? 'burst';
  const land = (p: P, t: number) => impact(fx, f, hit, p, t, u);
  const dir = aimed ? (() => { const dx = to!.x - hand!.x, dy = to!.y - hand!.y, d = Math.hypot(dx, dy) || 1; return { x: dx / d, y: dy / d }; })() : { x: 1, y: 0 };
  const reach = (sq: number) => ({ x: hand!.x + dir.x * sq * u, y: hand!.y + dir.y * sq * u });
  switch (f.s) {
    case 'sheet': return; // stage.ts draws it with the fire sheet
    case 'bolt': case 'darts': case 'orb': case 'splash': {
      if (!aimed) return land(target, go), go;
      const darts = f.s === 'darts', speed = darts ? 11 : f.s === 'bolt' ? 13 : 9.5;
      const bend = darts ? [0.6, -0.6, 0.3][k % 3] : f.s === 'splash' ? 0.7 : f.s === 'bolt' ? (f.r ?? 0) * (k % 2 ? -1 : 1) : 0;
      const size = f.s === 'orb' ? 1.7 : f.s === 'splash' ? 1.3 : f.w ?? 1;
      const dur = Math.max(160, (Math.hypot(to!.x - hand!.x, to!.y - hand!.y) / u / speed) * 1000);
      fx.bolt(hand!, to!, c, c2, go, u, speed, bend, (p, t) => {
        if (darts) return fx.burst(p.x, p.y, c, c2, t, u, 0.4, 14);
        if (f.cycle) return f.cycle.forEach((col, i) => fx.burst(p.x, p.y, col, 0xffffff, t + i * 15, u, 0.7, 8));
        land(p, t);
      }, size, f.cycle);
      return go + dur;
    }
    case 'beam': case 'zap': {
      if (!aimed) return land(target, go), go;
      const zap = f.s === 'zap';
      fx.beam(hand!, to!, c, c2, go, f.dur ?? (zap ? 340 : 440), f.w ?? 2, f.jag ?? (zap ? 0.25 : 0));
      land(to!, go + 90);
      return go + 90;
    }
    case 'rays': {
      for (let i = 0; i < 3; i++) {
        const p = aimed ? { x: to!.x + [-1, 1, 0][i] * dir.y * u * 0.22, y: to!.y - [-1, 1, 0][i] * dir.x * u * 0.22 } : target;
        if (aimed) fx.beam(hand!, p, c, c2, go + i * 170, 300, f.w ?? 2, 0.02);
        fx.burst(p.x, p.y, c, c2, go + i * 170 + 80, u, 0.45, 16);
      }
      return go + 90;
    }
    case 'tether': {
      if (!aimed) return land(target, go), go;
      const dur = f.dur ?? 1300;
      fx.beam(hand!, to!, c, c2, go, dur, f.w ?? 2, f.jag ?? 0.18);
      for (let t = 90; t < dur - 200; t += 380) fx.burst(to!.x, to!.y, c, c2, go + t, u, 0.35, 10);
      return go + 90;
    }
    case 'line': {
      if (!hand) return land(target, go), go;
      const end = reach(r);
      fx.beam(hand, end, c, c2, go, f.dur ?? 600, 3, 0.22, 120);
      fx.beam(hand, end, c, c2, go + 90, 420, 1, 0.32, 120);
      return go + 110;
    }
    case 'lash': {
      if (!aimed) return land(target, go), go;
      const d = Math.hypot(to!.x - hand!.x, to!.y - hand!.y), m = Math.max(6, Math.ceil(d / (px * 2)));
      const pts = Array.from({ length: m + 1 }, (_, j) => {
        const q = j / m, w = Math.sin(q * Math.PI * 3) * u * 0.2 * (1 - q * 0.6);
        return { x: hand!.x + (to!.x - hand!.x) * q - dir.y * w, y: hand!.y + (to!.y - hand!.y) * q + dir.x * w };
      });
      fx.trail(pts, c2, c, go, 200 / m, 380, 2);
      pts.forEach((p, j) => j % 5 === 2 && fx.spark(p.x - dir.y * px * 2, p.y + dir.x * px * 2, 0, 0, go + (j * 200) / m, 360, c2, c2, 1)); // thorns
      land(to!, go + 200);
      return go + 200;
    }
    case 'touch':
      fx.burst(target.x, target.y, c, c2, go, u, 0.35, 14);
      land(target, go + 60);
      return go + 60;
    case 'column': fx.column(target.x, target.y, c, c2, go, u); return go + 420;
    case 'rise': fx.rise(target.x, target.y, c, c2, go, u); if (f.hit) land(target, go); return go;
    case 'quick':
      fx.glyph(GLYPHS.plus, head.x, head.y, c, c2, go, u, 850, 0, -u * 0.0004, 2);
      fx.burst(target.x, target.y, c, c2, go, u, 0.4, 12);
      fx.rise(target.x, target.y, c, c2, go + 60, u);
      return go;
    case 'aura': fx.aura(target.x, target.y, c, c2, go, u); if (f.hit) land(target, go + 300); return go;
    case 'burst': fx.burst(target.x, target.y, c, c2, go, u, Math.max(0.6, r)); return go;
    case 'ring': fx.ring(target.x, target.y, c, c2, go, u, r); if (f.hit) land(target, go + 60); return go + 150;
    case 'nova': {
      const at = from || target;
      for (let i = 0; i < n; i++) fx.ring(at.x, at.y, c, c2, go + i * 200, u, r * 1.2);
      if (c === GOLD[0]) for (let i = 0; i < 12; i++) { const ang = (i / 12) * TAU; fx.trail(seg(at, { x: at.x + Math.cos(ang) * u * 1.1, y: at.y + Math.sin(ang) * u * 1.1 }, px * 3), c2, c, go, 10, 260, 1); }
      return go + 150;
    }
    case 'cone': {
      if (!hand) return land(target, go), go;
      const spread = f.spread ?? 1;
      if (spread > 1.2) {
        // a cube: three wavefronts rolling out, each a line of pixels across the aim
        for (let w = 0; w < 3; w++) for (let i = 0; i < 26; i++) {
          const o = (i / 25 - 0.5) * u * (0.6 + r * 0.25), life = 420;
          fx.spark(hand.x - dir.y * o, hand.y + dir.x * o, (dir.x * r * u * 0.9 - dir.y * o * 0.8) / life, (dir.y * r * u * 0.9 + dir.x * o * 0.8) / life, go + w * 110, life, c2, c, 2);
        }
        fx.ring(hand.x, hand.y, c, c2, go, u, 0.7);
        return go + 300;
      }
      for (let i = 0; i < (f.n ?? 90); i++) {
        const a0 = Math.atan2(dir.y, dir.x) + (Math.random() - 0.5) * spread, life = 380 + Math.random() * 200, d = r * u * (0.55 + Math.random() * 0.45);
        fx.spark(hand.x, hand.y, (Math.cos(a0) * d) / life, (Math.sin(a0) * d) / life, go + Math.random() * 260, life, f.cycle ? f.cycle[i % f.cycle.length] : i % 3 ? c2 : 0xffffff, f.cycle ? 0xffffff : c, 1 + Math.floor(Math.random() * 3));
      }
      // the sheet along the cone: a row per square, at most 5 rows (a long cone gets fewer, bigger, wider ones)
      const rows = Math.min(5, Math.round(r)), st = r / rows;
      if (f.sprite) for (let i = 1; i <= rows; i++) {
        const k2 = (i - 0.4) / rows, side = (i % 2 ? 1 : -1) * u * 0.25 * k2 * st;
        for (const s2 of i > 1 ? [-1, 1] : [0]) {
          const p = reach(r * k2);
          fx.at(f.sprite, p.x - dir.y * side * s2, p.y + dir.x * side * s2, go + i * 70, u, 0, (0.7 + k2 * 0.6) * st);
        }
      }
      return go + 260;
    }
    case 'cloud': fx.cloud(target.x, target.y, c, c2, go, u, r, f.dur ?? 2000, Math.min(80, Math.round(18 + r * 14))); return go + 200;
    case 'puff':
      if (aimed) fx.spray(hand!, to!, c, c2, go, u, 0.35, 30);
      fx.cloud(target.x, target.y, c, c2, go + 240, u, 0.6, 1100, 16);
      return go + 260;
    case 'vines': {
      const m = Math.round(5 + r * 4), o = f.self && from ? from : target;
      for (let i = 0; i < m; i++) {
        const ang = Math.random() * TAU, d = Math.sqrt(Math.random()) * r * u * 0.8;
        const b = { x: o.x + Math.cos(ang) * d, y: o.y + Math.sin(ang) * d * 0.6 + u * 0.2 }, len = 12 + Math.floor(Math.random() * 10), ph = Math.random() * TAU, s = Math.random() < 0.5 ? -1 : 1;
        const pts = Array.from({ length: len }, (_, j) => ({ x: b.x + Math.sin(j * 0.45 + ph) * u * 0.08 * s + j * s * u * 0.008, y: b.y - (j * u) / 24 }));
        fx.trail(pts, c, c2, go + i * 45, 24, 1300, 1);
        pts.forEach((p, j) => j % 6 === 5 && fx.spark(p.x + s * px * 2, p.y, 0, 0, go + i * 45 + j * 24, 1200, c2, c2, 2)); // leaves
      }
      return go + 300;
    }
    case 'sigil': case 'mark': {
      const up = f.s === 'mark', rx = u * (up ? 0.32 : 0.48 * (f.r ?? 1)), at = up ? { x: head.x, y: head.y - u * 0.25 } : a.point ? target : feet;
      const pts = sigilPts(f.sigil || 'circle', at, rx, up ? rx : rx * 0.42, px * 2);
      fx.trail(pts, c2, c, go, 320 / pts.length, 1200, 1);
      for (let i = 0; i < 12; i++) { const p = pts[Math.floor(Math.random() * pts.length)]; fx.spark(p.x, p.y, 0, -u * 0.0005, go + 300 + i * 40, 700, c2, c, 1); }
      return go + 200;
    }
    case 'ward': {
      for (let j = 0; j < 3; j++) fx.trail(ell({ x: target.x, y: target.y + u * 0.32 - j * u * 0.3 }, u * 0.46, u * 0.16, px * 2), c2, c, go + j * 120, 4, 650, 1);
      if (f.sigil) fx.trail(sigilPts(f.sigil, feet, u * 0.5, u * 0.21, px * 2), c2, c, go, 3, 1100, 1);
      fx.burst(target.x, target.y, c, c2, go + 420, u, 0.3, 8);
      return go + 200;
    }
    case 'chains': {
      for (let j = 0; j < 2; j++) {
        const pts = ell({ x: target.x, y: target.y - u * 0.12 + j * u * 0.26 }, u * 0.42, u * 0.15, px * 1.5, j * 0.6);
        pts.forEach((p, i) => fx.spark(p.x, p.y, 0, 0, go + j * 140 + i * 3, 1400, Math.floor(i / 3) % 2 ? c : c2, Math.floor(i / 3) % 2 ? c : c2, 1));
      }
      fx.burst(target.x, target.y, c, c2, go + 300, u, 0.3, 10);
      return go + 200;
    }
    case 'glyphs': {
      const g = GLYPHS[f.glyph || 'note'], base = a.point ? target : head, spread = a.point ? r * u * 0.5 : u * 0.45;
      for (let i = 0; i < n; i++) {
        const p = n === 1 ? base : { x: base.x + rnd(spread), y: base.y + rnd(spread * 0.6) }, t = go + i * 110;
        const m = f.motion || 'up', life = m === 'pop' ? 520 : 1100;
        const vx = m === 'drift' ? rnd(u * 0.00018) : 0, vy = m === 'down' ? u * 0.0003 : m === 'pop' ? 0 : -u * 0.00035;
        fx.glyph(g, p.x, m === 'down' ? p.y - u * 0.4 : p.y, c, c2, t, u, life, vx, vy, 2);
        if (m === 'pop') fx.burst(p.x, p.y, c2, c, t + life - 80, u, 0.3, 8);
      }
      if (f.hit) land(a.point ? target : feet, go);
      return go;
    }
    case 'whisper': {
      for (let w = 0; w < 5; w++) {
        const a0 = (w / 5) * TAU, R = u * 0.9;
        const pts = Array.from({ length: 28 }, (_, j) => { const q = j / 27, rad = R * (1 - q), ang = a0 + q * 2.6; return { x: head.x + Math.cos(ang) * rad, y: head.y + Math.sin(ang) * rad * 0.7 }; });
        fx.trail(pts, c2, c, go + w * 60, 16, 260, 2);
      }
      fx.burst(head.x, head.y, c, c2, go + 680, u, 0.3, 12);
      return go + 680;
    }
    case 'bell':
      fx.glyph(GLYPHS.bell, head.x, head.y - u * 0.25, c2, 0xffffff, go, u, 1100, 0, 0, 2);
      fx.ring(target.x, target.y, c, c2, go + 200, u, 0.9);
      fx.ring(target.x, target.y, c, c2, go + 520, u, 0.9);
      return go + 200;
    case 'blink':
      if (from) (fx.cloud(from.x, from.y, c, c2, go, u, 0.45, 700, 14), fx.burst(from.x, from.y, c, c2, go, u, 0.4, 12));
      if (to) (fx.cloud(to.x, to.y, c, c2, go + 260, u, 0.45, 700, 14), fx.burst(to.x, to.y, c, c2, go + 260, u, 0.4, 12));
      return;
    case 'weapon': {
      const s0 = { x: target.x + u * 0.55, y: target.y - u * 0.8 };
      fx.glyph(GLYPHS.sword, s0.x, s0.y, c2, 0xffffff, go, u, 400, 0, 0, 3);
      fx.glyph(GLYPHS.sword, s0.x, s0.y, c2, 0xffffff, go + 360, u, 260, -u * 0.7 / 260, u * 0.75 / 260, 3);
      fx.trail(ell({ x: target.x, y: target.y - u * 0.35 }, u * 0.55, u * 0.45, px * 2, -Math.PI / 3, Math.PI * 0.6), c2, c, go + 380, 6, 300, 2);
      fx.burst(target.x - u * 0.1, target.y, c, c2, go + 600, u, 0.5, 18);
      return go + 600;
    }
    case 'summon':
      fx.trail(sigilPts('circle', a.point ? target : feet, u * 0.42, u * 0.18, px * 2), c2, c, go, 3, 900, 1);
      fx.cloud(target.x, target.y, c, c2, go + 300, u, 0.5, 900, 14);
      fx.glyph(GLYPHS[f.glyph || 'bird'], target.x, target.y - u * 0.1, c, c2, go + 380, u, 1000, 0, -u * 0.00025, 2);
      return;
    case 'pulse': {
      const at = from || target;
      for (let i = 0; i < n; i++) fx.ring(at.x, at.y, c, c2, go + i * 260, u, r);
      return go;
    }
    case 'shimmer': {
      const m = Math.min(140, Math.round(36 + r * 40));
      for (let i = 0; i < m; i++) {
        const ang = Math.random() * TAU, d = Math.sqrt(Math.random()) * r * u * 0.85, t = go + Math.random() * 900;
        fx.spark(target.x + Math.cos(ang) * d, target.y + Math.sin(ang) * d * 0.7, 0, -u * 0.0001, t, 400 + Math.random() * 500, i % 2 ? c : c2, c, Math.random() < 0.4 ? 2 : 1);
      }
      if (f.hit) land(target, go + 500);
      return go;
    }
    case 'rumble': {
      const at = from || target;
      for (let i = 0; i < 28; i++) fx.spark(at.x + rnd(u * 0.8), at.y + u * 0.3 + rnd(u * 0.1), rnd(u * 0.0004), -u * (0.0003 + Math.random() * 0.0005), go + Math.random() * 300, 650, c2, c, Math.random() < 0.4 ? 2 : 1, u * 0.000002);
      fx.ring(at.x, at.y + u * 0.25, c, c2, go, u, 1.2);
      fx.ring(at.x, at.y + u * 0.25, c, c2, go + 260, u, 1.2);
      return;
    }
    case 'glow': {
      const o = { x: head.x, y: head.y - u * 0.2 };
      for (let i = 0; i < 14; i++) fx.spark(o.x + rnd(u * 0.07), o.y + rnd(u * 0.07), 0, 0, go + i * 15, 1600, 0xffffff, c2, 3);
      fx.trail(ell(o, u * 0.2, u * 0.2, px * 2), c, c, go + 120, 4, 1300, 1);
      for (let i = 0; i < 24; i++) { const ang = (i / 24) * TAU; fx.spark(o.x, o.y, Math.cos(ang) * u * 0.0006, Math.sin(ang) * u * 0.0006, go + 100 + (i % 3) * 140, 800, c2, c, 1); }
      return go;
    }
    case 'lights':
      for (let i = 0; i < 4; i++) {
        const p = { x: target.x + [-0.45, 0.45, -0.25, 0.3][i] * u, y: target.y + [-0.35, -0.3, 0.3, 0.35][i] * u };
        const glowAt = (q: P, t: number) => { for (let j = 0; j < 5; j++) fx.spark(q.x + rnd(px * 2), q.y + rnd(px * 2), 0, -u * 0.00008, t + j * 30, 1300, 0xffffff, c, 3); };
        if (hand) fx.bolt(hand, p, c, c2, go + i * 90, u, 6, i % 2 ? 0.5 : -0.5, glowAt, 0.7);
        else glowAt(p, go);
      }
      return;
    case 'hand': {
      const g = GLYPHS.hand;
      if (aimed) {
        fx.glyph(g, hand!.x, hand!.y, c, c2, go, u, 450, (to!.x - hand!.x) / 450, (to!.y - hand!.y) / 450, 2);
        fx.glyph(g, to!.x, to!.y, c, c2, go + 440, u, 520, 0, 0, 2);
        if (f.hit) land(to!, go + 450);
        return go + 450;
      }
      fx.glyph(g, target.x, target.y - u * 0.2, c, c2, go, u, 1000, 0, -u * 0.0004, 2);
      return;
    }
    case 'sparkle':
      for (let i = 0; i < 40; i++) {
        const ang = Math.random() * TAU, sp = u * (0.0003 + Math.random() * 0.0007), col = PRISM[i % PRISM.length];
        fx.spark(target.x, target.y - u * 0.1, Math.cos(ang) * sp, Math.sin(ang) * sp, go + Math.random() * 300, 500 + Math.random() * 400, col, 0xffffff, Math.random() < 0.3 ? 2 : 1);
      }
      fx.burst(target.x, target.y - u * 0.1, c, c2, go, u, 0.2, 6);
      return go;
    case 'mend':
      fx.charge(target.x, target.y, c, c2, go, u);
      fx.burst(target.x, target.y, c, c2, go + 420, u, 0.3, 12);
      return;
    case 'streak':
      for (let i = 0; i < (f.n ?? 14); i++) {
        const y = target.y + rnd(u * 0.4), x = target.x + u * 0.55 + rnd(u * 0.15);
        for (let j = 0; j < 8; j++) fx.spark(x + j * px * 2, y, -u * 0.0014, 0, go + i * 40, 360, j ? c : c2, c, 1);
      }
      fx.burst(target.x, target.y + u * 0.3, c, c2, go, u, 0.3, 8);
      return go;
    case 'shout':
      if (hand) fx.ring(hand.x, hand.y, c, c2, go, u, 0.7);
      fx.ring(target.x, target.y, c, c2, go + 160, u, 0.6);
      fx.glyph(GLYPHS.bang, head.x, head.y, c, c2, go + 120, u, 900, 0, -u * 0.0002, 2);
      return go + 160;
    case 'smite': {
      // the caster's weapon flares: a glowing blade over the head, a flash around them (the hit lands later)
      const me = from || target;
      fx.glyph(GLYPHS.sword, me.x + u * 0.3, me.y - u * 0.55, c2, 0xffffff, go, u, 900, 0, -u * 0.00015, 2);
      fx.aura(me.x, me.y, c, c2, go, u);
      if (f.hit) land({ x: me.x + u * 0.3, y: me.y - u * 0.55 }, go + 200);
      return go;
    }
    case 'fx': {
      const name = f.sprite!, sc = f.scale ?? 1, ms = f.dur ?? 2400;
      switch (f.play) {
        case 'wall': {
          // across the aim, centred on the aimed square: a segment per square (at most 12, wider for long walls),
          // standing on the ground line, the lower ones drawn last, rising from the middle out
          const m = Math.min(12, Math.max(1, Math.round(r))), step = r / m, mid = (m - 1) / 2;
          const segs = Array.from({ length: m }, (_, i) => ({ i, x: target.x - dir.y * (i - mid) * step * u, y: target.y + dir.x * (i - mid) * step * u + u * 0.4 }));
          for (const s of segs.sort((p, q) => p.y - q.y)) fx.at(name, s.x, s.y, go + Math.abs(s.i - mid) * 45, u, 0, sc * step, ms, true);
          return go + 150;
        }
        case 'area': {
          // a circle of r squares: one in the middle and six around, each a little out of step
          const pts = [{ x: 0, y: 0 }, ...Array.from({ length: 6 }, (_, i) => ({ x: Math.cos((i / 6) * TAU + 0.5) * 0.6, y: Math.sin((i / 6) * TAU + 0.5) * 0.6 }))];
          pts.sort((p, q) => p.y - q.y).forEach((p, i) => fx.at(name, target.x + p.x * r * u, target.y + p.y * r * u * 0.8, go + i * 70, u, 0, sc * r * 0.55, ms));
          return go + 300;
        }
        case 'shot': {
          const hitAt = (p: P, t: number) => f.sprite2 && fx.at(f.sprite2, p.x, p.y, t, u, 0, sc);
          if (!aimed) return hitAt(target, go), go;
          const speed = 10, dur = Math.max(140, (Math.hypot(to!.x - hand!.x, to!.y - hand!.y) / u / speed) * 1000);
          fx.shot(name, hand!, to!, go, u, speed, hitAt);
          return go + dur;
        }
        default: {
          // on the target (a token, the aimed point) or on the caster
          const o = f.play === 'self' && from ? from : target;
          fx.at(name, o.x, f.ground ? o.y + u * 0.4 : o.y, go, u, 0, sc, ms, !!f.ground);
          return go + 150;
        }
      }
    }
    case 'strike': {
      // a bolt from the sky onto the point
      const sky = { x: target.x + u * 0.4, y: target.y - u * 5 };
      fx.beam(sky, target, c, c2, go, 420, 3, 0.25, 70);
      fx.ring(target.x, target.y + u * 0.2, c, c2, go + 60, u, 0.9);
      land(target, go + 70);
      return go + 70;
    }
  }
}
