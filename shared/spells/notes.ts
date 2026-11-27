// Spells whose effect is what the caster wants (Minor Illusion: which image or sound; Message: the words):
// the engine doesn't model that, so the caster states it in a short note when casting. The note goes into
// the log and into the DM queue (kind 'cast'), and the DM (or the AI DM) rules on what happens.
// Spell key -> what the cast asks: i18n `note.ask.<kind>` (shared/i18n/spells.*.ts).
// Command is not here: its five commands are picks the engine plays (level1.ts).

export const NOTE_SPELLS: Record<string, string> = {
  // illusions: what it looks or sounds like
  'minor illusion': 'look',
  'silent image': 'look',
  'major image': 'look',
  'hallucinatory terrain': 'look',
  'programmed illusion': 'look',
  'mirage arcane': 'look',
  'project image': 'look',
  'phantasmal force': 'phantasm',
  // your own look
  'disguise self': 'form',
  'alter self': 'form',
  'seeming': 'form',
  'shapechange': 'form',
  // small tricks and helpers
  'mage hand': 'hand',
  'prestidigitation': 'do',
  'thaumaturgy': 'do',
  'druidcraft': 'do',
  'unseen servant': 'do',
  'telekinesis': 'do',
  'create or destroy water': 'do',
  'control water': 'do',
  'plant growth': 'do',
  'hallow': 'do',
  'guards and wards': 'do',
  'control weather': 'do',
  'wish': 'do',
  // words to someone
  'message': 'say',
  'sending': 'say',
  'animal messenger': 'say',
  'dream': 'say',
  'magic mouth': 'say',
  'telepathy': 'say',
  'glibness': 'say',
  'illusory script': 'write',
  // what they are told to do
  'suggestion': 'suggest',
  'mass suggestion': 'suggest',
  'geas': 'suggest',
  'modify memory': 'memory',
  // questions
  'augury': 'ask',
  'divination': 'ask',
  'commune': 'ask',
  'commune with nature': 'ask',
  'contact other plane': 'ask',
  'legend lore': 'ask',
  // searching
  'locate object': 'find',
  'locate creature': 'find',
  'locate animals or plants': 'find',
  'find the path': 'find',
  // making and shaping
  'fabricate': 'make',
  'creation': 'make',
  'stone shape': 'make',
  'move earth': 'make',
  // set up for later
  'glyph of warding': 'trigger',
  'contingency': 'trigger',
  'symbol': 'trigger',
};

/** Bar entries that aren't spells but steer one and so ask the same note (entry id -> spell key):
 *  Mage Hand Legerdemain (Arcane Trickster) is the bonus-action Mage Hand. */
export const NOTE_ENTRIES: Record<string, string> = {
  'feat:mage-hand-legerdemain': 'mage hand',
};

/** The longest note kept (chat-like text from players and AI: cut, shown as plain text). */
export const NOTE_MAX = 200;

/** Does casting this spell (data key) ask for a note? Returns the i18n key of the question. */
export const noteAsk = (key: string): string | undefined => (NOTE_SPELLS[key] ? `note.ask.${NOTE_SPELLS[key]}` : undefined);

/** A note as stored: one line, no control characters, at most NOTE_MAX characters. */
export const cleanNote = (s: unknown): string => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, NOTE_MAX).trim() : '');
