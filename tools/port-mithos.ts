// Ports a Mithos campaign export (made by the MithosPlayerBridge exporter) into a Verge seed:
// campaigns/guild-of-last-resort/campaign.json plus maps/ and portraits/. Re-runnable (overwrites).
//   node tools/port-mithos.ts <export>/out/Guild-of-Last-Resort
import fs from 'node:fs';
import path from 'node:path';
import type { Ability, Attack, Character, GameState, NpcTemplate, Scene, Sheet, Token } from '../shared/types.ts';
import { ABILITIES } from '../shared/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = process.argv[2];
if (!src) throw new Error('Usage: node tools/port-mithos.ts <export out/Guild-of-Last-Resort dir>');
const out = path.join(ROOT, 'campaigns', 'guild-of-last-resort');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));

/* ------------------------------------------------------------------ parsing helpers */

const ABILITY_NAMES: Record<Ability, string> = { str: 'strength', dex: 'dexterity', con: 'constitution', int: 'intelligence', wis: 'wisdom', cha: 'charisma' };
const SKILLS = ['acrobatics', 'animal_handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleight_of_hand', 'stealth', 'survival'];
const RANGES: [RegExp, string][] = [
  [/longbow/i, '150/600 ft'], [/shortbow/i, '80/320 ft'], [/hand crossbow/i, '30/120 ft'], [/heavy crossbow/i, '100/400 ft'],
  [/crossbow/i, '80/320 ft'], [/sling/i, '30/120 ft'], [/fire bolt/i, '120 ft'],
];
const FULL_CASTERS = /cleric|wizard|druid|sorcerer|bard/i;
const FULL_SLOTS = [[2], [3], [4, 2], [4, 3], [4, 3, 2]]; // by level 1..5

const mod = (score: number) => Math.floor((score - 10) / 2);
const slug = (s: string) => s.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const lines = (s = '') => s.split('\n').map(l => l.trim()).filter(Boolean);

