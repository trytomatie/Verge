// Dev review tool: the pure parts (tests/review.test.ts). DOM-like inputs are plain interfaces so node can test them.

/** Just what selectorPath reads of an element. */
export type ElLike = { tagName: string; id?: string; className?: unknown; parentElement?: ElLike | null; getAttribute?(n: string): string | null };

const classesOf = (el: ElLike): string[] =>
  typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean) : []; // an SVG's className is an object

/** A short CSS-ish path to an element: up to `depth` steps, stopping at the first id ("div#root > main.dm > button.btn"). */
export function selectorPath(el: ElLike | null | undefined, depth = 5): string {
  const parts: string[] = [];
  for (let e = el; e && parts.length < depth; e = e.parentElement) {
    const tag = e.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    if (e.id) {
      parts.unshift(`${tag}#${e.id}`);
      break;
    }
    const cls = classesOf(e).slice(0, 3).map(c => '.' + c).join('');
    parts.unshift(tag + cls);
  }
  return parts.join(' > ');
}

/** Whitespace squashed, at most `n` characters (an ellipsis when cut). */
export function excerpt(s: string | null | undefined, n = 120): string {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/** A box from two drag corners, with positive width and height. */
export function boxOf(x0: number, y0: number, x1: number, y1: number) {
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
}

/** What the map hook (stage.ts __vergeMap.at) says is under a page point. */
export type MapHit = { square: [number, number]; token: string | null };
type SceneLike = { id: string; name?: string; tokens: Record<string, { id: string; charId?: string; name?: string; x: number; y: number }> };
type StateLike = { activeScene: string; scenes: Record<string, SceneLike>; characters: Record<string, { sheet: { name: string } }> };

/** A token on the active scene as ids and names (its character's name first). */
export function tokenInfo(state: StateLike | null | undefined, id: string | null | undefined) {
  const t = id && state ? state.scenes[state.activeScene]?.tokens[id] : undefined;
  return t ? { id: t.id, name: (t.charId && state!.characters[t.charId]?.sheet.name) || t.name || '', charId: t.charId ?? null, at: [t.x, t.y] } : null;
}

/** The map part of a mark's target: the square, and the token there (id, name, charId) if any. */
export function mapTarget(hit: MapHit | null | undefined, state: StateLike | null | undefined) {
  return hit ? { square: hit.square, token: tokenInfo(state, hit.token) } : undefined;
}

type FullState = StateLike & {
  scenes: Record<string, SceneLike>;
  combat: { round: number; turn: number; order: { tokenId: string }[] } | null;
  players: Record<string, { name: string; charId?: string }>;
};

/** The game context of a review: ids and names only (never the whole state). */
export function gameContext(state: FullState | null | undefined, me: { role: string; id?: string } | null | undefined, sel: { selected: string | null; myToken: string | null } | null | undefined) {
  if (!state) return { activeScene: null, combat: null, selectedToken: null, myToken: null, myChar: null };
  const sc = state.scenes[state.activeScene];
  const tok = (id: string | null | undefined) => tokenInfo(state, id);
  const c = state.combat;
  const charId = me?.role === 'player' && me.id ? state.players[me.id]?.charId : undefined;
  return {
    activeScene: sc ? { id: sc.id, name: sc.name ?? '' } : { id: state.activeScene, name: '' },
    combat: c ? { round: c.round, turn: c.turn, current: tok(c.order[c.turn]?.tokenId) } : null,
    selectedToken: tok(sel?.selected),
    myToken: tok(sel?.myToken),
    myChar: charId ? { id: charId, name: state.characters[charId]?.sheet.name ?? '' } : null,
  };
}

/** A font face as "family|ranges" with the unicode-range normalised (CSS text and FontFace.unicodeRange spell
 *  it differently: U+0000-00FF vs U+0-FF); no range = everything. */
export function fontKey(family: string, range?: string): string {
  const r = (range || 'U+0-10FFFF')
    .split(',')
    .map(p => {
      const [a, b] = p.trim().replace(/^u\+/i, '').split('-');
      const lo = parseInt(a.replace(/\?/g, '0'), 16), hi = parseInt((b ?? a).replace(/\?/g, 'f'), 16);
      return `${lo.toString(16)}-${hi.toString(16)}`;
    })
    .join(',');
  return `${family.replace(/['"]/g, '').trim()}|${r}`;
}

/** Which page the review is of. */
export function pageOf(pathname: string, role: string | undefined): string {
  if (pathname === '/stream') return 'stream';
  if (pathname === '/overlay') return 'overlay';
  return role === 'dm' ? 'dm' : role === 'player' ? 'player' : 'login';
}

/** The slug for the folder name: the first few words of the general note. */
export function slugSource(note: string): string {
  return note.trim().split(/\s+/).slice(0, 5).join(' ');
}

/** Keeps the last `max` console lines (errors and warnings) from page load. */
export function makeLogRing(max = 20) {
  const lines: { level: string; text: string; at: string }[] = [];
  return {
    lines,
    push(level: string, args: unknown[]) {
      const text = args
        .map(a => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })()))
        .join(' ');
      lines.push({ level, text: excerpt(text, 500), at: new Date().toISOString() });
      if (lines.length > max) lines.splice(0, lines.length - max);
    },
  };
}
