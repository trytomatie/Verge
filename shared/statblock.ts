// Creature stat blocks: the Creature Creator's helpers, shared by the DM screen, the server's library
// actions and the AI's create_npc tool. parseCreature() reads a pasted 5e stat block (2014 Monster
// Manual style or the 2024 style, also mangled PDF copies) or JSON in our library format; cleanTemplate()
// validates and normalises a library entry (the server trusts nothing else).
import type { Ability, Attack, NpcTemplate, Sheet, Side } from './types.ts';
import { ABILITIES } from './types.ts';
import { SKILLS, mod } from './classes/common.ts';
import { avgDice } from './spells.ts';

export const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
export type Size = (typeof SIZES)[number];
/** Token squares per size (tiny shares a square, drawn as 1). */
export const sizeSquares = (s?: string) => ({ large: 2, huge: 3, gargantuan: 4 })[s as 'large'] || 1;

export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
export const CONDITIONS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
export const CRS = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))];
/** What monsterTurn's parseTactics understands (server/rules/monster.ts), as chips: id -> the words it reads. */
export const TACTICS: [string, string][] = [
  ['casters', 'casters first'], ['weakest', 'weakest first'], ['distance', 'keep distance'], ['hold', 'hold'],
  ['finish', 'finish the downed'], ['fleeHalf', 'flee at half'], ['flee30', 'flee below 30%'],
];
/** Bark kinds the engine speaks (server/rules: taunt on round 1, hurt when bloodied, death at 0 HP). */
export const BARK_KINDS = ['taunt', 'hurt', 'death'];

export const crNum = (cr?: string) => {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(cr ?? '').trim());
  return m ? +m[1] / (m[2] ? +m[2] : 1) : 0;
};
/** Proficiency bonus by challenge rating (CR 0-4 = +2, 5-8 = +3, ... 29-30 = +9). */
export const profByCr = (cr?: string) => 2 + Math.floor(Math.max(0, Math.ceil(crNum(cr)) - 1) / 4);
/** To-hit from an ability and the CR's proficiency. */
export const toHit = (t: NpcTemplate, ab: Ability) => mod(t.sheet.abilities[ab]) + profByCr(t.cr);
/** Average of a hit dice expression, rounded down like the books ("2d6+2" -> 9). */
export const avgHp = (expr: string) => Math.max(1, Math.floor(avgDice(expr)));
export const DICE_RE = /^\s*\d*d\d+(\s*[+-]\s*\d+)?\s*$/i;

/** Damage after a stat block's immunities, resistances and vulnerabilities to its type. */
export function resisted(sh: Sheet, n: number, type?: string) {
  const ty = String(type || '').toLowerCase().trim();
  if (!ty) return n;
  if (sh.immune?.includes(ty)) return 0;
  if (sh.resist?.includes(ty)) return Math.floor(n / 2);
  return sh.vulnerable?.includes(ty) ? n * 2 : n;
}

/** "Nimble Escape. The goblin can ..." -> { name, text }; a feature without a name keeps it all as text. */
export function splitFeat(f: string): { name: string; text: string } {
  const m = /^([^.\n]{1,60})\.\s+([\s\S]*)$/.exec(f);
  return m ? { name: m[1].trim(), text: m[2].trim() } : { name: '', text: f };
}
export const joinFeat = (name: string, text: string) => (name.trim() ? `${name.trim()}. ${text.trim()}` : text.trim());

export function blankTemplate(name = ''): NpcTemplate {
  return {
    id: '',
    side: 'enemy',
    size: 'medium',
    type: 'humanoid',
    cr: '1/4',
    hpDice: '2d8',
    sheet: {
      name, level: 1, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, ac: 12, speed: 30, initBonus: 0,
      hp: { cur: 9, max: 9, temp: 0 }, saves: {}, saveProf: [], skills: {}, attacks: [], spells: [], features: [], inventory: [], gold: 0,
    },
  };
}

/* ------------------------------------------------------------------------- validation */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const strs = (v: unknown, max: number, len = 2000) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).slice(0, max).map(x => x.slice(0, len)) : []);
const words = (v: unknown, allowed: string[]) => [...new Set(strs(v, 30).map(x => x.toLowerCase().trim()))].filter(x => allowed.includes(x));

