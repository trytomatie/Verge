// Search words for the DM tools drawer, on top of each tool's label and tooltip (in both languages, so a
// German DM typing "nebel" or an English one typing "fog" both find the fog tools).
const K: Record<string, string> = {
  reveal: 'fog uncover show brush lift nebel aufdecken zeigen',
  hide: 'fog cover brush darken nebel verdecken verbergen',
  size: 'brush size radius pinsel größe',
  revealAll: 'fog clear everything uncover all nebel alles aufdecken',
  fogAll: 'fog cover everything all black nebel alles verdecken',
  wall: 'walls block line of sight vision collision mauer wand sicht',
  erase: 'walls remove delete eraser mauer löschen radieren',
  wallLine: 'wall line straight polyline room draw mauer wand linie gerade zeichnen',
  wallRect: 'wall box rectangle room outline square mauer wand rechteck raum kasten',
  kitTile: 'tile kit collision fix correct mask tileset kachel satz kollision korrigieren',
  showCollision: 'collision walls overlay show hide red teal grid kollision wände anzeigen verstecken einblenden',
  low: 'furniture table half cover obstacle low wall möbel tisch deckung hindernis',
  prep: 'prepare scene curtain hide map setup vorbereiten szene vorhang',
  hidden: 'place hidden invisible secret spawn versteckt unsichtbar geheim',
  startFight: 'combat initiative battle encounter fight start kampf initiative beginnen',
  nextTurn: 'combat turn next round end turn zug runde weiter kampf',
  endFight: 'combat stop end battle kampf beenden',
  restore: 'action bonus reaction movement refresh economy aktion reaktion bewegung zurück',
  shortRest: 'rest heal hit dice short rast kurze rast heilen',
  longRest: 'rest sleep heal full spell slots long rast lange rast schlafen',
  light: 'torch lamp light source brush licht fackel lampe',
  lightLevel: 'darkness dim bright night day light level dunkel hell nacht tag lichtstufe',
  vision: 'vision preview darkvision sight player view sicht dunkelsicht vorschau',
  fogAuto: 'fog follows sight automatic auto vision explore nebel automatisch sicht',
  draw_pen: 'draw pen freehand paint sketch zeichnen stift malen',
  draw_line: 'draw line arrow linie zeichnen pfeil',
  draw_rect: 'draw rectangle box square rechteck zeichnen',
  draw_circle: 'draw circle round kreis zeichnen',
  draw_text: 'draw text label note write schrift beschriftung notiz',
  draw_template: 'spell template area cone sphere aoe zauber fläche kegel',
  draw_measure: 'measure ruler distance feet messen lineal entfernung',
  draw_erase: 'draw erase delete clear zeichnung löschen radieren',
  draw_layer: 'draw layer dm only everyone private ebene nur sl alle',
  surface: 'surface ground fire water ice grease oil acid steam brush boden feuer wasser eis fett öl säure dampf pinsel',
  surfaceKind: 'surface ground fire water ice grease oil acid steam kind boden feuer wasser eis fett öl säure dampf art',
  'music:stop': 'music stop silence mute musik stopp stille',
  'amb:stop': 'ambience stop silence mute atmosphäre stopp stille',
  'music:mixer': 'music volume mixer levels musik lautstärke mischpult',
};

/** The extra search words of a tool id: the table above, and sound/music/ambience/NPC families. */
export function toolKeywords(id: string): string {
  if (id.startsWith('sfx:')) return `sound sfx effect noise geräusch soundeffekt ${id.slice(4)} ${K[id] || ''}`;
  if (id.startsWith('music:')) return `music song track mood loop musik lied stimmung ${id.slice(6)} ${K[id] || ''}`;
  if (id.startsWith('amb:')) return `ambience ambient background loop atmosphäre hintergrund ${id.slice(4)} ${K[id] || ''}`;
  if (id.startsWith('npc:')) return `npc creature monster spawn enemy kreatur gegner nsc ${id.slice(4)}`;
  return K[id] || '';
}

/** Whether every word of the query appears in the tool's label, tooltip, id or keywords. */
export function toolMatches(q: string, id: string, label: string, tip: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${id} ${label} ${tip} ${toolKeywords(id)}`.toLowerCase();
  return words.every(w => hay.includes(w));
}
