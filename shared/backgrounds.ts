// PHB backgrounds and the tool lists for character creation. Texts: `bg.<id>` (name), `bgf.<id>` /
// `bgf.<id>.text` (the background feature, our own words), `prof.<tool>` (tool labels). Inventory items
// stay English (campaign content). May only import types (en.ts imports it for its texts).

export const ARTISAN = ['alchemists-supplies', 'brewers-supplies', 'calligraphers-supplies', 'carpenters-tools', 'cartographers-tools', 'cobblers-tools', 'cooks-utensils', 'glassblowers-tools', 'jewelers-tools', 'leatherworkers-tools', 'masons-tools', 'painters-supplies', 'potters-tools', 'smiths-tools', 'tinkers-tools', 'weavers-tools', 'woodcarvers-tools'];
export const INSTRUMENTS = ['bagpipes', 'drum', 'dulcimer', 'flute', 'lute', 'lyre', 'horn', 'pan-flute', 'shawm', 'viol'];
export const GAMING = ['dice-set', 'dragonchess-set', 'playing-cards', 'three-dragon-ante'];
/** Tool entries that stand for "pick one of these" (class and background tool lists). */
export const TOOL_GROUPS: Record<string, string[]> = { artisan: ARTISAN, instrument: INSTRUMENTS, gaming: GAMING, 'artisan-or-instrument': [...ARTISAN, ...INSTRUMENTS] };

export interface BackgroundDef {
  id: string;
  name: string;
  skills: string[];
  tools: string[]; // concrete tools or a TOOL_GROUPS key (one pick each)
  languages: number; // free picks
  equipment: string[];
  gold: number;
  feature: string; // English name of the background feature
}

export const BACKGROUNDS: BackgroundDef[] = [
  { id: 'acolyte', name: 'Acolyte', skills: ['insight', 'religion'], tools: [], languages: 2, equipment: ['Holy symbol', 'Prayer book', '5 sticks of incense', 'Vestments', 'Common clothes'], gold: 15, feature: 'Shelter of the Faithful' },
  { id: 'charlatan', name: 'Charlatan', skills: ['deception', 'sleight_of_hand'], tools: ['disguise-kit', 'forgery-kit'], languages: 0, equipment: ['Fine clothes', 'Disguise kit', 'Con tools'], gold: 15, feature: 'False Identity' },
  { id: 'criminal', name: 'Criminal', skills: ['deception', 'stealth'], tools: ['gaming', 'thieves-tools'], languages: 0, equipment: ['Crowbar', 'Dark common clothes with a hood'], gold: 15, feature: 'Criminal Contact' },
  { id: 'entertainer', name: 'Entertainer', skills: ['acrobatics', 'performance'], tools: ['disguise-kit', 'instrument'], languages: 0, equipment: ['Musical instrument', 'Favor of an admirer', 'Costume'], gold: 15, feature: 'By Popular Demand' },
  { id: 'folk-hero', name: 'Folk Hero', skills: ['animal_handling', 'survival'], tools: ['artisan', 'vehicles-land'], languages: 0, equipment: ["Artisan's tools", 'Shovel', 'Iron pot', 'Common clothes'], gold: 10, feature: 'Rustic Hospitality' },
  { id: 'guild-artisan', name: 'Guild Artisan', skills: ['insight', 'persuasion'], tools: ['artisan'], languages: 1, equipment: ["Artisan's tools", 'Letter of introduction from your guild', "Traveler's clothes"], gold: 15, feature: 'Guild Membership' },
  { id: 'hermit', name: 'Hermit', skills: ['medicine', 'religion'], tools: ['herbalism-kit'], languages: 1, equipment: ['Scroll case of notes', 'Winter blanket', 'Common clothes', 'Herbalism kit'], gold: 5, feature: 'Discovery' },
  { id: 'noble', name: 'Noble', skills: ['history', 'persuasion'], tools: ['gaming'], languages: 1, equipment: ['Fine clothes', 'Signet ring', 'Scroll of pedigree'], gold: 25, feature: 'Position of Privilege' },
  { id: 'outlander', name: 'Outlander', skills: ['athletics', 'survival'], tools: ['instrument'], languages: 1, equipment: ['Staff', 'Hunting trap', 'Trophy from an animal you killed', "Traveler's clothes"], gold: 10, feature: 'Wanderer' },
  { id: 'sage', name: 'Sage', skills: ['arcana', 'history'], tools: [], languages: 2, equipment: ['Bottle of ink', 'Quill', 'Small knife', 'Letter from a dead colleague', 'Common clothes'], gold: 10, feature: 'Researcher' },
  { id: 'sailor', name: 'Sailor', skills: ['athletics', 'perception'], tools: ['navigators-tools', 'vehicles-water'], languages: 0, equipment: ['Belaying pin (club)', '50 feet of silk rope', 'Lucky charm', 'Common clothes'], gold: 10, feature: "Ship's Passage" },
  { id: 'soldier', name: 'Soldier', skills: ['athletics', 'intimidation'], tools: ['gaming', 'vehicles-land'], languages: 0, equipment: ['Insignia of rank', 'Trophy from a fallen enemy', 'Set of bone dice', 'Common clothes'], gold: 10, feature: 'Military Rank' },
  { id: 'urchin', name: 'Urchin', skills: ['sleight_of_hand', 'stealth'], tools: ['disguise-kit', 'thieves-tools'], languages: 0, equipment: ['Small knife', 'Map of your home city', 'Pet mouse', 'Token of your parents', 'Common clothes'], gold: 10, feature: 'City Secrets' },
];
export const backgroundOf = (id?: string) => BACKGROUNDS.find(b => b.id === id);

