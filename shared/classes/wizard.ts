// Wizard (PHB p. 112). Behaviour: server/rules/classes/wizard.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
// the spell data imports nothing back (no i18n, no classes), so this is no import cycle
import { ALL_SPELLS, classSpells } from '../spells/index.ts';
import type { Character, Sheet } from '../types.ts';
import { at, feat, mod, preparedFull, slotsFor } from './common.ts';
import type { ClassDef, ClassFeature, SubclassDef } from './types.ts';

/** Spells in the book: six at level 1, two more each level. */
export const bookSize = (L: number) => 6 + 2 * (Math.max(1, L) - 1);
/** Arcane Recovery: slot levels worth recovering, at most half the wizard level (rounded up). */
export const recoveryBudget = (L: number) => Math.ceil(L / 2);
/** Arcane Ward hit points: twice the wizard level + INT modifier. */
export const wardMax = (L: number, c: Character) => Math.max(1, 2 * L + mod(c.sheet.abilities.int));
/** Portent dice still unused (rolled after each long rest, kept in resources `portent.0`, `portent.1`, ...). */
export const portentDice = (c: Character): { key: string; value: number }[] =>
  Object.entries(c.resources || {}).filter(([k]) => k.startsWith('portent.')).map(([key, value]) => ({ key, value }));

const key = (name: string) => name.trim().toLowerCase();

/** The wizard's spells for the sheet and the prepare screen: cantrips, the spellbook (every leveled spell on
 *  the sheet), what is prepared (Sheet.prepared; unset = the whole book), and the limits. Ritual spells in
 *  the book can be cast as rituals without being prepared. */
export function spellbookOf(sh: Sheet) {
  const L = sh.level || 1;
  const known = [...new Set(sh.spells.map(key))].filter(k => ALL_SPELLS[k]);
  const book = known.filter(k => ALL_SPELLS[k].lvl > 0);
  const prepared = sh.prepared ? sh.prepared.map(key).filter(k => book.includes(k)) : book;
  return {
    cantrips: known.filter(k => !ALL_SPELLS[k].lvl),
    cantripsMax: wizard.spellcasting!.cantrips(L),
    book,
    bookMax: bookSize(L),
    prepared,
    preparedMax: preparedFull(L, mod(sh.abilities.int)),
    rituals: book.filter(k => ALL_SPELLS[k].ritual),
    maxLevel: slotsFor('full', L).length, // highest spell level it can learn
  };
}

const d = (id: string) => () => msg(`hb.${id}.text`);
const spellsUpTo = (lvl: number) => classSpells('wizard', lvl).filter(k => ALL_SPELLS[k].lvl > 0);

// Level 1 fills the book with six 1st-level spells; each level adds two of a level the wizard has slots for.
const bookPick = (L: number): ClassFeature =>
  feat(L === 1 ? 'spellbook' : `spellbook-${L}`, 'Spellbook', L, { text: () => msg('hb.spellbook.text', { n: bookSize(L) }), choices: { count: L === 1 ? 6 : 2, options: spellsUpTo(slotsFor('full', L).length), key: 'sp' } });

// The eight schools: "<School> Savant" (copying that school's spells costs half) and one more feature at level 2.
const school = (id: string, name: string, second: ClassFeature): SubclassDef => ({
  id,
  name: `School of ${name}`,
  features: [feat(`${id}-savant`, `${name} Savant`, 2, { text: d(`${id}-savant`) }), second],
});

