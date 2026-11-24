// Game-event sounds, the pure part (no AudioContext, unit-tested in tests/sfx-cues.test.ts): the cue names and
// their mix settings, variant picking, cooldowns and the voice cap, stereo pan and distance, the room (reverb) a
// scene sounds like, the footstep surface, and which cues a game event plays. audio/bank.ts plays them.
import { SPELLS } from '../../../shared/spells.ts';

export const ELEMENTS = ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'healing'] as const;
export type Element = (typeof ELEMENTS)[number];
export const SURFACES = ['stone', 'wood', 'dirt', 'grass', 'water'] as const;
export type Surface = (typeof SURFACES)[number];
export type Space = 'outdoor' | 'indoor' | 'cave';
export const SPACES: Space[] = ['outdoor', 'indoor', 'cave'];

export type CueName =
  | 'swing.light' | 'swing.heavy' | 'hit.flesh' | 'hit.armor' | 'miss' | 'crit' | 'bow.release' | 'arrow.hit'
  | `spell.charge.${Element}` | `spell.impact.${Element}` | `step.${Surface}`
  | 'dice.roll' | 'dice.nat20' | 'dice.nat1' | 'turn.mine' | 'turn.start' | 'down' | 'death' | 'door' | 'coin' | 'heal'
  | 'ui.click' | 'ui.open' | 'ui.close';

/** Every cue, in the order of the drop-in table (HANDOFF) and tools/sfx-manifest.ts. */
export const CUES: CueName[] = [
  'swing.light', 'swing.heavy', 'hit.flesh', 'hit.armor', 'miss', 'crit', 'bow.release', 'arrow.hit',
  ...ELEMENTS.map(e => `spell.charge.${e}` as const), ...ELEMENTS.map(e => `spell.impact.${e}` as const),
  ...SURFACES.map(s => `step.${s}` as const),
  'dice.roll', 'dice.nat20', 'dice.nat1', 'turn.mine', 'turn.start', 'down', 'death', 'door', 'coin', 'heal',
  'ui.click', 'ui.open', 'ui.close',
];
export const isCue = (s: string): s is CueName => (CUES as string[]).includes(s);

/** How a cue is mixed. gain: level (0..1); cooldown: ms before the same cue may start again; cap: how many of it
 *  may sound at once; pitch / vol: random spread (±pitch as a rate, -vol as a gain); len: s it lasts (for the
 *  voice count); send: reverb send; duck: how far the ambience dips under it (0 = not); ui: the quiet UI level,
 *  dry and centred. */
export interface CueSpec { gain: number; cooldown: number; cap: number; pitch: number; vol: number; len: number; send: number; duck: number; ui?: boolean }

const BASE: CueSpec = { gain: 0.7, cooldown: 40, cap: 4, pitch: 0.06, vol: 0.15, len: 0.6, send: 0.35, duck: 0 };
const SPEC: Partial<Record<CueName, Partial<CueSpec>>> = {
  'swing.light': { gain: 0.45, len: 0.3, pitch: 0.08 },
  'swing.heavy': { gain: 0.55, len: 0.45 },
  'hit.flesh': { gain: 0.85, len: 0.4, cap: 5 },
  'hit.armor': { gain: 0.75, len: 0.7, cap: 5 },
  miss: { gain: 0.45, len: 0.35 },
  crit: { gain: 0.95, len: 1.2, cap: 2, cooldown: 120, duck: 0.55, pitch: 0.04 },
  'bow.release': { gain: 0.55, len: 0.4 },
  'arrow.hit': { gain: 0.75, len: 0.35, cap: 5 },
  'dice.roll': { gain: 0.5, len: 0.8, cap: 2, cooldown: 90, pitch: 0.05, send: 0.15 },
  'dice.nat20': { gain: 0.6, len: 1.4, cap: 1, cooldown: 300, pitch: 0, vol: 0, send: 0.25 },
  'dice.nat1': { gain: 0.55, len: 1.2, cap: 1, cooldown: 300, pitch: 0, vol: 0, send: 0.25 },
  'turn.mine': { gain: 0.55, len: 1.2, cap: 1, cooldown: 400, pitch: 0, vol: 0, send: 0.2 },
  'turn.start': { gain: 0.3, len: 0.6, cap: 1, cooldown: 250, pitch: 0.02, vol: 0.05, send: 0.2 },
  down: { gain: 0.8, len: 1.2, cap: 2, cooldown: 150, duck: 0.4 },
  death: { gain: 0.8, len: 2, cap: 2, cooldown: 200, duck: 0.5 },
  door: { gain: 0.6, len: 0.9, cap: 2, cooldown: 150 },
  coin: { gain: 0.45, len: 0.6, cap: 2, cooldown: 120 },
  heal: { gain: 0.5, len: 1.2, cap: 3, cooldown: 80, pitch: 0.03 },
  'ui.click': { gain: 0.12, len: 0.08, cap: 2, cooldown: 30, pitch: 0.04, vol: 0.1, send: 0, ui: true },
  'ui.open': { gain: 0.12, len: 0.2, cap: 1, cooldown: 80, pitch: 0.02, vol: 0.05, send: 0, ui: true },
  'ui.close': { gain: 0.1, len: 0.2, cap: 1, cooldown: 80, pitch: 0.02, vol: 0.05, send: 0, ui: true },
};
const BIG_IMPACT: Element[] = ['fire', 'thunder', 'lightning', 'force'];

