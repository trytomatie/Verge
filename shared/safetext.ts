// Player text on its way to an AI (the AI DM over MCP, the app-run DM's briefing, AI player seats). Players type
// says, gambits, cast notes, names, notes and items; none of it may read as a line from the human DM, the rules or
// the log (a say with a line break followed by `DM tells you ...` once made the AI hand out gold and levels). So the
// AI gets such text on one line (line breaks shown as RETURN), without control or invisible characters, and free
// text inside double quotes it can't close (" and \ escaped as in JSON). Names never carry a double quote. Lines
// from players are labelled (`player Bob (as Ostric) says: "..."`), so only the real DM chat makes a
// "DM tells you" line. Names players pick are also checked here: reserved names (DM, System, AI...) and look-alikes.
// Plain ASCII on purpose (escapes, like shared/stream.ts).

/** Shown where a player's text had a line break. */
export const RETURN = '\u23ce';
const BREAK = /\r\n|[\n\r\u000b\u000c\u0085\u2028\u2029]/g;
// control characters, soft hyphen, joiners and zero-width marks, bidi controls, variation selectors, BOM, Hangul
// fillers, interlinear marks, tag characters: invisible, so they could hide text or make one name pass for another
const HIDDEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
// the combining ones (grapheme joiner, Khmer inherent vowels, Mongolian and Unicode variation selectors) by code
// point: a regex character class with combining marks in it is misread (lint no-misleading-character-class)
const HIDDEN_MARKS: [number, number][] = [[0x34f, 0x34f], [0x17b4, 0x17b5], [0x180b, 0x180f], [0xfe00, 0xfe0f], [0xe0100, 0xe01ef]];
const mark = (ch: string) => { const c = ch.codePointAt(0)!; return HIDDEN_MARKS.some(([a, b]) => c >= a && c <= b); };

/** One line: line breaks become `br` (" RETURN " by default), tabs a space; control and invisible characters go. */
export function flat(s: unknown, br = ` ${RETURN} `): string {
  const t = String(s ?? '').replace(BREAK, br).replace(/\t/g, ' ').replace(HIDDEN, '');
  return /[\u0300-\uffff]|[\ud800-\udfff]/.test(t) ? [...t].filter(ch => !mark(ch)).join('') : t; // the slow path only for text that may hold one
}

/** Free text from a player for the AI: one line in double quotes it can't close, at most `max` characters inside. */
export function said(s: unknown, max = 2000): string {
  const t = flat(s);
  return JSON.stringify(t.length > max ? t.slice(0, max - 3) + '...' : t);
}

/** A name for the AI: one line, no double quotes (it can neither open nor close a quote), at most `max` long. */
export function aiName(s: unknown, max = 60): string {
  const t = flat(s, ' ').replace(/["\u201c\u201d\u201e\u201f\u00ab\u00bb]/g, "'").replace(/\s+/g, ' ').trim();
  return (t.length > max ? t.slice(0, max - 3) + '...' : t) || '?';
}

/** A name a player types (login, a new PC): NFKC (full-width and styled letters become plain ones), one line, no
 *  invisible characters, single spaces, at most `max` long. */
export function cleanPlayerName(s: unknown, max = 30): string {
  return flat(String(s ?? '').normalize('NFKC'), ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

// Letters from other scripts that look like Latin ones (Cyrillic, Greek), lower case after toLowerCase.
const LOOKS: Record<string, string> = {
  '\u0430': 'a', '\u0432': 'b', '\u0435': 'e', '\u0451': 'e', '\u043a': 'k', '\u043c': 'm', '\u043d': 'h', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c',
  '\u0442': 't', '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0457': 'i', '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u051b': 'q', '\u051d': 'w',
  '\u03b1': 'a', '\u03b2': 'b', '\u03b5': 'e', '\u03b6': 'z', '\u03b7': 'h', '\u03b9': 'i', '\u03ba': 'k', '\u03bc': 'm', '\u03bd': 'v', '\u03bf': 'o',
  '\u03c1': 'p', '\u03c4': 't', '\u03c5': 'u', '\u03c7': 'x', '\u0261': 'g', '\u0131': 'i', '\u0237': 'j',
};
/** A name reduced to how it looks: NFKC, lower case, accents off, look-alike letters to Latin, then only letters
 *  and digits. "Alice", "alice", "Al\u0456ce" with a Cyrillic i and "A l i c e" all give "alice". */
export function nameSkeleton(s: unknown): string {
  const t = cleanPlayerName(s, 200).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return [...t].map(ch => LOOKS[ch] ?? ch).join('').replace(/\u00df/g, 'ss').replace(/[^a-z0-9]/g, '');
}

/** Names no player may take: they would pass for the DM, the game or the AI (English and German). */
const RESERVED = new Set(['dm', 'gm', 'sl', 'dungeonmaster', 'gamemaster', 'spielleiter', 'spielleiterin', 'narrator', 'erzahler', 'erzahlerin', 'erzaehler', 'erzaehlerin', 'system', 'sys', 'ai', 'ki', 'aidm', 'kidm', 'aidungeonmaster', 'verge', 'admin', 'server', 'host']);
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };
/** Is this a reserved name, or one that looks like it ("D.M.", "dm", "D\u041c" with a Cyrillic M, "Sy5tem", "D M 2")? Digits are
 *  read as letters (0 = o, 1 = i ...), and a reserved word with only digits after it ("DM2") counts too. */
export function reservedName(s: unknown): boolean {
  const k = nameSkeleton(s);
  if (!k) return false;
  const letters = k.replace(/[0-9]/g, d => LEET[d] ?? d);
  return RESERVED.has(letters) || RESERVED.has(k.replace(/[0-9]+$/, '')) || RESERVED.has(letters.replace(/[0-9]+$/, ''));
}
