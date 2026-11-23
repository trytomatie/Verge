// msg() on its own, without the dictionaries: shared/classes/* use it and en.ts imports shared/classes, so
// this file must not import anything (see index.ts for what messages are).
export const MARK = '\u0001';

/** A key + params packed into a string (see the top of index.ts). */
export const msg = (key: string, params?: Record<string, string | number>) => MARK + key + (params ? MARK + JSON.stringify(params) : '');