export const wizard: ClassDef = {
  id: 'wizard',
  name: 'Wizard',
  hitDie: 6,
  primary: ['int'],
  saves: ['int', 'wis'],
  armor: [],
  weapons: ['dagger', 'dart', 'sling', 'quarterstaff', 'light-crossbow'],
  tools: [],
  skills: { count: 2, from: ['arcana', 'history', 'insight', 'investigation', 'medicine', 'religion'] },
  equipment: [['Quarterstaff', 'Dagger'], ['Component pouch', 'Arcane focus'], ["Scholar's pack", "Explorer's pack"], ['Spellbook']],
  // known = spells in the spellbook (6 at level 1, +2 per level); prepared from those
  spellcasting: { ability: 'int', kind: 'full', list: 'wizard', cantrips: at({ 1: 3, 4: 4, 10: 5 }), known: bookSize, prepared: preparedFull, ritual: true },
  subclassLevel: 2,
  features: [
    feat('wizard-cantrips', 'Cantrips', 1, { text: d('wizard-cantrips'), choices: { count: 3, options: classSpells('wizard', 0), key: 'sp' } }),
    bookPick(1),
    feat('wizard-rituals', 'Ritual Casting', 1, { text: d('wizard-rituals') }),
    feat('arcane-recovery', 'Arcane Recovery', 1, { cost: 'free', max: () => 1, rest: 'long', text: L => msg('hb.arcane-recovery.text', { n: recoveryBudget(L) }) }),
    bookPick(2),
    bookPick(3),
  ],
  subclasses: [
    school('abjuration', 'Abjuration', feat('arcane-ward', 'Arcane Ward', 2, {
      cost: 'free', passive: true, rest: 'long', text: L => msg('hb.arcane-ward.text', { n: 2 * L }),
      max: (L, c) => (c.resources?._ward ? wardMax(L, c) : 0), // uses = the ward's hit points, once it is up
    })),
    school('conjuration', 'Conjuration', feat('minor-conjuration', 'Minor Conjuration', 2, { cost: 'action', text: d('minor-conjuration') })),
    school('divination', 'Divination', feat('portent', 'Portent', 2, {
      cost: 'free', target: 'token', rangeFt: 1000, rest: 'long', text: d('portent'),
      max: (_L, c) => portentDice(c).length + (c.resources?.portent || 0), // the dice rolled at the last long rest
    })),
    school('enchantment', 'Enchantment', feat('hypnotic-gaze', 'Hypnotic Gaze', 2, { cost: 'action', target: 'token', text: d('hypnotic-gaze') })),
    school('evocation', 'Evocation', feat('sculpt-spells', 'Sculpt Spells', 2, { text: d('sculpt-spells') })),
    school('illusion', 'Illusion', feat('improved-minor-illusion', 'Improved Minor Illusion', 2, { cost: 'action', text: d('improved-minor-illusion') })),
    school('necromancy', 'Necromancy', feat('grim-harvest', 'Grim Harvest', 2, { text: d('grim-harvest') })),
    school('transmutation', 'Transmutation', feat('minor-alchemy', 'Minor Alchemy', 2, { cost: 'action', text: d('minor-alchemy') })),
  ],
  en: {
    'cls.wizard': 'Wizard',
    'sub.abjuration': 'School of Abjuration',
    'sub.conjuration': 'School of Conjuration',
    'sub.divination': 'School of Divination',
    'sub.enchantment': 'School of Enchantment',
    'sub.evocation': 'School of Evocation',
    'sub.illusion': 'School of Illusion',
    'sub.necromancy': 'School of Necromancy',
    'sub.transmutation': 'School of Transmutation',
    'hb.wizard-cantrips': 'Cantrips',
    'hb.wizard-cantrips.text': 'Three wizard cantrips you know by heart: cast them at will, no slot needed.',
    'hb.spellbook': 'Spellbook',
    'hb.spellbook.text': 'Your book holds {n} wizard spells. After a long rest you prepare INT modifier + wizard level of them to cast with your slots.',
    'hb.spellbook-2': 'Spellbook',
    'hb.spellbook-3': 'Spellbook',
    'hb.wizard-rituals': 'Ritual Casting',
    'hb.wizard-rituals.text': 'Any ritual spell in your book can be cast as a ritual outside a fight, prepared or not, without a slot (it takes 10 minutes longer).',
    'hb.arcane-recovery': 'Arcane Recovery',
    'hb.arcane-recovery.text': 'Once a day, right after a short rest: get back spent spell slots worth up to {n} levels in total (no 6th level or higher).',
    'hb.abjuration-savant': 'Abjuration Savant',
    'hb.abjuration-savant.text': 'Copying an abjuration spell into your book takes half the gold and time.',
    'hb.arcane-ward': 'Arcane Ward',
    'hb.arcane-ward.text': 'Your first abjuration spell (1st level or higher) of the day raises a ward of {n} + INT modifier hit points that takes damage for you. Each later abjuration spell restores twice its level. Gone after a long rest.',
    'hb.conjuration-savant': 'Conjuration Savant',
    'hb.conjuration-savant.text': 'Copying a conjuration spell into your book takes half the gold and time.',
    'hb.minor-conjuration': 'Minor Conjuration',
    'hb.minor-conjuration.text': 'Conjure a plain object you have seen (up to 3 feet, 10 pounds) in your hand or nearby. It glows faintly and vanishes after an hour, when hit, or when you conjure another.',
    'hb.divination-savant': 'Divination Savant',
    'hb.divination-savant.text': 'Copying a divination spell into your book takes half the gold and time.',
    'hb.portent': 'Portent',
    'hb.portent.text': 'After a long rest you roll two d20s and keep the numbers. Pick a creature you can see: its next attack roll, save or check uses one of your numbers instead of its die.',
    'hb.enchantment-savant': 'Enchantment Savant',
    'hb.enchantment-savant.text': 'Copying an enchantment spell into your book takes half the gold and time.',
    'hb.hypnotic-gaze': 'Hypnotic Gaze',
    'hb.hypnotic-gaze.text': 'Lock eyes with a creature next to you: on a failed WIS save it is charmed and dazed (incapacitated) until the end of your next turn. Your action keeps it going; damage or distance breaks it. Once it ends or is resisted, that creature is immune until your long rest.',
    'hb.evocation-savant': 'Evocation Savant',
    'hb.evocation-savant.text': 'Copying an evocation spell into your book takes half the gold and time.',
    'hb.sculpt-spells': 'Sculpt Spells',
    'hb.sculpt-spells.text': "Your evocation spells bend around up to 1 + the spell's level of your allies: they pass the save and take no damage at all.",
    'hb.illusion-savant': 'Illusion Savant',
    'hb.illusion-savant.text': 'Copying an illusion spell into your book takes half the gold and time.',
    'hb.improved-minor-illusion': 'Improved Minor Illusion',
    'hb.improved-minor-illusion.text': 'You know Minor Illusion (extra to your cantrips), and one casting makes both a sound and an image.',
    'hb.necromancy-savant': 'Necromancy Savant',
    'hb.necromancy-savant.text': 'Copying a necromancy spell into your book takes half the gold and time.',
    'hb.grim-harvest': 'Grim Harvest',
    'hb.grim-harvest.text': 'Once a turn, when your spell of 1st level or higher kills a creature (not undead or a construct), you heal twice the slot level, three times with a necromancy spell.',
    'hb.transmutation-savant': 'Transmutation Savant',
    'hb.transmutation-savant.text': 'Copying a transmutation spell into your book takes half the gold and time.',
    'hb.minor-alchemy': 'Minor Alchemy',
    'hb.minor-alchemy.text': 'Out of a fight: turn an object of wood, stone, iron, copper or silver into another of those materials (10 minutes per cubic foot). It turns back after an hour.',
    // used by the bar for every prepared caster (shared/hotbar.ts)
    'err.notPrepared': 'Not prepared',
    'log.wiz.recovered': 'recovers spell slots with Arcane Recovery ({slots})',
    'log.wiz.recoveryReady': '{name} can use Arcane Recovery now.',
    'log.wiz.wardUp': 'raises an Arcane Ward ({n} HP)',
    'log.wiz.wardCharged': 'Arcane Ward regains {n} (now {cur}/{max})',
    'log.wiz.wardTakes': 'The Arcane Ward of {name} takes {n} damage ({cur}/{max} left)',
    'log.wiz.conjures': 'conjures {item}: it glows faintly and will vanish within the hour.',
    'log.wiz.vanishes': '{item} of {name} vanishes.',
    'log.wiz.portentRolled': 'foresees {dice} (Portent)',
    'log.wiz.portentSet': 'Portent: the next roll of {target} will be a {n}.',
    'log.wiz.portentUsed': 'Portent: {target} rolls a {n}.',
    'log.wiz.gazeFail': 'holds {target} with a Hypnotic Gaze (WIS {sv} vs DC {dc}): charmed and dazed.',
    'log.wiz.gazeSave': '{target} resists the Hypnotic Gaze (WIS {sv} vs DC {dc}).',
    'log.wiz.gazeKeep': 'keeps {target} under the Hypnotic Gaze.',
    'log.wiz.gazeEnds': 'The Hypnotic Gaze on {target} ends.',
    'log.wiz.sculpt': 'sculpts the spell around {names}.',
    'log.wiz.illusion': 'casts Minor Illusion with both a sound and an image.',
    'log.wiz.alchemy': 'works Minor Alchemy: {item}.',
    'err.wiz.noShortRest': 'Arcane Recovery works only right after a short rest',
    'err.wiz.nothingSpent': 'No spent spell slots to recover',
    'err.wiz.badSlots': 'Pick spent slots of 5th level or lower worth up to {n} levels',
    'err.wiz.noPortent': 'No Portent die left (they are rolled after a long rest)',
    'err.wiz.gazeImmune': "{name} can't be gazed at again until your long rest",
    'err.wiz.notInFight': 'Not during a fight',
  },
  de: {
    'cls.wizard': 'Magier',
    'sub.abjuration': 'Schule der Bannmagie',
    'sub.conjuration': 'Schule der Beschwörung',
    'sub.divination': 'Schule der Erkenntnismagie',
    'sub.enchantment': 'Schule der Verzauberung',
    'sub.evocation': 'Schule der Hervorrufung',
    'sub.illusion': 'Schule der Illusion',
    'sub.necromancy': 'Schule der Nekromantie',
    'sub.transmutation': 'Schule der Verwandlung',
    'hb.wizard-cantrips': 'Zaubertricks',
    'hb.wizard-cantrips.text': 'Drei Magier-Zaubertricks, die du auswendig kannst: beliebig oft wirkbar, ohne Zauberplatz.',
    'hb.spellbook': 'Zauberbuch',
    'hb.spellbook.text': 'Dein Buch enthält {n} Magierzauber. Nach einer langen Rast bereitest du INT-Modifikator + Magierstufe davon vor, um sie mit deinen Plätzen zu wirken.',
    'hb.spellbook-2': 'Zauberbuch',
    'hb.spellbook-3': 'Zauberbuch',
    'hb.wizard-rituals': 'Ritualzauber',
    'hb.wizard-rituals.text': 'Jeden Ritualzauber aus deinem Buch kannst du außerhalb eines Kampfes als Ritual wirken, vorbereitet oder nicht, ohne Zauberplatz (dauert 10 Minuten länger).',
    'hb.arcane-recovery': 'Arkane Erholung',
    'hb.arcane-recovery.text': 'Einmal am Tag, direkt nach einer kurzen Rast: verbrauchte Zauberplätze im Wert von bis zu {n} Graden zurückholen (keine ab dem 6. Grad).',
    'hb.abjuration-savant': 'Bannmagie-Gelehrter',
    'hb.abjuration-savant.text': 'Einen Bannzauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.arcane-ward': 'Arkane Abwehr',
    'hb.arcane-ward.text': 'Dein erster Bannzauber (ab Grad 1) am Tag errichtet eine Abwehr mit {n} + INT-Modifikator Trefferpunkten, die Schaden für dich einsteckt. Jeder weitere Bannzauber stellt das Doppelte seines Grades wieder her. Nach einer langen Rast vergangen.',
    'hb.conjuration-savant': 'Beschwörungs-Gelehrter',
    'hb.conjuration-savant.text': 'Einen Beschwörungszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.minor-conjuration': 'Kleine Beschwörung',
    'hb.minor-conjuration.text': 'Beschwöre einen schlichten Gegenstand, den du schon gesehen hast (bis 1 m, 5 kg), in deine Hand oder neben dich. Er schimmert schwach und verschwindet nach einer Stunde, bei einem Treffer oder wenn du einen neuen beschwörst.',
    'hb.divination-savant': 'Erkenntnis-Gelehrter',
    'hb.divination-savant.text': 'Einen Erkenntniszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.portent': 'Vorzeichen',
    'hb.portent.text': 'Nach einer langen Rast würfelst du zwei W20 und merkst dir die Zahlen. Wähle eine Kreatur, die du siehst: ihr nächster Angriff, Rettungswurf oder ihre nächste Probe nimmt eine deiner Zahlen statt ihres Würfels.',
    'hb.enchantment-savant': 'Verzauberungs-Gelehrter',
    'hb.enchantment-savant.text': 'Einen Verzauberungszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.hypnotic-gaze': 'Hypnotischer Blick',
    'hb.hypnotic-gaze.text': 'Fixiere eine Kreatur neben dir: misslingt ihr ein WEI-Rettungswurf, ist sie bis zum Ende deines nächsten Zuges bezaubert und benommen (kampfunfähig). Deine Aktion hält es aufrecht; Schaden oder Abstand bricht es. Endet es oder widersteht sie, ist sie bis zu deiner langen Rast immun.',
    'hb.evocation-savant': 'Hervorrufungs-Gelehrter',
    'hb.evocation-savant.text': 'Einen Hervorrufungszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.sculpt-spells': 'Zauber formen',
    'hb.sculpt-spells.text': 'Deine Hervorrufungszauber verschonen bis zu 1 + Zaubergrad Verbündete: sie bestehen den Rettungswurf und nehmen gar keinen Schaden.',
    'hb.illusion-savant': 'Illusions-Gelehrter',
    'hb.illusion-savant.text': 'Einen Illusionszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.improved-minor-illusion': 'Verbesserte kleine Illusion',
    'hb.improved-minor-illusion.text': 'Du kennst Kleine Illusion (zusätzlich zu deinen Zaubertricks), und ein Wirken erzeugt Geräusch und Bild zugleich.',
    'hb.necromancy-savant': 'Nekromantie-Gelehrter',
    'hb.necromancy-savant.text': 'Einen Nekromantiezauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.grim-harvest': 'Grimmige Ernte',
    'hb.grim-harvest.text': 'Einmal pro Zug, wenn dein Zauber ab Grad 1 eine Kreatur tötet (kein Untoter, kein Konstrukt), heilst du das Doppelte des Platzgrades, mit einem Nekromantiezauber das Dreifache.',
    'hb.transmutation-savant': 'Verwandlungs-Gelehrter',
    'hb.transmutation-savant.text': 'Einen Verwandlungszauber ins Buch zu übertragen kostet nur halb so viel Gold und Zeit.',
    'hb.minor-alchemy': 'Kleine Alchemie',
    'hb.minor-alchemy.text': 'Außerhalb eines Kampfes: verwandle einen Gegenstand aus Holz, Stein, Eisen, Kupfer oder Silber in eines der anderen Materialien (10 Minuten pro Kubikfuß). Nach einer Stunde wird er wieder, was er war.',
    'err.notPrepared': 'Nicht vorbereitet',
    'log.wiz.recovered': 'holt mit Arkaner Erholung Zauberplätze zurück ({slots})',
    'log.wiz.recoveryReady': '{name} kann jetzt Arkane Erholung nutzen.',
    'log.wiz.wardUp': 'errichtet eine Arkane Abwehr ({n} TP)',
    'log.wiz.wardCharged': 'Arkane Abwehr erhält {n} zurück (jetzt {cur}/{max})',
    'log.wiz.wardTakes': 'Die Arkane Abwehr von {name} nimmt {n} Schaden ({cur}/{max} übrig)',
    'log.wiz.conjures': 'beschwört {item}: es schimmert schwach und verschwindet innerhalb einer Stunde.',
    'log.wiz.vanishes': '{item} von {name} verschwindet.',
    'log.wiz.portentRolled': 'sieht {dice} voraus (Vorzeichen)',
    'log.wiz.portentSet': 'Vorzeichen: der nächste Wurf von {target} wird eine {n}.',
    'log.wiz.portentUsed': 'Vorzeichen: {target} würfelt eine {n}.',
    'log.wiz.gazeFail': 'bannt {target} mit dem Hypnotischen Blick (WEI {sv} gegen SG {dc}): bezaubert und benommen.',
    'log.wiz.gazeSave': '{target} widersteht dem Hypnotischen Blick (WEI {sv} gegen SG {dc}).',
    'log.wiz.gazeKeep': 'hält {target} weiter im Hypnotischen Blick.',
    'log.wiz.gazeEnds': 'Der Hypnotische Blick auf {target} endet.',
    'log.wiz.sculpt': 'formt den Zauber um {names} herum.',
    'log.wiz.illusion': 'wirkt Kleine Illusion mit Geräusch und Bild zugleich.',
    'log.wiz.alchemy': 'wirkt Kleine Alchemie: {item}.',
    'err.wiz.noShortRest': 'Arkane Erholung geht nur direkt nach einer kurzen Rast',
    'err.wiz.nothingSpent': 'Keine verbrauchten Zauberplätze',
    'err.wiz.badSlots': 'Wähle verbrauchte Plätze bis Grad 5 im Wert von höchstens {n} Graden',
    'err.wiz.noPortent': 'Kein Vorzeichen-Würfel übrig (sie werden nach einer langen Rast gewürfelt)',
    'err.wiz.gazeImmune': '{name} kann erst nach deiner langen Rast wieder gebannt werden',
    'err.wiz.notInFight': 'Nicht während eines Kampfes',
  },
};
