// Table audio shared by the server and the clients: emotes, character voices (speech blips) and the
// music / ambience the DM plays for everyone. The clients synthesize most of it (client/src/audio/);
// the built-in tracks (assets/music) and uploaded tracks are files.
import type { Character, GameState } from './types.ts';

/** Emotes a token can do (action `emote`): a sprite animation where the sheet has one, else an icon. */
export const EMOTES = ['wave', 'cheer', 'laugh', 'bow', 'shrug', 'angry', 'cry', 'think', 'heart', 'sleep', 'point', 'dance'] as const;
export type Emote = (typeof EMOTES)[number];

/** Procedural loops the clients synthesize: `proc:<id>` as a music or ambience src. */
export const PROCS = ['tavern', 'dungeon', 'forest', 'battle', 'rain', 'fire', 'night'] as const;
export type Proc = (typeof PROCS)[number];
/** Which loops the DM tools offer as music and which as ambience layers (any proc works as either). */
export const MUSIC_MOODS: Proc[] = ['tavern', 'dungeon', 'battle', 'forest'];
export const AMBIENCES: Proc[] = ['rain', 'fire', 'night', 'forest', 'dungeon'];
export const MAX_AMBIENCE = 4;

/** Built-in music files (assets/music/<id>.ogg, rendered by tools/music, all loop seamlessly): `track:<id>`
 *  as a src. `icon` is the proc whose tool icon it borrows; `use` tells the AI when to play it (English). */
