// Portraits and other pictures players can set. A picture from an outside host would make every viewer's browser
// (the DM's and the desktop app's too) ask that host for it, which tells it their IP and when they are online. So
// players may only use pictures from this server: Verge's uploads (/c/...), its built-in art (/assets/...) or an
// inline data: PNG (the creator's portrait cut from the sprite). The DM may link an outside picture (their own
// choice): on an NPC as it is; on a PC the server marks it (Sheet.portraitDm), so an outside link a player set in
// an old save is never shown (clients draw the initials instead).

const SAME_SITE = /^(\/c\/[\w./%-]{1,400}|\/assets\/[\w./%-]{1,400}|data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]{1,200000})$/;

/** Is this a picture on this server (or inline), safe to load for every viewer? */
export const sameSiteImage = (u: unknown): u is string => typeof u === 'string' && SAME_SITE.test(u) && !u.split('/').includes('..');

/** The portrait to draw: a same-site one always; an outside link only when the DM set it (an NPC or library entry,
 *  which only the DM side edits, or a PC marked portraitDm). Anything else: undefined (draw the initials). */
export function portraitOf(c: { kind?: string; sheet?: { portrait?: string; portraitDm?: boolean } } | undefined): string | undefined {
  const p = c?.sheet?.portrait;
  if (!p) return undefined;
  if (sameSiteImage(p)) return p;
  return c?.kind !== 'pc' || c.sheet?.portraitDm ? p : undefined;
}