export function specOf(cue: CueName): CueSpec {
  if (cue.startsWith('step.')) return { ...BASE, gain: 0.16, len: 0.2, cap: 6, cooldown: 0, pitch: 0.08, vol: 0.3, send: 0.2 };
  if (cue.startsWith('spell.charge.')) return { ...BASE, gain: 0.45, len: 0.5, cap: 3, cooldown: 60, send: 0.45 };
  if (cue.startsWith('spell.impact.')) {
    const el = cue.slice(13) as Element;
    return { ...BASE, gain: 0.8, len: el === 'thunder' ? 2.2 : 1.2, cap: 3, cooldown: 60, send: 0.5, duck: BIG_IMPACT.includes(el) ? 0.35 : 0 };
  }
  return { ...BASE, ...SPEC[cue] };
}

/* ------------------------------------------------------------ variants, voices */

export type Rng = () => number;

/** A random variant of n, never `last` again straight away. */
export function pickVariant(n: number, last: number, rng: Rng = Math.random): number {
  if (n <= 1) return 0;
  if (last < 0 || last >= n) return Math.floor(rng() * n) % n;
  const i = Math.floor(rng() * (n - 1)) % (n - 1);
  return i >= last ? i + 1 : i;
}

/** The random spread of one play: playback rate and gain. */
export function jitter(s: CueSpec, rng: Rng = Math.random) {
  return { rate: 1 + (rng() * 2 - 1) * s.pitch, gain: 1 - rng() * s.vol };
}

/** Cooldowns and voice caps: whether a cue may start now (ms clock). A burst of ten hits plays a few, not ten
 *  stacked ones that clip. */
export class Voices {
  private on: { cue: string; end: number }[] = [];
  private last = new Map<string, number>();
  readonly max: number;
  constructor(max = 24) {
    this.max = max;
  }
  start(cue: string, s: Pick<CueSpec, 'cooldown' | 'cap' | 'len'>, now: number): boolean {
    this.on = this.on.filter(v => v.end > now);
    if (now - (this.last.get(cue) ?? -Infinity) < s.cooldown) return false;
    if (this.on.filter(v => v.cue === cue).length >= s.cap || this.on.length >= this.max) return false;
    this.on.push({ cue, end: now + s.len * 1000 });
    this.last.set(cue, now);
    return true;
  }
  get playing() { return this.on.length; }
}

/* -------------------------------------------------------------------- space */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const PAN_MAX = 0.6;

/** Stereo pan from where a sound is across the view: -0.6 (left edge) .. 0.6 (right edge). Gentle on purpose. */
export const panOf = (sx: number, width: number) => (width > 0 ? clamp(((sx - width / 2) / (width / 2)) * PAN_MAX, -PAN_MAX, PAN_MAX) : 0);

/** Level by distance in squares from the listener: full within 4, then falling slowly to 0.3. */
export const distGain = (squares: number) => (squares <= 4 ? 1 : Math.max(0.3, 1 / (1 + (squares - 4) * 0.08)));

/** Pan and level of a sound at screen point (sx, sy), heard from (lx, ly), `sq` screen px per square. */
export function placeOf(sx: number, sy: number, lx: number, ly: number, width: number, sq: number) {
  return { pan: panOf(sx, width), gain: distGain(sq > 0 ? Math.hypot(sx - lx, sy - ly) / sq : 0) };
}

/** Is a screen point on the view (with a margin in px)? */
export const onView = (sx: number, sy: number, w: number, h: number, m = 0) => sx >= -m && sy >= -m && sx <= w + m && sy <= h + m;

