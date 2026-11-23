// The magic items' descriptions, `item.<key>.text` in English and German (split by key: a-h, i-p, q-z).
import { textA } from './text-a.ts';
import { textI } from './text-i.ts';
import { textR } from './text-r.ts';

export const magicTexts = {
  en: { ...textA.en, ...textI.en, ...textR.en } as Record<string, string>,
  de: { ...textA.de, ...textI.de, ...textR.de } as Record<string, string>,
};
