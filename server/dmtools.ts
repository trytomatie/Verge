// Helpers that keep the AI DM consistent across sessions: how NPCs talk (NpcTemplate.voice).
import type { GameState, Id, NpcTemplate } from '../shared/types.ts';

const low = (x: string) => x.trim().toLowerCase();

/** The library entry behind a character (its template), if any. */
export const templateOf = (s: GameState, charId?: Id): NpcTemplate | undefined => {
  const c = charId ? s.characters[charId] : undefined;
  return c?.kind === 'npc' && c.libraryId ? s.library[c.libraryId] : undefined;
};

/** How an NPC talks: from a character (a placed copy shares its template's line) or a speaker name (a
 *  character, then a library entry; "Kobold 2" finds "Kobold"). undefined when nothing is set. */
export function talksLike(s: GameState, who: { charId?: Id; name?: string }): { name: string; voice: string } | undefined {
  let tpl = templateOf(s, who.charId);
  if (!tpl && who.name) {
    const n = low(who.name), bare = n.replace(/\s+\d+$/, '');
    const c = Object.values(s.characters).find(x => x.kind === 'npc' && low(x.sheet.name) === n);
    tpl = (c && templateOf(s, c.id)) || Object.values(s.library).find(t => low(t.sheet.name) === n || low(t.sheet.name) === bare);
  }
  const voice = tpl?.voice?.trim();
  return tpl && voice ? { name: tpl.sheet.name, voice } : undefined;
}

/** "How Old Mags talks: ..." for a tool result, or ''. */
export function voiceLine(s: GameState, who: { charId?: Id; name?: string }): string {
  const v = talksLike(s, who);
  return v ? `How ${v.name} talks: ${v.voice}` : '';
}