const CAVE = /\b(cave|cavern|dungeon|crypt|tomb|catacomb|sewer|cellar|mine|grotto|tunnel|vault|lair|undercroft|deep)s?\b|höhle|keller|gruft|kanal|stollen|verlies/i;
const OUTDOOR = /\b(forest|wood|woods|road|field|meadow|camp|village|town|street|square|market|beach|coast|shore|river|lake|swamp|marsh|hill|mountain|plain|plains|desert|garden|courtyard|yard|bridge|ruins|outside|clearing|glade|farm|graveyard|cemetery|dock|docks|harbor|harbour|city)s?\b|wald|straße|strasse|dorf|stadt|markt|wiese|lager|ufer|garten|friedhof|hafen/i;
const INDOOR = /\b(tavern|inn|house|home|hall|room|shop|store|temple|church|chapel|castle|keep|tower|manor|library|office|guild|barracks|bedroom|kitchen|interior|cabin|hut|mansion|palace|prison|jail|warehouse)s?\b|taverne|gasthaus|haus|halle|zimmer|laden|tempel|kirche|burg|turm|bibliothek|gilde/i;

/** The room a scene sounds like: the DM's choice (Scene.space), else words in its name, else the ambience
 *  playing, else a dark scene is a cave; otherwise indoor (medium). */
export function spaceOf(sc: { name?: string; space?: Space; light?: string } | undefined, ambience: string[] = []): Space {
  if (sc?.space && SPACES.includes(sc.space)) return sc.space;
  const n = sc?.name || '';
  if (CAVE.test(n)) return 'cave';
  if (OUTDOOR.test(n)) return 'outdoor';
  if (INDOOR.test(n)) return 'indoor';
  if (ambience.includes('proc:dungeon')) return 'cave';
  if (ambience.some(s => ['proc:forest', 'proc:night', 'proc:rain'].includes(s))) return 'outdoor';
  if (ambience.some(s => ['proc:tavern', 'proc:fire'].includes(s))) return 'indoor';
  if (sc?.light === 'dark') return 'cave';
  return 'indoor';
}

/** The reverb of a room: impulse length (s), how fast it dies (decay exponent), wet level, and how dull the
 *  tail gets (0 = bright, 1 = dark). Outdoor is nearly dry, a cave long and wet. */
export function reverbOf(space: Space) {
  if (space === 'outdoor') return { seconds: 0.6, decay: 4, wet: 0.08, damp: 0.6 };
  if (space === 'cave') return { seconds: 2.8, decay: 2.2, wet: 0.42, damp: 0.35 };
  return { seconds: 1.2, decay: 3, wet: 0.2, damp: 0.5 };
}

/** The ground under a token: a surface there (optional rule), else by the room and the scene's name. */
export function surfaceOf(sc: { name?: string; surfaces?: Record<string, { k: string }> } | undefined, x: number, y: number, space: Space): Surface {
  const k = sc?.surfaces?.[`${Math.round(x)},${Math.round(y)}`]?.k;
  if (k && ['water', 'oil', 'grease', 'acid'].includes(k)) return 'water';
  if (k === 'ice') return 'stone';
  const n = sc?.name || '';
  if (/\b(forest|wood|woods|meadow|field|garden|glade|clearing|farm|swamp|marsh|graveyard|cemetery)s?\b|wald|wiese|garten|friedhof/i.test(n)) return 'grass';
  if (/\b(tavern|inn|house|home|cabin|hut|ship|dock|docks|bridge|library|shop|barn|attic)s?\b|taverne|gasthaus|haus|schiff|steg|hütte/i.test(n)) return 'wood';
  if (space === 'cave') return 'stone';
  if (space === 'outdoor') return 'dirt';
  return /\b(temple|church|castle|keep|tower|palace|prison|hall)s?\b|tempel|kirche|burg|turm|halle/i.test(n) ? 'stone' : 'wood';
}

/* ---------------------------------------------------------------- footsteps */

/** ms of one walk cycle (two footfalls): a sheet with fps plays all its frames at that rate, the old 3-frame
 *  sheets go 1,2,3,2 at stepMs per frame. */
export const stepCycle = (frames: number, fps: number | undefined, stepMs: number) => (fps && frames > 0 ? (frames * 1000) / fps : 4 * stepMs);

/** Footfalls so far, t ms into a walk: one at the start and one every half cycle (the contact frames). */
export const footfalls = (t: number, cycle: number) => (t < 0 || !(cycle > 0) ? 0 : Math.floor(t / (cycle / 2)) + 1);

/* ------------------------------------------------------------ events -> cues */

