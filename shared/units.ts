// Display units for distances: feet or metres. Display only: rules, saved data and the AI stay in feet.
// The official German D&D convention: 5 ft = 1.5 m (1 ft = 0.3 m), so 30 ft = 9 m, 60 ft = 18 m.
// The choice is per browser (client/src/ui.tsx UnitsPicker); unset, it follows the language (de -> m).
//
// Every distance people see goes through here: fmtDist(ft) for a number, distText(text) for text that
// already says "N ft" / "N feet" / "N-foot" / "N Fuß" (translated templates, spell and feature texts,
// stat blocks). shared/i18n t() / tm() run distText on everything they return, so a template like
// "{ft} ft" comes out in metres without each caller doing it.
export type Units = 'ft' | 'm';
type L = 'en' | 'de';

let chosen: Units | null = null;
let langNow: L = 'en';
const subs = new Set<() => void>();

/** The units in use: the browser's choice, else by language (German: metres). */
export const getUnits = (): Units => chosen ?? (langNow === 'de' ? 'm' : 'ft');
export const isUnits = (u: unknown): u is Units => u === 'ft' || u === 'm';
/** Set (or with null: forget) the browser's choice. */
export function setUnits(u: Units | null) {
  chosen = u;
  subs.forEach(f => f());
}
/** True once the browser has a choice of its own (the switch, ?units=, or a kept one, see keepUnits). */
export const unitsChosen = () => chosen !== null;
/** Before a language switch by hand: the units shown now become the choice, so switching to German doesn't silently
 *  turn feet into metres (only the very first default follows the language). Returns the units. */
export function keepUnits(): Units {
  if (chosen === null) setUnits(getUnits());
  return getUnits();
}
/** Told by shared/i18n when the language changes (the default follows it). */
export function unitsLang(l: L) {
  langNow = l;
}
export function onUnits(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

/** Feet as metres (1 ft = 0.3 m), rounded to a tenth. */
export const metres = (ft: number) => Math.round(ft * 3) / 10;

/** A number for people: whole, else one decimal, with a decimal comma in German. */
function num(v: number, l: L) {
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return l === 'de' ? s.replace('.', ',') : s;
}

/** A distance in feet as people read it: "30 ft" or "9 m" ("1,5 m" in German). */
export function fmtDist(ft: number, units: Units = getUnits(), l: L = langNow) {
  if (units === 'm') return `${num(metres(ft), l)} m`;
  return `${num(Math.round(ft * 10) / 10, l)} ${l === 'de' ? 'Fuß' : 'ft'}`;
}

/** Just the number of a distance in the chosen units (a stat box whose label already says what it is). */
export const distNum = (ft: number, units: Units = getUnits(), l: L = langNow) => (units === 'm' ? num(metres(ft), l) : String(ft));

// "20 ft", "20 ft.", "80/320 ft", "30 x 40 ft", "20 feet", "20-foot", "1 foot", "20 Fuß", "20-Fuß-"
const FEET = /(\d+(?:[.,]\d+)?)(?:(\s*\/\s*)(\d+(?:[.,]\d+)?))?(?:(\s*x\s*)(\d+(?:[.,]\d+)?))?(\s+|-)(feet|foot|ft\b\.?|Fuß(?:-(?=\w))?)/g;

/** Text with feet in it, converted to metres when that is the choice ("a 20-foot radius" -> "a 6 m radius",
 *  "Range 80/320 ft" -> "Range 24/96 m"). Feet stay as they are otherwise. */
export function distText(text: string, units: Units = getUnits(), l: L = langNow) {
  if (units !== 'm' || !text) return text;
  return text.replace(FEET, (_all, a: string, slash?: string, b?: string, times?: string, c?: string, gap?: string, word?: string) => {
    const m = (v: string) => num(metres(Number(v.replace(',', '.'))), l);
    const nums = `${m(a)}${slash && b ? slash + m(b) : ''}${times && c ? times + m(c) : ''}`;
    if (word!.startsWith('Fuß-')) return `${nums}-m-`; // "20-Fuß-Radius" -> "6-m-Radius"
    if (word!.startsWith('Fuß') && gap === '-') return `${nums}-m`;
    return `${nums} m${word!.endsWith('.') ? '.' : ''}`; // "a 20-foot radius" -> "a 6 m radius"; "60 ft." keeps its dot
  });
}