const BG_DE: Record<string, string> = {
  acolyte: 'Tempeldiener', charlatan: 'Scharlatan', criminal: 'Krimineller', entertainer: 'Unterhaltungskünstler', 'folk-hero': 'Volksheld', 'guild-artisan': 'Gildenhandwerker',
  hermit: 'Einsiedler', noble: 'Adliger', outlander: 'Fremder', sage: 'Weiser', sailor: 'Seefahrer', soldier: 'Soldat', urchin: 'Straßenkind',
};
const FEAT_DE: Record<string, string> = {
  acolyte: 'Zuflucht der Gläubigen', charlatan: 'Falsche Identität', criminal: 'Kontakt zur Unterwelt', entertainer: 'Auf vielfachen Wunsch', 'folk-hero': 'Ländliche Gastfreundschaft',
  'guild-artisan': 'Gildenmitgliedschaft', hermit: 'Entdeckung', noble: 'Privilegierte Stellung', outlander: 'Wanderer', sage: 'Forscher', sailor: 'Schiffspassage', soldier: 'Militärischer Rang',
  urchin: 'Geheimnisse der Stadt',
};
const FEAT_EN_TEXT: Record<string, string> = {
  acolyte: 'Temples of your faith give you and your companions food, a bed and modest healing; the priests help you.',
  charlatan: 'You keep a second identity with papers, acquaintances and disguises, and can forge documents you have seen.',
  criminal: 'You know a trusted go-between who passes messages to and from the criminal underworld.',
  entertainer: 'You always find a stage: free lodging and food where you perform, and locals tend to like you.',
  'folk-hero': 'Common folk shelter and hide you, as long as you put no one in danger.',
  'guild-artisan': 'Your guild offers lodging, help with the law and contacts, for dues of 5 gp a month.',
  hermit: 'In your seclusion you found a secret truth; ask the DM what it is.',
  noble: 'You are welcome in high society; commoners try to please you and nobles receive you.',
  outlander: 'You remember maps and land, and can find food and water for up to five people each day.',
  sage: 'If you do not know a piece of lore, you usually know where and from whom to learn it.',
  sailor: 'You can get free passage on a ship for yourself and your friends, in exchange for some work.',
  soldier: 'Soldiers loyal to your old army still see your rank and may lend you gear or horses.',
  urchin: 'You know the hidden alleys of cities: twice as fast through the streets as anyone else.',
};
const FEAT_DE_TEXT: Record<string, string> = {
  acolyte: 'Tempel deines Glaubens geben dir und deinen Gefährten Essen, ein Bett und etwas Heilung; die Priester helfen dir.',
  charlatan: 'Du hast eine zweite Identität mit Papieren, Bekannten und Verkleidung und kannst gesehene Dokumente fälschen.',
  criminal: 'Du kennst einen verlässlichen Mittelsmann, der Botschaften in die und aus der Unterwelt trägt.',
  entertainer: 'Du findest immer eine Bühne: freie Unterkunft und Essen, wo du auftrittst, und die Leute mögen dich.',
  'folk-hero': 'Einfache Leute verstecken und beherbergen dich, solange du niemanden in Gefahr bringst.',
  'guild-artisan': 'Deine Gilde bietet Unterkunft, Hilfe vor dem Gesetz und Kontakte, für 5 GM Beitrag im Monat.',
  hermit: 'In der Abgeschiedenheit hast du eine geheime Wahrheit entdeckt; frag die SL, welche.',
  noble: 'Die feine Gesellschaft empfängt dich; einfache Leute wollen dir gefallen.',
  outlander: 'Du merkst dir Karten und Land und findest jeden Tag Essen und Wasser für bis zu fünf Leute.',
  sage: 'Weißt du etwas nicht, weißt du meist, wo und bei wem du es erfährst.',
  sailor: 'Du bekommst für dich und deine Freunde freie Überfahrt auf einem Schiff, gegen etwas Mitarbeit.',
  soldier: 'Soldaten deiner alten Armee erkennen deinen Rang an und leihen dir Ausrüstung oder Pferde.',
  urchin: 'Du kennst die versteckten Gassen der Städte: doppelt so schnell durch die Straßen wie andere.',
};

