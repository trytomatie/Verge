// Building blocks for the action schemas (shared/actions/*). Every action that reaches the table is checked
// against its schema first (server/validate.ts): types are strict, numbers finite, strings capped and cleaned
// of control characters, arrays bounded. Unknown fields are dropped, so a schema is the real contract of its
// handler: a field the handler reads must be in it.
import { z } from 'zod';

/** Control characters out (\n and \t stay). \u0001 is the i18n message mark (shared/i18n/msg.ts): a user string
 *  that kept it could pass for a system line in the log. */
export const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

// String caps (characters)
export const ID = 100; // ids, keys, enum-like words
export const NAME = 200; // names, labels, titles
export const TEXT = 4000; // a line, a description, a chat message
export const LONG = 50000; // notes, journal and handout bodies, memory summaries
export const URL = 2_000_000; // an image url or data: url

/** One line: line breaks and tabs become spaces, then clean. Names and one-line texts (a say, a gambit): a line
 *  break there has no use, and in text that reaches the AI it could start a line that looks like the DM's
 *  (shared/safetext.ts renders player text for the AI on top of this). */
export const oneLine = (s: string) => clean(s.replace(/\r\n|[\n\r\u000b\u000c\u0085\u2028\u2029\t]/g, ' '));

/** A string, control characters removed, at most `max` long. Up to NAME long (names, labels, titles, ids) it is
 *  one line (oneLine); longer texts keep their line breaks (notes, descriptions). */
export const str = (max = TEXT) => z.string().max(max).transform(max <= NAME ? oneLine : clean);
/** A one-line text longer than a name (a say, a gambit, a cast note, a talk answer). */
export const line = (max = TEXT) => z.string().max(max).transform(oneLine);
/** An id (token, character, scene...). */
export const id = () => str(ID);
/** A finite number (NaN and Infinity are refused). */
export const num = () => z.number(); // zod 4: rejects NaN and Infinity
/** A finite whole number. */
export const int = () => z.number().int();
export const bool = () => z.boolean();
/** An array of at most `max` items. */
export const arr = <T extends z.ZodType>(item: T, max = 1000) => z.array(item).max(max);
/** A square key "x,y" (handlers check it's inside the grid). */
export const sq = () => str(40);
/** A [x, y] point. */
export const pt = () => z.tuple([num(), num()]);

/** Free-form data (a sheet, a patch, a stat block): any JSON, strings cleaned and capped, bounded in size and
 *  depth. For the big nested objects whose handlers check the fields themselves. */
const JSON_DEPTH = 12;
/** Object keys: capped, and none that would reach a prototype when assigned. */
const key = () => z.string().max(NAME).refine(k => k !== '__proto__' && k !== 'constructor' && k !== 'prototype', 'reserved key');
function jsonAt(depth: number): z.ZodType {
  const leaf = z.union([str(URL), num(), z.boolean(), z.null()]);
  if (depth >= JSON_DEPTH) return leaf;
  const inner = z.lazy(() => jsonAt(depth + 1));
  return z.union([leaf, z.array(inner).max(5000), z.record(key(), inner)]);
}
/** Undefined fields dropped (deep), undefined array items null, as JSON would send them: objects built in server
 *  code ({ subclass: undefined }) still parse. */
const asJson = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(x => (x === undefined ? null : asJson(x))) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, asJson(x)])) : v;
export const json = () => z.preprocess(asJson, jsonAt(0)) as unknown as z.ZodType<unknown>; // typed loosely: callers pass their own interfaces
/** A JSON object (record of free-form values). */
export const jsonObj = () => z.preprocess(asJson, z.record(key(), jsonAt(1))) as unknown as z.ZodType<Record<string, any>>;

/** An action: `type` plus its fields. */
export const act = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ type: z.literal(type), ...shape });