const TYPE_EL: Record<string, Element> = {
  fire: 'fire', cold: 'cold', lightning: 'lightning', thunder: 'thunder', acid: 'acid', poison: 'poison',
  necrotic: 'necrotic', radiant: 'radiant', force: 'force', psychic: 'psychic',
};
const SCHOOL_EL: Record<string, Element> = { abj: 'radiant', con: 'force', div: 'radiant', enc: 'psychic', evo: 'force', ill: 'psychic', nec: 'necrotic', tra: 'force' };

/** The element of a damage type ("fire", "Fire damage"), or null for weapons (slashing...) and none. */
export function typeElement(type?: string): Element | null {
  const m = /[a-z]+/.exec(String(type || '').toLowerCase());
  return (m && TYPE_EL[m[0]]) || null;
}

/** The element of an fx name (a spell key like "fire bolt", or a thrown thing): the spell's damage type, healing
 *  for heals, a buff shines (radiant), else its school; unknown names by their words; null for plain missiles. */
export function elementOf(fx: string): Element | null {
  const n = String(fx || '').toLowerCase().trim();
  const sp = SPELLS[n];
  if (sp) {
    if (sp.kind === 'heal') return 'healing';
    const split = sp.type === 'pick' ? null : typeElement(sp.type);
    if (split) return split;
    if (sp.kind === 'buff') return sp.school === 'nec' ? 'necrotic' : 'radiant'; // blessings and wards shine
    return SCHOOL_EL[sp.school] || 'force';
  }
  if (/heal|cure|restor/.test(n)) return 'healing';
  if (/fire|flame|burn|ember/.test(n)) return 'fire';
  if (/frost|ice|cold|freez/.test(n)) return 'cold';
  if (/lightning|shock|spark/.test(n)) return 'lightning';
  if (/thunder/.test(n)) return 'thunder';
  if (/acid/.test(n)) return 'acid';
  if (/poison|venom/.test(n)) return 'poison';
  if (/necro|shadow|dark/.test(n)) return 'necrotic';
  if (/holy|radian|bless|divine/.test(n)) return 'radiant';
  if (/psych|mind/.test(n)) return 'psychic';
  if (/magic|arcane|mage|missile|force/.test(n)) return 'force';
  return null;
}

/** Spell fx that are a thrown or shot thing rather than magic (combat.ts throwIt, monk darts). */
export const isMissileFx = (fx: string) => !SPELLS[String(fx || '').toLowerCase().trim()] && elementOf(fx) === null;

/** An attack anim's cue at the wind-up: a swing (heavy for big creatures), a bow shot; casts sound with their fx. */
export function animCue(anim: string, size = 1): CueName | null {
  if (anim === 'atk') return size >= 2 ? 'swing.heavy' : 'swing.light';
  if (anim === 'shoot') return 'bow.release';
  return null;
}

/** What a target was last hit with (the attack anim before its damage), to pick the impact. */
export type HitBy = 'melee' | 'ranged' | 'spell';

/** The cues of a damage event. by: the attack that led to it (none: a tick, a surface, the DM's HP change);
 *  armored: the target wears metal (AC 16+) or is a construct; landing: a spell's own impact sounds for it. */
export function damageCues(e: { amount: number; heal?: boolean; crit?: boolean; miss?: boolean; kind?: string }, o: { by?: HitBy; armored?: boolean; landing?: boolean } = {}): CueName[] {
  if (e.miss) return o.by === 'spell' || o.landing ? [] : ['miss'];
  if (e.heal) return e.amount > 0 ? ['heal'] : [];
  const el = typeElement(e.kind);
  if (o.landing || o.by === 'spell') return e.crit ? ['crit'] : []; // the spell's impact is the hit
  const hit: CueName = o.by === 'ranged' ? 'arrow.hit' : el && !o.by ? `spell.impact.${el}` : o.armored ? 'hit.armor' : 'hit.flesh';
  return e.crit ? [hit, 'crit'] : [hit];
}

/** Metal or stone to hit? AC 16+ or a construct-ish name. */
export const armoredOf = (c?: { sheet: { ac?: number; name?: string } }) => !!c && ((c.sheet.ac ?? 0) >= 16 || /golem|construct|skeleton|armou?r|knight|statue|gargoyle/i.test(c.sheet.name || ''));

/** The dice clatter of a roll: how many dice tumble (capped) and the d20 sting. */
export function rollCues(dice: { sides: number; dropped?: boolean }[], nat: 20 | 1 | null) {
  return { n: Math.max(1, Math.min(8, dice.length)), sting: nat === 20 ? ('dice.nat20' as const) : nat === 1 ? ('dice.nat1' as const) : null };
}

/** Turn change: clearer when it is a PC this viewer plays. */
export const turnCue = (mine: boolean): CueName => (mine ? 'turn.mine' : 'turn.start');
