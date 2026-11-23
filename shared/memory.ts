// Whose memory a character uses (server/memory.ts, the DM card's Memory section): every copy of a library
// NPC shares its template's ("lib:<libraryId>"), everyone else has their own (the character id).
import type { Character } from './types.ts';

export const memKey = (c: Pick<Character, 'id' | 'libraryId'>) => (c.libraryId ? `lib:${c.libraryId}` : c.id);