/** A library entry from anything (a client, the AI, pasted JSON): known fields only, clamped. A string = refused. */
export function cleanTemplate(x: unknown): NpcTemplate | string {
  if (!x || typeof x !== 'object') return 'Not a creature';
  const t = x as Record<string, any>;
  const sh = (t.sheet && typeof t.sheet === 'object' ? t.sheet : t) as Record<string, any>; // a bare sheet works too
  const name = str(sh.name, 80).trim();
  if (!name) return 'The creature needs a name';
  const side: Side = t.side === 'ally' ? 'party' : (['party', 'enemy', 'neutral'] as const).includes(t.side) ? t.side : 'enemy';
  const ab = (sh.abilities || {}) as Record<string, unknown>;
  const abilities = Object.fromEntries(ABILITIES.map(a => [a, num(ab[a], 1, 30, 10)])) as Record<Ability, number>;
  const hpMax = num(sh.hp?.max ?? sh.hp, 1, 5000, 1);
  const attacks: Attack[] = (Array.isArray(sh.attacks) ? sh.attacks : []).slice(0, 20).flatMap((a: any) => {
    const n = str(a?.name, 60).trim();
    if (!n) return [];
    const r = str(a.range, 60).trim();
    return [{ name: n, bonus: num(a.bonus, -20, 30, 0), damage: str(a.damage, 80).trim() || '1', ...(r ? { range: r } : {}) }];
  });
  const saves: Partial<Record<Ability, number>> = {};
  for (const a of ABILITIES) if (sh.saves?.[a] !== undefined && Number.isFinite(Number(sh.saves[a]))) saves[a] = num(sh.saves[a], -10, 30, 0);
  const skills: Record<string, number> = {};
  for (const [k, v] of Object.entries(sh.skills || {})) if (SKILLS[k] && Number.isFinite(Number(v))) skills[k] = num(v, -10, 30, 0);
  const barks: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(t.barks || {}).slice(0, 10)) {
    const lines = strs(v, 20, 300);
    if (lines.length && /^[a-z]{1,20}$/.test(k)) barks[k] = lines;
  }
  const sheet: Sheet = {
    name,
    level: num(sh.level, 1, 30, Math.max(1, Math.ceil(crNum(t.cr)))),
    ...(str(sh.role, 200) ? { role: str(sh.role, 200) } : {}),
    ...(str(sh.portrait, 300) ? { portrait: str(sh.portrait, 300) } : {}),
    ...(/^[\w-]{1,60}$/.test(sh.sprite || '') ? { sprite: sh.sprite } : {}),
    abilities,
    ac: num(sh.ac, 1, 40, 10),
    speed: num(sh.speed, 0, 200, 30),
    initBonus: num(sh.initBonus, -10, 30, mod(abilities.dex)),
    hp: { cur: hpMax, max: hpMax, temp: 0 },
    saves,
    saveProf: ABILITIES.filter(a => (Array.isArray(sh.saveProf) && sh.saveProf.includes(a)) || saves[a] !== undefined),
    skills,
    attacks,
    spells: strs(sh.spells, 40, 60),
    features: strs(sh.features, 40),
    inventory: strs(sh.inventory, 60, 200),
    gold: num(sh.gold, 0, 1e7, 0),
    ...(str(sh.notes, 5000) ? { notes: str(sh.notes, 5000) } : {}),
  };
  for (const k of ['resist', 'immune', 'vulnerable'] as const) {
    const w = words(sh[k], DAMAGE_TYPES);
    if (w.length) sheet[k] = w;
  }
  const out: NpcTemplate = { id: str(t.id, 60), sheet, side };
  const opt = (k: 'description' | 'secrets' | 'voice' | 'type' | 'hpDice' | 'senses' | 'languages' | 'tactics', max: number) => {
    const v = str(t[k], max).trim();
    if (v) out[k] = v;
  };
  opt('description', 5000); opt('secrets', 5000); opt('voice', 1000); opt('type', 80); opt('senses', 200); opt('languages', 200); opt('tactics', 300);
  if (t.hpDice && DICE_RE.test(String(t.hpDice))) out.hpDice = String(t.hpDice).replace(/\s+/g, '');
  if (SIZES.includes(t.size)) out.size = t.size;
  if (CRS.includes(String(t.cr ?? '').trim())) out.cr = String(t.cr).trim();
  const ci = words(t.condImmune, CONDITIONS);
  if (ci.length) out.condImmune = ci;
  if (Object.keys(barks).length) out.barks = barks;
  return out;
}

/* ------------------------------------------------------------------------- import */

/** Pasted text -> a library entry: JSON in our library format (an entry, or a bare sheet), else a stat block. */
export function parseCreature(text: string): NpcTemplate | string {
  const s = String(text || '').trim();
  if (!s) return 'Nothing to import';
  if (s.startsWith('{')) {
    try {
      return cleanTemplate(JSON.parse(s));
    } catch {
      return 'That JSON does not parse';
    }
  }
  return cleanTemplate(parseStatBlock(s));
}