export const TRACKS = [
  { id: 'main-theme', icon: 'night', use: 'the campaign theme: the opening or end of a session, a title card, a big emotional moment (piano ballad, strings)' },
  { id: 'distant-home', icon: 'night', use: 'a deeply emotional moment: a death, a farewell, a memory, the end of a long journey (solo piano, strings in the swell)' },
  { id: 'village', icon: 'tavern', use: 'a calm town or village by day (flute, harp)' },
  { id: 'sea-breeze', icon: 'tavern', use: 'a carefree, sunny moment: a seaside town, a bright morning, the young hero before the journey turns serious (acoustic guitar, piano, clean electric guitar, flute)' },
  { id: 'desert-sands', icon: 'tavern', use: 'a desert, a caravan on the trade road, a bazaar town in the heat (oboe, shanai, sitar, hand drums with a bongo solo)' },
  { id: 'tavern-jig', icon: 'tavern', use: 'a lively tavern or inn, a festival, dancing (fiddle, tin whistle, accordion)' },
  { id: 'forest-path', icon: 'forest', use: 'travel, exploring the wilds or a road by day (pan flute, kalimba)' },
  { id: 'crystal-woods', icon: 'forest', use: 'an enchanted, glowing or frozen forest, a still and magical place (music box, flute, harp, glass pad)' },
  { id: 'dungeon-depths', icon: 'dungeon', use: 'a dungeon, cave, crypt or anywhere dark and uneasy (celesta, low drone)' },
  { id: 'sunken-temple', icon: 'dungeon', use: 'an ancient, mysterious dungeon: a temple, a trial of old stones, a sunken ruin, glowing glyphs (ambient: pulsing synth, pad, celesta, soft choir)' },
  { id: 'pilgrims-hymn', icon: 'night', use: 'a temple, shrine or holy place: pilgrims at prayer, a solemn rite, the old faith (chanting choir, church organ drone, bells)' },
  { id: 'campfire', icon: 'night', use: 'a quiet, sad or tender moment, resting at camp, a farewell (piano, oboe)' },
  { id: 'eve-of-battle', icon: 'night', use: 'the night before a big battle: quiet, tense waiting, last words, gathering courage (solo horn, distant drum, strings)' },
  { id: 'moonlit-waltz', icon: 'night', use: 'a romantic moment: a dance, a confession, a kiss, two people alone under the stars (waltz: piano, solo violin, strings)' },
  { id: 'good-company', icon: 'tavern', use: 'a friendly moment: old friends catching up, banter over a meal, a warm, easygoing break with good people (swing band: alto sax, trumpets, walking bass)' },
  { id: 'sweethearts', icon: 'tavern', use: 'gleeful, giddy romance: falling in love, a happy reunion, a wedding, a dance at the fair (skipping flute, ukulele, violin)' },
  { id: 'lone-guardian', icon: 'night', use: 'a cool, stoic warrior: a legendary fighter appears, a veteran walks calmly into danger, a duel of honour (dark and cool: shakuhachi, a chanting choir of men, a deep bass riff and heavy beat)' },
  { id: 'shenanigans', icon: 'tavern', use: 'silly mischief outside a fight: sneaking about, a prank, a heist going wrong, comic chaos (bassoon, pizzicato, xylophone)' },
  { id: 'battle-march', icon: 'battle', use: 'a regular fight (orchestra: horns, strings, timpani)' },
  { id: 'violin-rush', icon: 'battle', use: 'a fast, heroic fight (violin over an electronic beat)' },
  { id: 'skirmish', icon: 'battle', use: 'a quick, small fight (SNES-style rock)' },
  { id: 'rising-storm', icon: 'battle', use: 'a fast, tense fight against a rival or elite foes (electric guitar lead, galloping strings, choir)' },
  { id: 'breakneck', icon: 'battle', use: 'a fast, desperate fight: a chase, a charge, the party on the back foot (orchestral drum and bass: brass, soaring violins, choir)' },
  { id: 'whiplash', icon: 'battle', use: 'an unhinged fight that keeps lurching between frenzy and crushing weight: a crazed foe, a collapsing arena, a battle that keeps changing (tempo swings, strummed rock guitar, a guitar solo, orchestra)' },
  { id: 'after-hours', icon: 'battle', use: 'a stylish fight with swagger: a heist gone loud, a cocky rival, the party showing off (the main theme as acid-jazz funk: slap bass, bright piano, brass, strings)' },
  { id: 'radiant-edge', icon: 'battle', use: 'a fast, heroic fight with hope in it: the party pushing back, a turning point (violin over rock drums, piano, orchestra)' },
  { id: 'cathedral-boss', icon: 'battle', use: 'a boss fight or the big villain (organ, choir)' },
  { id: 'primal-wrath', icon: 'battle', use: 'a fight against a god-like foe: a summoned titan, an angry deity, a world-ending boss (huge choir, heavy guitars, orchestra, taiko, a guitar solo)' },
  { id: 'final-boss', icon: 'battle', use: 'the final boss, the last fight of the campaign (the main theme as a battle: brass, choir, violin, rock drums)' },
  { id: 'bagpipe-brawl', icon: 'battle', use: 'a silly or chaotic fight (bagpipes, shamisen, explosions)' },
  { id: 'steel-drum-showdown', icon: 'battle', use: 'a silly or absurd final boss (the final boss faster: steel drums, gunshots, a helicopter, screams, explosions)' },
  { id: 'circus-storm', icon: 'battle', use: 'a silly or chaotic fight against a rival (Rising Storm as a circus: calliope, tuba, slapstick punches, sirens)' },
  { id: 'chiptune-village', icon: 'tavern', use: 'a silly or comic town scene (8-bit lead, banjo, tuba, birds)' },
  { id: 'metal-tavern', icon: 'tavern', use: 'a rowdy, wild or drunken tavern, a brawl about to start (the tavern jig on metal guitars)' },
  { id: 'calypso-forest', icon: 'forest', use: 'a goofy or carefree trip through the wilds, a beach (calypso: steel drums, ukulele)' },
  { id: 'funhouse-dungeon', icon: 'dungeon', use: 'a weird, goofy or funhouse dungeon, the lair of a madman (theremin, calliope, goblins)' },
  { id: 'sad-cowboy', icon: 'night', use: 'a mock-sad or overdramatic moment, played for laughs (sad cowboy: harmonica, banjo, whistling)' },
] as const satisfies readonly { id: string; icon: Proc; use: string }[];
export type TrackId = (typeof TRACKS)[number]['id'];
export const TRACK_IDS = TRACKS.map(x => x.id) as [TrackId, ...TrackId[]];
/** The file a `track:<id>` src plays. */
export const trackUrl = (src: string) => `/assets/music/${src.slice(6)}.ogg`;

