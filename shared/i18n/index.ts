// Localization: t(key, params) looks a text up in the current language (English when it's missing there).
// Dictionaries are flat: en.ts is the source of truth, de.ts the German one (tests check they match).
//
// Templates: "{name}" is replaced by params.name. A param whose name starts with "_" holds keys, not text:
// "a.b,c.d" is translated (with the same params) and joined with ", " (a key that doesn't exist shows the
// part after its last dot, so "cond.stunned" without an entry still reads "stunned"). That lets the server
// send one line made of translatable pieces, e.g. { _res: 'frag.hit' }. Plurals: when params.n is 1 and
// "<key>.one" exists, that one is used.
//
// The server talks in "messages": msg(key, params) packs a key and its params into a string (a refusal or
// a log line can then travel where a plain string did); english() unpacks it to English for the AI, tests
// and the `text` fallback, tm() translates it on a client.
import { de } from './de.ts';
import { en } from './en.ts';
import { MARK, msg } from './msg.ts';
import { distText, unitsLang } from '../units.ts';

export type Params = Record<string, string | number>;
export type Lang = 'en' | 'de';
export type Dict = Record<string, string>;
export const LANGS: Record<Lang, string> = { en: 'English', de: 'Deutsch' };
const DICTS: Record<Lang, Dict> = { en, de };

let lang: Lang = 'en';
const subs = new Set<() => void>();

export const getLang = () => lang;
export const isLang = (l: unknown): l is Lang => typeof l === 'string' && Object.hasOwn(DICTS, l);
export function setLang(l: string) {
  const next = isLang(l) ? l : 'en';
  if (next === lang) return;
  lang = next;
  unitsLang(next); // the default units follow the language (shared/units.ts)
  subs.forEach(f => f());
}
/** Called whenever the language changes; returns the unsubscribe function. */
export function onLang(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

export const hasKey = (key: string) => Object.hasOwn(en, key);

function lookup(l: Lang, key: string, params?: Params): string | undefined {
  const d = DICTS[l];
  if (params?.n === 1 && Object.hasOwn(d, `${key}.one`)) return d[`${key}.one`];
  if (Object.hasOwn(d, key)) return d[key];
  if (l !== 'en') return lookup('en', key, params);
}

/** A text in the given language. Unknown keys come back as the key itself. */
export function tr(l: Lang, key: string, params?: Params): string {
  const tpl = lookup(l, key, params);
  if (tpl === undefined) return key;
  return tpl.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = params?.[name];
    if (v === undefined) return m;
    if (!name.startsWith('_')) return typeof v === 'number' && !Number.isInteger(v) ? String(Math.round(v * 100) / 100) : String(v); // 22.750000000000004 ft -> 22.75
    return String(v)
      .split(',')
      .filter(Boolean)
      .map(k => (lookup(l, k, params) !== undefined ? tr(l, k, params) : k.slice(k.lastIndexOf('.') + 1)))
      .join(', ');
  });
}

/** A text in the current language, distances in the chosen units (shared/units.ts: feet stay feet unless
 *  metres are chosen; the AI and the server's English use tr / english, always feet). */
export const t = (key: string, params?: Params) => distText(tr(lang, key, params));

/* ------------------------------------------------------------------ messages */

export { msg };

export function parseMsg(s: unknown): { key: string; params?: Params } | undefined {
  if (typeof s !== 'string' || !s.startsWith(MARK)) return;
  const i = s.indexOf(MARK, 1);
  return i < 0 ? { key: s.slice(1) } : { key: s.slice(1, i), params: JSON.parse(s.slice(i + 1)) };
}

/** A message (or plain text) in English. */
export function english(s: string): string {
  const m = parseMsg(s);
  return m ? tr('en', m.key, m.params) : s;
}

/** A message (or plain text) in the current language. */
export function tm(s: string): string;
export function tm(s: string | undefined): string | undefined;
export function tm(s: string | undefined) {
  const m = parseMsg(s);
  return m ? t(m.key, m.params) : s;
}

/** The params of message `m` plus its key under `as`, to embed it in another message as a "_" param. */
export function nest(m: string, as: string): Params {
  const p = parseMsg(m);
  return p ? { ...p.params, [as]: p.key } : { [as]: '' };
}

/** A server answer's refusal in the current language (keyed when the server sent a key). */
export const errorText = (r: { error?: string; errorKey?: string; errorParams?: Params }) =>
  r.errorKey ? t(r.errorKey, r.errorParams) : r.error || '';