const TOOLS_EN: Record<string, string> = {
  'alchemists-supplies': "Alchemist's supplies", 'brewers-supplies': "Brewer's supplies", 'calligraphers-supplies': "Calligrapher's supplies", 'carpenters-tools': "Carpenter's tools",
  'cartographers-tools': "Cartographer's tools", 'cobblers-tools': "Cobbler's tools", 'cooks-utensils': "Cook's utensils", 'glassblowers-tools': "Glassblower's tools",
  'jewelers-tools': "Jeweler's tools", 'leatherworkers-tools': "Leatherworker's tools", 'masons-tools': "Mason's tools", 'painters-supplies': "Painter's supplies",
  'potters-tools': "Potter's tools", 'smiths-tools': "Smith's tools", 'tinkers-tools': "Tinker's tools", 'weavers-tools': "Weaver's tools", 'woodcarvers-tools': "Woodcarver's tools",
  bagpipes: 'Bagpipes', drum: 'Drum', dulcimer: 'Dulcimer', flute: 'Flute', lute: 'Lute', lyre: 'Lyre', horn: 'Horn', 'pan-flute': 'Pan flute', shawm: 'Shawm', viol: 'Viol',
  'dice-set': 'Dice set', 'dragonchess-set': 'Dragonchess set', 'playing-cards': 'Playing card set', 'three-dragon-ante': 'Three-Dragon Ante set',
  'disguise-kit': 'Disguise kit', 'forgery-kit': 'Forgery kit', 'navigators-tools': "Navigator's tools", 'poisoners-kit': "Poisoner's kit", 'vehicles-land': 'Vehicles (land)', 'vehicles-water': 'Vehicles (water)',
  artisan: "Artisan's tools (one)", gaming: 'A gaming set',
  battleaxe: 'Battleaxes', handaxe: 'Handaxes', 'light-hammer': 'Light hammers', warhammer: 'Warhammers', shortbow: 'Shortbows', longbow: 'Longbows',
};
const TOOLS_DE: Record<string, string> = {
  'alchemists-supplies': 'Alchemistenausrüstung', 'brewers-supplies': 'Brauerausrüstung', 'calligraphers-supplies': 'Kalligrafieausrüstung', 'carpenters-tools': 'Zimmermannswerkzeug',
  'cartographers-tools': 'Kartografenwerkzeug', 'cobblers-tools': 'Schusterwerkzeug', 'cooks-utensils': 'Kochutensilien', 'glassblowers-tools': 'Glasbläserwerkzeug',
  'jewelers-tools': 'Juwelierswerkzeug', 'leatherworkers-tools': 'Lederverarbeitungswerkzeug', 'masons-tools': 'Maurerwerkzeug', 'painters-supplies': 'Malerausrüstung',
  'potters-tools': 'Töpferwerkzeug', 'smiths-tools': 'Schmiedewerkzeug', 'tinkers-tools': 'Tüftlerwerkzeug', 'weavers-tools': 'Weberwerkzeug', 'woodcarvers-tools': 'Holzschnitzerwerkzeug',
  bagpipes: 'Dudelsack', drum: 'Trommel', dulcimer: 'Hackbrett', flute: 'Flöte', lute: 'Laute', lyre: 'Leier', horn: 'Horn', 'pan-flute': 'Panflöte', shawm: 'Schalmei', viol: 'Gambe',
  'dice-set': 'Würfelspiel', 'dragonchess-set': 'Drachenschach', 'playing-cards': 'Spielkarten', 'three-dragon-ante': 'Drei-Drachen-Ante',
  'disguise-kit': 'Verkleidungsausrüstung', 'forgery-kit': 'Fälscherausrüstung', 'navigators-tools': 'Navigationswerkzeug', 'poisoners-kit': 'Giftmischerausrüstung', 'vehicles-land': 'Landfahrzeuge', 'vehicles-water': 'Wasserfahrzeuge',
  artisan: 'Handwerkszeug (eines)', gaming: 'Ein Spiel',
  battleaxe: 'Streitäxte', handaxe: 'Handäxte', 'light-hammer': 'Leichte Hämmer', warhammer: 'Kriegshämmer', shortbow: 'Kurzbögen', longbow: 'Langbögen',
};

const prefix = (p: string, o: Record<string, string>, suffix = '') => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}${k}${suffix}`, v]));

export const backgroundTexts = {
  en: { ...Object.fromEntries(BACKGROUNDS.flatMap(b => [[`bg.${b.id}`, b.name], [`bgf.${b.id}`, b.feature]])), ...prefix('bgf.', FEAT_EN_TEXT, '.text'), ...prefix('prof.', TOOLS_EN) } as Record<string, string>,
  de: { ...prefix('bg.', BG_DE), ...prefix('bgf.', FEAT_DE), ...prefix('bgf.', FEAT_DE_TEXT, '.text'), ...prefix('prof.', TOOLS_DE) } as Record<string, string>,
};
