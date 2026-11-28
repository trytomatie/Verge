// Stage directions in spoken lines: the AI (and players) write actions between asterisks inside say / talk
// text ("*presses a hand to her side* ...I went down."). The text is stored as written (the AI reads it back
// as is); the clients split it here and show the actions apart from the speech: speech bubbles on the map
// (client/src/map/effects.ts), the conversation window and the log (client/src/speech.tsx).
import type { Emote } from './audio.ts';

export interface SpeechPart {
  text: string;
  act: boolean; // a stage direction (between asterisks), not spoken
}

/** Speech already shows as speech: quote marks the AI wraps around a whole spoken part ('*nods* "Fine."')
 *  would show twice, so they go. A quote inside the words ('"Token." I heard that.') stays. */
function unquote(t: string): string {
  const m = t.match(/^["“„«]([^"“”„«»]*)["”“»]$/);
  return m ? m[1].trim() : t;
}

/** Splits a line at its asterisks: odd stretches are actions. An unclosed `*` makes the rest of the line an
 *  action ("*nods slowly"); markdown **bold** is just text, other runs of asterisks count as one; empty parts are dropped and
 *  whitespace is tidied, so the parts never carry a raw asterisk. Plain text = one spoken part. */
export function speechParts(text: string): SpeechPart[] {
  const out: SpeechPart[] = [];
  const plain = String(text ?? '').replace(/\*\*([^*]+)\*\*/g, '$1'); // markdown **bold**: just the words
  plain.split(/\*+/).forEach((raw, i) => {
    const act = i % 2 === 1;
    let t = raw.replace(/\s+/g, ' ').trim();
    if (!act) t = unquote(t);
    if (!t) return;
    const prev = out.at(-1);
    if (prev && prev.act === act) prev.text += ' ' + t; // "*a**b*" or an empty part in between
    else out.push({ text: t, act });
  });
  return out;
}

/** The spoken words only (actions left out), e.g. for the voice blips; '' when the line is all action. */
export const spokenText = (text: string) => speechParts(text).filter(p => !p.act).map(p => p.text).join(' ');

/** Obvious actions that have an emote (shared/audio.ts EMOTES): the first stage direction that names one. */
const EMOTE_WORDS: [RegExp, Emote][] = [
  [/\b(laugh|laughs|laughing|chuckles?|giggles?|cackles?)\b/i, 'laugh'],
  [/\b(waves?|waving)\b/i, 'wave'],
  [/\b(cheers?|cheering|whoops?)\b/i, 'cheer'],
  [/\b(bows|bowing|curtsies|curtsy)\b/i, 'bow'], // not "bow": "*draws her bow*"
  [/\b(shrugs?|shrugging)\b/i, 'shrug'],
  [/\b(sobs?|sobbing|weeps?|weeping|crying)\b/i, 'cry'], // not "cries": "cries out" is a shout
  [/\b(points|pointing)\b/i, 'point'],
  [/\b(dances?|dancing)\b/i, 'dance'],
];
export function actionEmote(text: string): Emote | undefined {
  for (const p of speechParts(text)) {
    if (!p.act) continue;
    const hit = EMOTE_WORDS.find(([re]) => re.test(p.text));
    if (hit) return hit[1];
  }
  return undefined;
}
