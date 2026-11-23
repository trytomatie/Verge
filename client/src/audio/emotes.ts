// Emotes: 12 x 12 pixel icons drawn in code (shown over a token without a matching sprite animation, and in
// the emote wheel and menus) and a little jingle in the emoter's voice.
import { EMOTES, type Emote, type Voice } from '../../../shared/audio.ts';
import { audio } from '../sfx.tsx';
import { blip } from './voice.ts';

export const PALETTE: Record<string, number> = { k: 0x1b1420, y: 0xf6c945, o: 0xf08a3c, w: 0xf4f1e8, r: 0xd8434b, b: 0x5aa7e8, p: 0xf29ab4 };

const FACE = [
  '...kkkkkk...', '..kyyyyyyk..', '.kyyyyyyyyk.', 'kyyyyyyyyyyk', 'kyyyyyyyyyyk', 'kyyyyyyyyyyk',
  'kyyyyyyyyyyk', 'kyyyyyyyyyyk', 'kyyyyyyyyyyk', '.kyyyyyyyyk.', '..kyyyyyyk..', '...kkkkkk...',
];
/** The round face with `over` drawn on top ('.' keeps the face) and its yellow swapped for `body`. */
const face = (over: string[], body = 'y') => FACE.map((row, y) => [...row].map((c, x) => (over[y]?.[x] && over[y][x] !== '.' ? over[y][x] : c === 'y' ? body : c)).join(''));
const E = '............';

const GRIDS: Record<Emote, string[]> = {
  wave: [
    '..k.k.k.k...', '.kykykykyk..', '.kykykykyk..', '.kykykykyk..', '.kyyyyyyyk..', 'kkyyyyyyyk..',
    'kyyyyyyyyk..', '.kyyyyyyyk..', '..kyyyyyk...', '..kyyyyyk...', '...kyyyk....', '...kkkkk....',
  ],
  cheer: [
    '.....kk.....', '....kyyk....', '....kyyk....', 'kkkkkyykkkkk', 'kyyyyyyyyyyk', '.kyyyyyyyyk.',
    '..kyyyyyyk..', '..kyyyyyyk..', '.kyyykkyyyk.', '.kyyk..kyyk.', 'kyyk....kyyk', 'kkk......kkk',
  ],
  laugh: face([E, E, E, '...k....k...', '..k.k..k.k..', E, '...kkkkkk...', '...krrrrk...', '....kkkk....']),
  bow: face([E, E, E, E, '...k....k...', '..k.k..k.k..', '.pp......pp.', '...k....k...', '....kkkk....']),
  shrug: face([E, E, '...kk...kk..', E, '...k....k...', '...k....k...', E, E, '...kkkkkk...']),
  angry: face([E, E, '..k......k..', '...kk..kk...', '...k....k...', E, E, '....kkkk....', '...k....k...'], 'o'),
  cry: face([E, E, E, '..kk....kk..', '...k....k...', '...b....b...', '...b....b...', '...b.kk.b...', '...bk..kb...']),
  think: [
    '...kkkkk....', '..kwwwwwk...', '.kwwkkkwwk..', '.kwk...kwwk.', '..k....kwwk.', '......kwwk..',
    '.....kwwk...', '.....kwwk...', '......kk....', '.....kkkk...', '.....kwwk...', '.....kkkk...',
  ],
  heart: [
    E, '.kkk....kkk.', 'krrrk..krrrk', 'krwrrkkrrrrk', 'krwrrrrrrrrk', 'krrrrrrrrrrk',
    '.krrrrrrrrk.', '..krrrrrrk..', '...krrrrk...', '....krrk....', '.....kk.....', E,
  ],
  sleep: face(['........bbbb', '..........b.', '.........b..', '........bbbb', E, '..kkk..kkk..', E, '.....kk.....', '.....kk.....']),
  point: [
    '....kkkk....', '....kwwk....', '....kwwk....', '....kwwk....', '....kwwk....', '.kkkkwwkkkk.',
    '.kwwwwwwwwk.', '..kwwwwwwk..', '...kwwwwk...', '....kwwk....', '.....kk.....', E,
  ],
  dance: [
    '.....kk.....', '.....kbk....', '.....kbbk...', '.....kbkbk..', '.....kbk.bk.', '.....kbk..k.',
    '.....kbk....', '..kkkkbk....', '.kbbbbbk....', '.kbbbbbk....', '..kbbbk.....', '...kkk......',
  ],
};

export const isEmote = (e: string): e is Emote => (EMOTES as readonly string[]).includes(e);
export const emoteGrid = (e: Emote) => GRIDS[e];

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const urls = new Map<Emote, string>();
/** The icon as an SVG data url (crisp pixels at any size). */
export function emoteIconUrl(e: Emote) {
  let u = urls.get(e);
  if (!u) {
    const rects = GRIDS[e].flatMap((row, y) => [...row].map((c, x) => (PALETTE[c] !== undefined ? `<rect x="${x}" y="${y}" width="1" height="1" fill="${hex(PALETTE[c])}"/>` : ''))).join('');
    u = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" shape-rendering="crispEdges">${rects}</svg>`)}`;
    urls.set(e, u);
  }
  return u;
}

/** Each emote's jingle: semitones from the speaker's pitch, one step every `ms`. */
const TUNES: Record<Emote, { notes: number[]; ms: number }> = {
  wave: { notes: [0, 5], ms: 110 }, cheer: { notes: [0, 4, 7, 12], ms: 70 }, laugh: { notes: [7, 4, 7, 4, 7], ms: 75 },
  bow: { notes: [5, 0], ms: 160 }, shrug: { notes: [3, 0, 3], ms: 120 }, angry: { notes: [-5, -6, -5], ms: 90 },
  cry: { notes: [7, 5, 3, 0], ms: 170 }, think: { notes: [0, 2, 4], ms: 150 }, heart: { notes: [0, 7, 12], ms: 120 },
  sleep: { notes: [5, 0, -5], ms: 260 }, point: { notes: [0, 12], ms: 90 }, dance: { notes: [0, 4, 7, 4, 0, 4, 7], ms: 85 },
};

export function emoteSound(e: Emote, v: Voice) {
  try {
    const t0 = audio().currentTime + 0.02, tune = TUNES[e];
    tune.notes.forEach((n, i) => blip(v, t0 + (i * tune.ms) / 1000, 2 ** (n / 12)));
  } catch (err) {
    console.warn('[emote]', err);
  }
}
