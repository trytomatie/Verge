// Bard (PHB p. 51). Behaviour: server/rules/classes/bard.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
// the spell data imports nothing back (no i18n, no classes), so this is no import cycle
import { ALL_SPELLS } from '../spells/index.ts';
import { SKILL_KEYS, at, feat, mod } from './common.ts';
import type { ClassDef } from './types.ts';

/** Magical Secrets: spells of any class up to this spell level, cantrips too (the level-up screen offers them). */
export const secretsUpTo = (lvl: number) => Object.keys(ALL_SPELLS).filter(k => ALL_SPELLS[k].lvl <= lvl).sort((a, b) => ALL_SPELLS[a].lvl - ALL_SPELLS[b].lvl || a.localeCompare(b));
/** Countercharm reaches allies this close (ft). */
export const COUNTERCHARM_FT = 30;

/** Bardic Inspiration die by bard level: d6, d8 at 5, d10 at 10, d12 at 15. */
export const inspirationDie = at({ 1: 6, 5: 8, 10: 10, 15: 12 });
/** Song of Rest die by bard level: d6 at 2, d8 at 9, d10 at 13, d12 at 17. */
export const songDie = at({ 2: 6, 9: 8, 13: 10, 17: 12 });

export const bard: ClassDef = {
  id: 'bard',
  name: 'Bard',
  hitDie: 8,
  primary: ['cha'],
  saves: ['dex', 'cha'],
  armor: ['light'],
  weapons: ['simple', 'hand-crossbow', 'longsword', 'rapier', 'shortsword'],
  tools: ['instrument', 'instrument', 'instrument'],
  skills: { count: 3, from: SKILL_KEYS },
  equipment: [['Rapier', 'Longsword', 'A simple weapon'], ["Diplomat's pack", "Entertainer's pack"], ['Lute', 'Another musical instrument'], ['Leather armor, dagger']],
  spellcasting: {
    ability: 'cha',
    kind: 'full',
    list: 'bard',
    cantrips: at({ 1: 2, 4: 3, 10: 4 }),
    // PHB table minus the 2 Magical Secrets of level 10: those are feature picks that come on top
    // (shared/create.ts featureSpells). shortcut: Magical Secrets 14 / 18 are still in the table, take them out with those features
    known: at({ 1: 4, 2: 5, 3: 6, 4: 7, 5: 8, 6: 9, 7: 10, 8: 11, 9: 12, 10: 12, 11: 13, 13: 14, 14: 16, 15: 17, 17: 18, 18: 20 }),
    ritual: true,
  },
  subclassLevel: 3,
  features: [
    // uses come back on a short rest from level 5 (Font of Inspiration): server/rules/classes/bard.ts rest
    feat('bardic-inspiration', 'Bardic Inspiration', 1, {
      cost: 'bonus', target: 'token', ally: true, rangeFt: 60, max: (_L, c) => Math.max(1, mod(c.sheet.abilities.cha)), rest: 'long',
      text: L => msg('hb.bardic-inspiration.text', { die: inspirationDie(L) }),
    }),
    feat('jack-of-all-trades', 'Jack of All Trades', 2, { text: () => msg('hb.jack-of-all-trades.text') }),
    feat('song-of-rest', 'Song of Rest', 2, { text: L => msg('hb.song-of-rest.text', { die: songDie(L) }) }),
    feat('expertise-bard', 'Expertise', 3, { choices: { count: 2, options: SKILL_KEYS, key: 'skill' }, text: () => msg('hb.expertise-bard.text') }),
    feat('font-of-inspiration', 'Font of Inspiration', 5, { text: () => msg('hb.font-of-inspiration.text') }),
    feat('countercharm', 'Countercharm', 6, { cost: 'action', target: 'self', text: () => msg('hb.countercharm.text') }),
    feat('expertise-bard-10', 'Expertise', 10, { choices: { count: 2, options: SKILL_KEYS, key: 'skill' }, text: () => msg('hb.expertise-bard-10.text') }),
    feat('magical-secrets', 'Magical Secrets', 10, { choices: { count: 2, options: secretsUpTo(5), key: 'sp' }, text: () => msg('hb.magical-secrets.text', { lvl: 5 }) }),
  ],
  subclasses: [
    {
      id: 'lore',
      name: 'College of Lore',
      features: [
        feat('lore-proficiencies', 'Bonus Proficiencies', 3, { choices: { count: 3, options: SKILL_KEYS, key: 'skill' }, text: () => msg('hb.lore-proficiencies.text') }),
        // uses Bardic Inspiration (no uses of its own); also comes by itself when an enemy's hit could miss
        feat('cutting-words', 'Cutting Words', 3, { cost: 'reaction', target: 'token', rangeFt: 60, text: L => msg('hb.cutting-words.text', { die: inspirationDie(L) }) }),
        // on top of the spells known (create.ts featureSpells), any class, up to 3rd level
        feat('additional-magical-secrets', 'Additional Magical Secrets', 6, { choices: { count: 2, options: secretsUpTo(3), key: 'sp' }, text: () => msg('hb.additional-magical-secrets.text', { lvl: 3 }) }),
      ],
    },
    {
      id: 'valor',
      name: 'College of Valor',
      profs: { armor: ['medium', 'shields'], weapons: ['martial'] }, // Bonus Proficiencies
      features: [
        feat('valor-proficiencies', 'Bonus Proficiencies', 3, { text: () => msg('hb.valor-proficiencies.text') }),
        feat('combat-inspiration', 'Combat Inspiration', 3, { text: () => msg('hb.combat-inspiration.text') }),
        feat('extra-attack-valor', 'Extra Attack', 6, { text: () => msg('hb.extra-attack-valor.text') }),
      ],
    },
  ],
  en: {
    'cls.bard': 'Bard',
    'sub.lore': 'College of Lore',
    'sub.valor': 'College of Valor',
    'hb.bardic-inspiration': 'Bardic Inspiration',
    'hb.bardic-inspiration.text': 'An ally within 60 ft gets a d{die}: added to an attack roll that misses, or to their next save or ability check',
    'hb.jack-of-all-trades': 'Jack of All Trades',
    'hb.jack-of-all-trades.text': 'Half your proficiency bonus on ability checks you are not proficient in, initiative too',
    'hb.song-of-rest': 'Song of Rest',
    'hb.song-of-rest.text': 'Allies who heal on a short rest regain an extra d{die} HP',
    'hb.expertise-bard': 'Expertise',
    'hb.expertise-bard.text': 'Double proficiency bonus on two skills you are proficient in',
    'hb.lore-proficiencies': 'Bonus Proficiencies',
    'hb.lore-proficiencies.text': 'Proficiency in three skills of your choice',
    'hb.cutting-words': 'Cutting Words',
    'hb.cutting-words.text': 'Reaction, spends a Bardic Inspiration: a creature within 60 ft takes a d{die} off its next attack roll or ability check',
    'hb.valor-proficiencies': 'Bonus Proficiencies',
    'hb.valor-proficiencies.text': 'Proficiency with medium armor, shields and martial weapons',
    'hb.combat-inspiration': 'Combat Inspiration',
    'hb.combat-inspiration.text': 'Your inspiration die can also go on weapon damage, or as a reaction onto AC against a hit',
    'extra.combat-inspiration': 'Combat Inspiration',
    'hb.font-of-inspiration': 'Font of Inspiration',
    'hb.font-of-inspiration.text': 'Your Bardic Inspiration uses come back on a short rest too',
    'hb.countercharm': 'Countercharm',
    'hb.countercharm.text': 'Until the end of your next turn, you and allies within 30 ft have advantage on saves against being charmed or frightened',
    'hb.expertise-bard-10': 'Expertise',
    'hb.expertise-bard-10.text': 'Double proficiency bonus on two more skills you are proficient in',
    'hb.magical-secrets': 'Magical Secrets',
    'hb.magical-secrets.text': 'Two spells (or cantrips) from any class, up to level {lvl}: bard spells for you',
    'hb.additional-magical-secrets': 'Additional Magical Secrets',
    'hb.additional-magical-secrets.text': 'Two spells from any class, up to level {lvl}, on top of your spells known',
    'hb.extra-attack-valor': 'Extra Attack',
    'hb.extra-attack-valor.text': 'Attack twice when you take the Attack action',
    'cond.countercharm': 'countercharm',
    'sh.cond.countercharm': 'Countercharm: allies within 30 ft have advantage on saves against charmed and frightened.',
    'log.countercharm': 'starts a Countercharm performance (allies within 30 ft)',
    'why.countercharm': 'Countercharm',
    'log.inspires': 'inspires {target} ({_text})',
    'log.inspireUsed': 'adds Bardic Inspiration: +{n}',
    'log.inspireAc': 'raises AC with Combat Inspiration: +{n} (AC {ac})',
    'log.cuttingWords': 'Cutting Words on {target}: -{n}',
    'log.cuttingReady': 'readies Cutting Words against {target} (d{die})',
    'err.inspireSelf': 'Inspire someone else',
    'err.alreadyInspired': '{name} already has a Bardic Inspiration die',
    'err.noInspiration': 'No Bardic Inspiration left',
    'err.cutSelf': 'Cutting Words targets another creature',
  },
  de: {
    'cls.bard': 'Barde',
    'sub.lore': 'Schule des Wissens',
    'sub.valor': 'Schule der Tapferkeit',
    'hb.bardic-inspiration': 'Bardische Inspiration',
    'hb.bardic-inspiration.text': 'Ein Verbündeter in 18 m bekommt einen W{die}: auf einen verfehlten Angriffswurf oder seinen nächsten Rettungs- oder Attributswurf',
    'hb.jack-of-all-trades': 'Alleskönner',
    'hb.jack-of-all-trades.text': 'Halber Übungsbonus auf Attributswürfe ohne Übung, auch auf die Initiative',
    'hb.song-of-rest': 'Lied der Erholung',
    'hb.song-of-rest.text': 'Verbündete, die bei einer kurzen Rast heilen, erhalten zusätzlich W{die} TP',
    'hb.expertise-bard': 'Expertise',
    'hb.expertise-bard.text': 'Doppelter Übungsbonus auf zwei Fertigkeiten, in denen du geübt bist',
    'hb.lore-proficiencies': 'Zusätzliche Übung',
    'hb.lore-proficiencies.text': 'Übung in drei Fertigkeiten deiner Wahl',
    'hb.cutting-words': 'Schneidende Worte',
    'hb.cutting-words.text': 'Reaktion, kostet eine Bardische Inspiration: Eine Kreatur in 18 m verliert W{die} auf ihren nächsten Angriffs- oder Attributswurf',
    'hb.valor-proficiencies': 'Zusätzliche Übung',
    'hb.valor-proficiencies.text': 'Übung mit mittelschwerer Rüstung, Schilden und Kriegswaffen',
    'hb.combat-inspiration': 'Kampfinspiration',
    'hb.combat-inspiration.text': 'Dein Inspirationswürfel kann auch auf Waffenschaden oder als Reaktion auf die RK gegen einen Treffer',
    'extra.combat-inspiration': 'Kampfinspiration',
    'hb.font-of-inspiration': 'Quell der Inspiration',
    'hb.font-of-inspiration.text': 'Deine Bardischen Inspirationen kommen auch bei einer kurzen Rast zurück',
    'hb.countercharm': 'Gegenbezauberung',
    'hb.countercharm.text': 'Bis zum Ende deines nächsten Zuges haben du und Verbündete in 9 m Vorteil auf Rettungswürfe gegen bezaubert und verängstigt',
    'hb.expertise-bard-10': 'Expertise',
    'hb.expertise-bard-10.text': 'Doppelter Übungsbonus auf zwei weitere Fertigkeiten, in denen du geübt bist',
    'hb.magical-secrets': 'Magische Geheimnisse',
    'hb.magical-secrets.text': 'Zwei Zauber (oder Zaubertricks) beliebiger Klassen bis Grad {lvl}: für dich Bardenzauber',
    'hb.additional-magical-secrets': 'Zusätzliche magische Geheimnisse',
    'hb.additional-magical-secrets.text': 'Zwei Zauber beliebiger Klassen bis Grad {lvl}, zusätzlich zu deinen bekannten Zaubern',
    'hb.extra-attack-valor': 'Zusätzlicher Angriff',
    'hb.extra-attack-valor.text': 'Zwei Angriffe, wenn du die Angriffsaktion nutzt',
    'cond.countercharm': 'Gegenbezauberung',
    'sh.cond.countercharm': 'Gegenbezauberung: Verbündete in 9 m haben Vorteil auf Rettungswürfe gegen bezaubert und verängstigt.',
    'log.countercharm': 'beginnt eine Gegenbezauberung (Verbündete in 9 m)',
    'why.countercharm': 'Gegenbezauberung',
    'log.inspires': 'inspiriert {target} ({_text})',
    'log.inspireUsed': 'nutzt Bardische Inspiration: +{n}',
    'log.inspireAc': 'erhöht die RK mit Kampfinspiration: +{n} (RK {ac})',
    'log.cuttingWords': 'Schneidende Worte gegen {target}: -{n}',
    'log.cuttingReady': 'hält Schneidende Worte gegen {target} bereit (W{die})',
    'err.inspireSelf': 'Inspiriere jemand anderen',
    'err.alreadyInspired': '{name} hat schon einen Bardischen Inspirationswürfel',
    'err.noInspiration': 'Keine Bardische Inspiration mehr übrig',
    'err.cutSelf': 'Schneidende Worte zielen auf eine andere Kreatur',
  },
};