const FIELDS = 'Armor Class|Hit Points|Speed|Saving Throws|Skills|Damage Resistances|Damage Immunities|Damage Vulnerabilities|Condition Immunities|Resistances|Immunities|Vulnerabilities|Senses|Languages|Challenge|Proficiency Bonus|Initiative|Gear';
const HEADINGS = /^(traits|actions|bonus actions|reactions|legendary actions|lair actions|mythic actions)$/i;
const ABBR: Record<string, Ability> = { str: 'str', dex: 'dex', con: 'con', int: 'int', wis: 'wis', cha: 'cha' };

/** A 5e stat block as text -> a rough library entry (cleanTemplate finishes it). Tolerant: unknown lines are skipped. */
export function parseStatBlock(text: string): Record<string, any> {
  const clean = text
    .replace(/\r/g, '')
    .replace(/^(.+?)[ \t]+(?=(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\s+[^\n,]+,)/, '$1\n') // "GOBLIN Small humanoid, ..." on one line
    .replace(/[−–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/ /g, ' ')
    // PDF copies run fields together: one per line again ("Armor Class 15 Hit Points 7 (2d6) Speed 30 ft.")
    .replace(new RegExp(`(?<!Damage|Condition)[ \\t]+(?=(?:${FIELDS}|AC|HP|CR)\\s+[\\d+-])`, 'g'), '\n')
    .replace(new RegExp(`(?<!Damage|Condition)[ \\t]+(?=(?:${FIELDS})\\b)`, 'g'), '\n')
    .replace(/[ \t]+(?=STR\s+DEX\s+CON)/g, '\n');
  const lines = clean.split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const sheet: Record<string, any> = { name: lines[0] || '', abilities: {}, saves: {}, skills: {}, attacks: [], features: [] };
  const out: Record<string, any> = { sheet, side: 'enemy' };

  // where the header ends: after the challenge line (and a proficiency line), else after the last field
  let crAt = lines.findIndex((l, i) => i > 0 && /^(Challenge|CR)\s+\d/.test(l));
  if (crAt >= 0 && /^Proficiency Bonus/i.test(lines[crAt + 1] || '')) crAt++;
  const head = crAt >= 0 ? lines.slice(1, crAt + 1) : lines.slice(1).filter(l => new RegExp(`^(${FIELDS}|AC|HP|CR|STR\\b|DEX\\b|CON\\b|INT\\b|WIS\\b|CHA\\b|MOD\\b|\\d+ \\()`, 'i').test(l) || /^(tiny|small|medium|large|huge|gargantuan)\b/i.test(l));
  const bodyFrom = crAt >= 0 ? crAt + 1 : Math.max(1, ...head.map(h => lines.indexOf(h) + 1));
  const field = (re: RegExp) => {
    for (const l of head) {
      const m = re.exec(l);
      if (m) return m;
    }
    return null;
  };

  const sz = field(/^(tiny|small|medium|large|huge|gargantuan)\b(?:\s+or\s+\w+)?\s+([^,]*)/i);
  if (sz) {
    out.size = sz[1].toLowerCase();
    out.type = sz[2].trim().toLowerCase();
  }
  const ac = field(/^(?:Armor Class|AC)\s+(\d+)/i);
  if (ac) sheet.ac = +ac[1];
  const hp = field(/^(?:Hit Points|HP)\s+(\d+)\s*(?:\(([^)]+)\))?/i);
  if (hp) {
    sheet.hp = { max: +hp[1] };
    if (hp[2]) out.hpDice = hp[2].replace(/\s+/g, '');
  }
  const sp = field(/^Speed\s+(\d+)/i);
  if (sp) sheet.speed = +sp[1];
  const init = field(/^Initiative\s+([+-]\d+)/i);
  if (init) sheet.initBonus = +init[1];

  // abilities: the 2014 table (STR DEX ... then "8 (-1) 14 (+2) ...") or the 2024 rows ("Str 8 -1 -1")
  const all = head.join('\n');
  const table = /STR\s+DEX\s+CON\s+INT\s+WIS\s+CHA\s+([\s\S]*)/i.exec(all);
  const nums = table ? [...table[1].matchAll(/(\d{1,2})\s*\(\s*[+-]?\d+\s*\)/g)].map(m => +m[1]) : [];
  if (nums.length >= 6) ABILITIES.forEach((a, i) => (sheet.abilities[a] = nums[i]));
  else
    for (const m of all.matchAll(/\b(str|dex|con|int|wis|cha)\w*\s+(\d{1,2})\b(?:\s*\(?([+-]\d+)\)?)?(?:\s+([+-]\d+))?/gi)) {
      const a = ABBR[m[1].toLowerCase()];
      sheet.abilities[a] = +m[2];
      if (m[4] !== undefined && +m[4] !== mod(+m[2])) sheet.saves[a] = +m[4];
    }

  const saves = field(/^Saving Throws\s+(.+)/i);
  if (saves) for (const m of saves[1].matchAll(/\b(str|dex|con|int|wis|cha)\w*\.?\s*([+-]\d+)/gi)) sheet.saves[ABBR[m[1].toLowerCase()]] = +m[2];
  const skills = field(/^Skills\s+(.+)/i);
  if (skills)
    for (const m of skills[1].matchAll(/([A-Za-z][A-Za-z ]*?)\s*([+-]\d+)/g)) {
      const k = m[1].trim().toLowerCase().replace(/\s+/g, '_');
      if (SKILLS[k]) sheet.skills[k] = +m[2];
    }
  const typesIn = (l: string) => DAMAGE_TYPES.filter(d => new RegExp(`\\b${d}\\b`, 'i').test(l));
  const condsIn = (l: string) => CONDITIONS.filter(d => new RegExp(`\\b${d}\\b`, 'i').test(l));
  // shortcut: "from nonmagical attacks" qualifiers are dropped (the types count always), add them if a table cares
  const res = field(/^(?:Damage )?Resistances\s+(.+)/i);
  if (res) sheet.resist = typesIn(res[1]);
  const vul = field(/^(?:Damage )?Vulnerabilities\s+(.+)/i);
  if (vul) sheet.vulnerable = typesIn(vul[1]);
  const imm = field(/^(?:Damage )?Immunities\s+(.+)/i); // 2024: "Immunities Poison; Poisoned"
  if (imm) {
    const [dmg, cond = ''] = imm[1].split(';');
    sheet.immune = typesIn(dmg);
    out.condImmune = condsIn(cond || (/^Damage/i.test(imm[0]) ? '' : dmg));
  }
  const ci = field(/^Condition Immunities\s+(.+)/i);
  if (ci) out.condImmune = [...new Set([...(out.condImmune || []), ...condsIn(ci[1])])];
  const sen = field(/^Senses\s+(.+)/i);
  if (sen) out.senses = sen[1];
  const lang = field(/^Languages\s+(.+)/i);
  if (lang) out.languages = lang[1];
  const cr = field(/^(?:Challenge|CR)\s+(\d+(?:\/\d+)?)/i);
  if (cr) out.cr = cr[1];

  // the body: named entries ("Scimitar. Melee Weapon Attack: ..."), wrapped lines join the entry before
  let section = 'traits';
  const entries: { section: string; name: string; text: string }[] = [];
  for (const l of lines.slice(bodyFrom)) {
    if (HEADINGS.test(l)) {
      section = l.toLowerCase();
      continue;
    }
    const m = /^([A-Z][^.:]{0,60})\.\s+(.+)$/.exec(l);
    const last = entries[entries.length - 1];
    if (m && m[1].split(' ').length <= 7 && (!last || /[.!?)"]$/.test(last.text))) entries.push({ section, name: m[1].trim(), text: m[2] });
    else if (last && last.section === section) last.text += ' ' + l;
    // text before the first entry of a section (the legendary actions preamble) is skipped
  }
  for (const e of entries) {
    const atk = e.section === 'actions' && attackOf(e.name, e.text);
    if (atk) sheet.attacks.push(atk);
    else sheet.features.push(joinFeat(e.section === 'traits' || e.section === 'actions' ? e.name : `${e.name} (${e.section})`, e.text));
  }
  return out;
}

/** "Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage." -> an Attack. */
export function attackOf(name: string, text: string): Attack | null {
  const am = /(Melee or Ranged|Melee|Ranged)\s+(?:Weapon\s+|Spell\s+)?Attack(?:\s+Roll)?:\s*([+-]\d+)/i.exec(text);
  if (!am) return null;
  const hit = /Hit:\s*(\d+)\s*(?:\(([^)]+)\))?\s*([A-Za-z]+)\s+damage/i.exec(text);
  // shortcut: only the first damage counts ("plus 7 (2d6) poison" is dropped), split attacks when it matters
  const damage = hit ? `${(hit[2] || hit[1]).replace(/\s+/g, '')} ${hit[3].toLowerCase()}` : '1';
  const reach = /reach\s+(\d+)\s*ft/i.exec(text);
  const range = /range\s+(\d+)(?:\s*\/\s*(\d+))?\s*ft/i.exec(text);
  const rng = range ? `${range[1]}/${range[2] || range[1]} ft` : '';
  const kind = am[1].toLowerCase();
  const r = kind === 'ranged' ? rng : kind.includes('or') && rng ? `reach ${reach ? reach[1] : 5} ft, thrown ${rng}` : reach && +reach[1] !== 5 ? `reach ${reach[1]} ft` : '';
  return { name, bonus: +am[2], damage, ...(r ? { range: r } : {}) };
}