/** One playing loop: `proc:<id>`, `track:<id>` or an uploaded file under /c/audio/. */
export interface Track {
  src: string;
  volume: number; // 0..1
  loop: boolean;
}
export interface AudioState {
  music?: Track;
  ambience: Track[];
}

/** A src the clients can play: a known proc or track, or an uploaded file's url; null otherwise. */
export function normSrc(src: unknown): string | null {
  const s = String(src ?? '').trim();
  if (/^proc:/.test(s)) return (PROCS as readonly string[]).includes(s.slice(5)) ? s : null;
  if (/^track:/.test(s)) return (TRACK_IDS as readonly string[]).includes(s.slice(6)) ? s : null;
  return /^\/c\/audio\/[a-z0-9-]{1,60}\.(mp3|ogg|wav)$/.test(s) ? s : null;
}

/* ------------------------------------------------------------------- voices */

export const WAVES = ['square', 'triangle', 'sawtooth', 'noise'] as const;
export type Wave = (typeof WAVES)[number];
/** A character's speech blip: pitch in Hz, waveform, speed (1 = normal, 2 = blips twice as often). */
export interface Voice {
  pitch: number;
  wave: Wave;
  rate: number;
}
export const VOICE_LIMITS = { pitch: [60, 1400], rate: [0.5, 2] } as const;
/** The narrator: low, soft, unhurried. */
export const NARRATOR: Voice = { pitch: 150, wave: 'triangle', rate: 0.8 };

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/** A voice from untrusted input, or null when it isn't one. */
export function normVoice(v: unknown): Voice | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const pitch = Number(o.pitch), rate = Number(o.rate ?? 1);
  if (!Number.isFinite(pitch) || !Number.isFinite(rate) || !(WAVES as readonly string[]).includes(String(o.wave))) return null;
  return { pitch: Math.round(clamp(pitch, VOICE_LIMITS.pitch)), wave: o.wave as Wave, rate: Math.round(clamp(rate, VOICE_LIMITS.rate) * 100) / 100 };
}

const SIZE_PITCH: Record<string, number> = { tiny: 900, small: 560, medium: 300, large: 170, huge: 110, gargantuan: 75 };
const SMALL_RACE = /halfling|gnome|goblin|kobold|pixie|sprite|fairy/i;

/** The voice a character gets until someone sets one: pitch from its size (small creatures higher, big ones
 *  lower) moved up to half an octave either way by a hash of its name; waveform and speed from the name and
 *  its creature type (undead hiss, constructs buzz, beasts are soft). The same name always sounds the same. */
export function defaultVoice(name: string, size?: string, type?: string): Voice {
  let h = 2166136261;
  for (const ch of String(name).toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const sz = size && SIZE_PITCH[size] ? size : SMALL_RACE.test(type || '') ? 'small' : 'medium';
  const pitch = SIZE_PITCH[sz] * 2 ** (((h % 13) - 6) / 12);
  const ty = String(type || '').toLowerCase();
  const wave: Wave = /undead|elemental|ooze/.test(ty) ? 'noise' : /construct|fiend/.test(ty) ? 'sawtooth' : /beast|fey|plant/.test(ty) ? 'triangle' : (['square', 'triangle', 'square', 'sawtooth'] as const)[(h >>> 4) % 4];
  const rate = 0.8 + ((h >>> 8) % 5) * 0.1;
  return normVoice({ pitch, wave, rate })!;
}

/** The voice a character speaks with: its own, else the default from its name, its template's size and
 *  type (or its race). Players get NPC voices filled in by the server (they have no library). */
export function voiceOf(s: Pick<GameState, 'library'>, c: Pick<Character, 'sheet' | 'libraryId'>): Voice {
  const tpl = c.libraryId ? s.library[c.libraryId] : undefined;
  return c.sheet.voice || defaultVoice(c.sheet.name, tpl?.size, tpl?.type || c.sheet.race);
}