/** "Traits:\n...\n\nStats:\n..." -> { traits: '...', stats: '...' } (lower-case keys). */
function sections(desc = '') {
  const out: Record<string, string> = {};
  for (const block of desc.split(/\n\s*\n/)) {
    const m = block.match(/^(\w+):\n([\s\S]*)$/);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

/** Attacks written like "Spear +4 (1d8+2 piercing), Sling +4 (1d4+2 bludgeoning, 30/120 ft)". Riders go to `extra`. */
function parseAttacks(text: string) {
  const attacks: Attack[] = [];
  const extra: string[] = [];
  for (const m of text.matchAll(/([A-Z][A-Za-z' -]*?) \+(\d+) \(([^)]*)\)/g)) {
    const [damage, ...rest] = m[3].split(/[,;] /);
    const a: Attack = { name: m[1].trim(), bonus: Number(m[2]), damage: damage.trim() };
    const range = rest.find(r => /\d+(\/\d+)? ft$/.test(r));
    if (range) a.range = range;
    else if (RANGES.find(([re]) => re.test(a.name))) a.range = RANGES.find(([re]) => re.test(a.name))![1];
    const riders = rest.filter(r => r !== range);
    if (riders.length) extra.push(`${a.name}: ${riders.join(', ')}`);
    attacks.push(a);
  }
  return { attacks, extra };
}

/** "Cantrips: A, B. 1st level (2 slots): C, D (+ note)." -> [A, B, C, D] */
function parseSpells(text = '') {
  const names: string[] = [];
  for (const m of text.matchAll(/(?:Cantrips|\d\w* level[^:]*):([^.]*)/g)) {
    for (const n of m[1].replace(/\([^)]*\)/g, '').split(',')) if (n.trim()) names.push(n.trim());
  }
  return [...new Set(names)];
}

/** Width and height of a JPEG (first SOF marker). */
function jpegSize(file: string) {
  const b = fs.readFileSync(file);
  for (let i = 2; i < b.length; ) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error(`No JPEG size in ${file}`);
}

function copy(rel: string, dir: 'maps' | 'portraits') {
  const name = path.basename(rel);
  fs.mkdirSync(path.join(out, dir), { recursive: true });
  fs.copyFileSync(path.join(src, '..', rel), path.join(out, dir, name));
  return `/c/${dir}/${name}`;
}

/* ------------------------------------------------------------------ party */

const spriteById = new Map<string, string>(read('sprites.json').map((s: { id: string; sprite: string }) => [s.id, s.sprite]));
const characters: Record<string, Character> = {};
const pcByMithosId = new Map<string, string>();

for (const p of read('party.json')) {
  const s = p.sheet;
  const traits = sections(s.description).traits || '';
  const abilities = Object.fromEntries(ABILITIES.map(a => [a, s[ABILITY_NAMES[a]]])) as Record<Ability, number>;
  const saves: Sheet['saves'] = {};
  const saveProf: Ability[] = [];
  for (const a of ABILITIES) {
    const v = s[`${ABILITY_NAMES[a]}_save`];
    if (v.v !== mod(abilities[a])) saves[a] = v.v;
    if (v.b[0]) saveProf.push(a);
  }
  const attacks: Attack[] = [];
  for (const [name, bonus, damage] of s.attack_table) {
    if (!/^[+-]\d+$/.test(bonus)) continue; // save-based spells (Sacred Flame) are spells, not attacks
    const range = RANGES.find(([re]) => re.test(name))?.[1];
    attacks.push({ name, bonus: Number(bonus), damage, ...(range ? { range } : {}) });
  }
  const level = Number(s.class_level.match(/\d+/)?.[0] || 1);
  const sheet: Sheet = {
    name: s.character_name,
    race: s.race,
    cls: s.class_level,
    level,
    background: s.background,
    role: s.role,
    portrait: copy(p.image, 'portraits'),
    sprite: spriteById.get(p.id),
    abilities,
    ac: s.armor_class,
    speed: s.speed,
    initBonus: s.initiative,
    // Mithos keeps two HP values. sheet.current_hp is the newer one: the bridge's heal actions after the
    // bakery short rest wrote it (Wen 9/9, Zib 7/7, Ostric 7/10); the combat-card field:hp (3, 2, 10) predates that rest.
    hp: { cur: s.current_hp, max: s.hp_max, temp: 0 },
    saves,
    saveProf,
    skills: Object.fromEntries(SKILLS.map(k => [k, s[k].v])),
    attacks,
    spells: parseSpells(s.attacks_spellcasting),
    slots: FULL_CASTERS.test(s.class_level) ? FULL_SLOTS[level - 1] : undefined,
    // feature lines that are just flavour (4+ words, quoted in the traits text) stay in notes only
    features: lines(s.features_traits).filter(f => !(f.split(' ').length >= 4 && traits.toLowerCase().includes(f.toLowerCase()))),
    inventory: lines(sections(s.description).inventory || s.equipment),
    gold: s.gold || 0,
    notes: traits,
  };
  const id = slug(s.character_name.replace(/^Brother /, '').split(' ')[0]);
  characters[id] = { id, kind: 'pc', side: 'party', sheet, conditions: [] };
  pcByMithosId.set(p.id, id);
}

/* ------------------------------------------------------------------ NPC library */

const NPC_SPRITES: Record<string, string> = {
  'Sergeant Brunk': 'guard', 'Town Guard': 'guard', 'Farmer Hobb': 'villager', Pip: 'villager',
  'Apprentice Pip': 'villager', 'Sir Gilbert': 'spoon-knight', 'Old Mags': 'innkeeper',
};

function npcSheet(name: string, role: string, desc: string, portrait: string): { sheet: Sheet; traits: string } {
  const sec = sections(desc);
  const stats = sec.stats || '';
  const num = (re: RegExp, d = 10) => Number(stats.match(re)?.[1] ?? d);
  const abilities = Object.fromEntries(ABILITIES.map(a => [a, num(new RegExp(`${a.toUpperCase()} (\\d+)`))])) as Record<Ability, number>;
  const { attacks, extra } = parseAttacks(stats);
  const other = lines(stats).filter(l => !/^AC \d|^STR \d/.test(l) && !parseAttacks(l).attacks.length);
  return {
    traits: sec.traits || '',
    sheet: {
      name,
      level: 1,
      role: sec.affix ? `${name} ${sec.affix}: ${role}` : role,
      portrait,
      abilities,
      ac: num(/AC (\d+)/),
      speed: num(/Speed (\d+)/, 30),
      initBonus: mod(abilities.dex),
      hp: { cur: num(/HP (\d+)/, 1), max: num(/HP (\d+)/, 1), temp: 0 },
      saves: {},
      saveProf: [],
      skills: {},
      attacks,
      spells: [],
      features: [...extra, ...other],
      inventory: lines(sec.inventory),
      gold: 0,
    },
  };
}

// sprite overrides set on placed tokens ("tok:<token id>") -> the template they were placed from
const scenesRaw = read('scenes.json').scenes as any[];
const placedSheets = read('combatant-sheets.json').sheets as Record<string, any>;
const library: Record<string, NpcTemplate> = {};
const libByName = new Map<string, string>();
const tokenSprite = new Map<string, string>();
for (const sc of scenesRaw) for (const list of Object.values(sc.tokens || {}) as any[][]) for (const t of list) {
  const over = spriteById.get(`tok:${t.id}`);
  const placed = placedSheets[t.libraryTokenId?.replace(/^npc:/, '')];
  if (over && placed) tokenSprite.set(placed.character_name, over);
}

for (const n of read('npc-library.json')) {
  const { sheet, traits } = npcSheet(n.name, n.role, n.description, copy(n.image, 'portraits'));
  sheet.sprite = tokenSprite.get(n.name) || NPC_SPRITES[n.name];
  const tl = lines(traits);
  const id = slug(n.name);
  library[id] = {
    id,
    sheet,
    side: n.is_enemy ? 'enemy' : 'neutral',
    description: tl.filter(l => !/^Secret:/.test(l)).join('\n'),
    secrets: tl.filter(l => /secret/i.test(l)).join('\n') || undefined,
    voice: tl.filter(l => /\b(speaks|calls everyone|explains|talks)\b/i.test(l)).join('\n') || undefined,
  };
  libByName.set(n.name, id);
}

/* ------------------------------------------------------------------ scenes and tokens */

const scenes: Record<string, Scene> = {};
let activeScene = '';
const copies = new Map<string, number>(); // library id -> copies placed so far

for (const sc of scenesRaw) {
  if (!sc.image) continue; // the empty default "Scene 1"
  const id = slug(sc.name.replace(/^\d+\s*-\s*/, ''));
  const file = path.join(src, '..', sc.image);
  const { w, h } = jpegSize(file);
  const st = sc.settings;
  const grid = { size: st.gridSize, offsetX: st.gridOffsetX || 0, offsetY: st.gridOffsetY || 0, feet: st.feetPerCell || 5, cols: 0, rows: 0 };
  grid.cols = Math.floor((w - grid.offsetX) / grid.size);
  grid.rows = Math.floor((h - grid.offsetY) / grid.size);
  const tokens: Record<string, Token> = {};
  for (const list of Object.values(sc.tokens || {}) as any[][]) for (const t of list) {
    const [kind, ref] = String(t.libraryTokenId).split(':');
    let charId: string | undefined;
    if (kind === 'party') {
      charId = pcByMithosId.get(ref);
      if (Object.values(tokens).some(x => x.charId === charId)) continue; // one token per PC per scene
    } else {
      const placed = placedSheets[ref];
      const libId = placed && libByName.get(placed.character_name);
      if (!libId) throw new Error(`Unknown placed NPC ${t.libraryTokenId}`);
      const tpl = library[libId];
      const n = (copies.get(libId) || 0) + 1;
      copies.set(libId, n);
      const id = n > 1 ? `${libId}-${n}` : libId;
      const sheet: Sheet = structuredClone(tpl.sheet);
      if (n > 1) sheet.name = `${tpl.sheet.name} ${n}`;
      sheet.hp = { cur: placed.current_hp, max: placed.hp_max, temp: 0 };
      characters[id] = { id, kind: 'npc', side: tpl.side, sheet, libraryId: libId, conditions: [] };
      charId = id;
    }
    if (!charId) continue;
    const tid = `t-${t.id.slice(0, 8)}`;
    tokens[tid] = {
      id: tid,
      charId,
      x: Math.round((t.mapX - grid.offsetX) / grid.size),
      y: Math.round((t.mapY - grid.offsetY) / grid.size),
      size: t.sizeCells || 1,
      ...(t.hidden ? { hidden: true } : {}),
    };
  }
  scenes[id] = { id, name: sc.name, map: { url: copy(sc.image, 'maps'), w, h }, grid, tokens };
  if (/rat cellar/i.test(sc.name)) activeScene = id;
}

/* ------------------------------------------------------------------ notes */

const handouts = (read('handouts.json') as { text: string; createdAt: number }[]).sort((a, b) => a.createdAt - b.createdAt).map(h => h.text.trim());
const last = read('session-log.json').lastNarration?.text?.trim();
if (last && handouts.at(-1) !== last) handouts.push(last);
const notes = `Story so far (from the Mithos handouts, oldest first):\n\n${handouts.join('\n\n')}`;

const state: GameState = {
  v: 1,
  campaign: { id: 'guild-of-last-resort', name: 'Guild of Last Resort' },
  settings: { creativeCharges: 2, aiRole: 'off', dmCalcs: false, animMs: 150 },
  activeScene,
  scenes,
  characters,
  library,
  players: {},
  combat: null,
  log: [],
  queue: [],
  notes,
  logN: 0,
};
fs.writeFileSync(path.join(out, 'campaign.json'), JSON.stringify(state, null, 1) + '\n');
console.log(`${Object.keys(characters).length} characters, ${Object.keys(library).length} library NPCs, ${Object.keys(scenes).length} scenes -> ${path.relative(ROOT, out)}`);
