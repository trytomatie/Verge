// Creature stat blocks: the Creature Creator's helpers, shared by the DM screen, the server's library
// actions and the AI's create_npc tool. parseCreature() reads a pasted 5e stat block (2014 Monster
// Manual style or the 2024 style, also mangled PDF copies) or JSON in our library format; cleanTemplate()
// validates and normalises a library entry (the server trusts nothing else).
import type { Ability, Attack, CreatureCasting, NpcTemplate, Sheet, Side } from './types.ts';
import { ABILITIES } from './types.ts';
import { SKILLS, mod } from './classes/common.ts';
import { SPELLS, avgDice } from './spells.ts';
import { cleanSpriteId, isLook } from './look.ts';

export const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
export type Size = (typeof SIZES)[number];
/** Token squares per size (tiny shares a square, drawn as 1). */
export const sizeSquares = (s?: string) => ({ tiny: 0.5, large: 2, huge: 3, gargantuan: 4 })[s as 'large'] || 1; // 5 ft squares (tiny: 3 cells on fine scenes)

export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
export const CONDITIONS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
export const CRS = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))];
/** What monsterTurn's parseTactics understands (server/rules/monster.ts), as chips: id -> the words it reads. */
export const TACTICS: [string, string][] = [
  ['casters', 'casters first'], ['weakest', 'weakest first'], ['distance', 'keep distance'], ['hold', 'hold'],
  ['finish', 'finish the downed'], ['fleeHalf', 'flee at half'], ['flee30', 'flee below 30%'],
  ['spells', 'spells first'], ['support', 'heal allies'],
  ['aggressive', 'aggressive'], ['caster', 'caster'], ['skirmisher', 'skirmisher'], ['boss', 'boss'],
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

/** Bludgeoning, piercing and slashing "from nonmagical attacks" (2014 stat blocks) are listed as "nonmagical <type>". */
export const BPS = ['bludgeoning', 'piercing', 'slashing'];
export const NONMAGICAL = BPS.map(d => `nonmagical ${d}`);
/** Does a damage list (resist / immune / vulnerable) hold this type? "nonmagical <type>" counts only against a
 *  nonmagical attack (`magical`: a magic weapon, a spell). */
export function listHas(list: string[] | undefined, type: string | undefined, magical = false) {
  const ty = String(type || '').toLowerCase().trim();
  return !!ty && !!list?.some(x => x === ty || (!magical && x === `nonmagical ${ty}`));
}

/** Damage after a stat block's immunities, resistances and vulnerabilities to its type. */
export function resisted(sh: Sheet, n: number, type?: string, magical = false) {
  if (listHas(sh.immune, type, magical)) return 0;
  if (listHas(sh.resist, type, magical)) return Math.floor(n / 2);
  return listHas(sh.vulnerable, type, magical) ? n * 2 : n;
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

/* ------------------------------------------------------------------------- spellcasting */

export const CAST_ABILITIES = ['int', 'wis', 'cha'] as const;
/** Innate uses per day offered in the editor (0 = at will). */
export const INNATE_PER = [0, 1, 2, 3];

const norm = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[*^†]/g, '').replace(/[^a-z]+/g, ' ').trim();
const SPELL_NORM = Object.keys(SPELLS).map(k => ({ k, n: norm(k) }));
/** A spell name from a stat block -> a SPELLS key, loosely: case, punctuation, "(self only)" and the 2024 names
 *  without their wizard ("Acid Arrow" -> melf's acid arrow) don't matter. Undefined = not in Verge. */
export function matchSpell(name: string): string | undefined {
  const n = norm(name);
  if (!n) return;
  return SPELL_NORM.find(x => x.n === n)?.k || SPELL_NORM.find(x => x.n.endsWith(' ' + n))?.k;
}

/** The DC and attack bonus a creature's spellcasting gets from its ability and CR (5e: 8 + prof + mod). */
export function castingNumbers(t: Pick<NpcTemplate, 'cr' | 'sheet'>, ab: Ability) {
  const atk = profByCr(t.cr) + mod(t.sheet.abilities[ab]);
  return { dc: 8 + atk, atk };
}

/** A creature's spellcasting from anything: known spells only, numbers clamped; DC/attack follow the ability and
 *  CR unless they were set by hand (`fixed`, kept only when they differ). Undefined = none. */
function cleanCasting(x: unknown, t: Pick<NpcTemplate, 'cr' | 'sheet'>): CreatureCasting | undefined {
  if (!x || typeof x !== 'object') return;
  const sc = x as Record<string, any>;
  const ability = (CAST_ABILITIES as readonly string[]).includes(sc.ability) ? (sc.ability as CreatureCasting['ability']) : 'int';
  const auto = castingNumbers(t, ability);
  const dc = num(sc.dc, 1, 40, auto.dc), atk = num(sc.atk, -10, 30, auto.atk);
  const fixed = !!sc.fixed && (dc !== auto.dc || atk !== auto.atk);
  const out: CreatureCasting = { ability, dc: fixed ? dc : auto.dc, atk: fixed ? atk : auto.atk };
  if (fixed) out.fixed = true;
  if (sc.level !== undefined && sc.level !== null && sc.level !== '') out.level = num(sc.level, 1, 20, 1);
  const innate = (Array.isArray(sc.innate) ? sc.innate : []).slice(0, 8).flatMap((g: any) => {
    const spells = [...new Set(strs(g?.spells, 40, 60).map(s => matchSpell(s)).filter(Boolean) as string[])];
    return spells.length ? [{ per: num(g.per, 0, 9, 0), spells }] : [];
  });
  if (innate.length) out.innate = innate;
  return out;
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
    const icon = str(a.icon, 80);
    return [{ name: n, bonus: num(a.bonus, -20, 30, 0), damage: str(a.damage, 80).trim() || '1', ...(r ? { range: r } : {}), ...(/^icon_[a-z0-9_]+$/.test(icon) ? { icon } : {}) }];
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
    ...(isLook(sh.sprite) ? { sprite: cleanSpriteId(sh.sprite) } : /^[\w-]{1,60}$/.test(sh.sprite || '') ? { sprite: sh.sprite } : {}),
    abilities,
    ac: num(sh.ac, 1, 40, 10),
    speed: num(sh.speed, 0, 200, 30),
    ...cleanSpeeds(sh.speeds),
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
    const w = words(sh[k], [...DAMAGE_TYPES, ...NONMAGICAL]);
    if (w.length) sheet[k] = w;
  }
  const slots = (Array.isArray(sh.slots) ? sh.slots : []).slice(0, 9).map((v: unknown) => num(v, 0, 9, 0));
  while (slots.length && !slots[slots.length - 1]) slots.pop();
  if (slots.length) sheet.slots = slots;
  const cast = cleanCasting(sh.spellcasting, { cr: CRS.includes(String(t.cr ?? '').trim()) ? String(t.cr).trim() : undefined, sheet });
  if (cast) sheet.spellcasting = cast;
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
  if (t.knockOut === true) out.knockOut = true;
  return out;
}

/** Other speeds (fly, swim, climb, burrow in ft, hover) from anything; none = no field. */
function cleanSpeeds(x: unknown): { speeds?: NonNullable<Sheet['speeds']> } {
  if (!x || typeof x !== 'object') return {};
  const v = x as Record<string, unknown>, out: NonNullable<Sheet['speeds']> = {};
  for (const k of ['fly', 'swim', 'climb', 'burrow'] as const) {
    const n = num(v[k], 0, 500, 0);
    if (n > 0) out[k] = n;
  }
  if (v.hover === true && out.fly) out.hover = true;
  return Object.keys(out).length ? { speeds: out } : {};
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
  const spd = field(/^Speed\s+(.+)/i);
  if (spd) {
    const speeds: Record<string, number | boolean> = {};
    for (const m of spd[1].matchAll(/\b(fly|swim|climb|burrow)\s+(\d+)/gi)) speeds[m[1].toLowerCase()] = +m[2];
    if (/hover/i.test(spd[1])) speeds.hover = true;
    if (Object.keys(speeds).length) sheet.speeds = speeds;
  }
  const gear = field(/^Gear\s+(.+)/i); // 2024: what it carries (its loot pile when it dies, server/rules/monster-actions.ts)
  if (gear) sheet.inventory = gear[1].split(/,\s*/).map(x => x.trim()).filter(Boolean);
  const init = field(/^Initiative\s+([+-]\d+)/i);
  if (init) sheet.initBonus = +init[1];

  // abilities: the 2014 table (STR DEX ... then "8 (-1) 14 (+2) ...") or the 2024 rows ("Str 8 -1 -1")
  const all = head.join('\n');
  const table = /STR\s+DEX\s+CON\s+INT\s+WIS\s+CHA\s+([\s\S]*)/i.exec(all);
  const nums = table ? [...table[1].matchAll(/(\d{1,2})\s*\(\s*[+-]?\d+\s*\)/g)].map(m => +m[1]) : [];
  if (nums.length >= 6) ABILITIES.forEach((a, i) => (sheet.abilities[a] = nums[i]));
  else
    // whole ability names only: "Challenge 1/2" must not read as CHA 1
    for (const m of all.matchAll(/\b(str|dex|con|int|wis|cha)(?:ength|terity|stitution|elligence|dom|risma)?\s+(\d{1,2})\b(?:\s*\(?([+-]\d+)\)?)?(?:\s+([+-]\d+))?/gi)) {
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
  // "cold; bludgeoning, piercing, and slashing from nonmagical attacks": the part that says nonmagical lists
  // "nonmagical bludgeoning" & co., which magic weapons and spells get through (shortcut: "that aren't silvered /
  // adamantine" counts as plain nonmagical; silvered weapons aren't tracked)
  const typesIn = (l: string) => [...new Set(l.split(';').flatMap(part => DAMAGE_TYPES.filter(d => new RegExp(`\\b${d}\\b`, 'i').test(part))
    .map(d => (/nonmagical/i.test(part) && BPS.includes(d) ? `nonmagical ${d}` : d))))];
  const condsIn = (l: string) => CONDITIONS.filter(d => new RegExp(`\\b${d}\\b`, 'i').test(l));
  const res = field(/^(?:Damage )?Resistances\s+(.+)/i);
  if (res) sheet.resist = typesIn(res[1]);
  const vul = field(/^(?:Damage )?Vulnerabilities\s+(.+)/i);
  if (vul) sheet.vulnerable = typesIn(vul[1]);
  const imm = field(/^(?:Damage )?Immunities\s+(.+)/i); // 2024: "Immunities Poison; Poisoned"
  if (imm) {
    const dmg2014 = /^Damage/i.test(imm[0]); // 2014 "Damage Immunities poison; bludgeoning ... nonmagical": all damage
    const [dmg, cond = ''] = dmg2014 ? [imm[1], ''] : imm[1].split(';');
    sheet.immune = typesIn(dmg);
    out.condImmune = condsIn(cond || (dmg2014 ? '' : dmg));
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
  let list = false; // the line before was a spell list ("1/day each: darkness"): it ends without a full stop
  let lairN = 0;
  for (const l of lines.slice(bodyFrom)) {
    if (HEADINGS.test(l)) {
      section = l.toLowerCase();
      continue;
    }
    // the legendary actions preamble says how many a round (2014 "can take 3", 2024 "Legendary Action Uses: 3")
    const legN = section === 'legendary actions' && /(?:can take (\d+) legendary actions|legendary action uses:?\s*(\d+))/i.exec(l);
    if (legN) {
      entries.push({ section: 'traits', name: 'Legendary Actions', text: `${legN[1] || legN[2]} per round.` });
      continue;
    }
    // lair actions are often a bullet list without names
    if (section === 'lair actions' && /^[•*-]\s*/.test(l)) {
      entries.push({ section, name: `Lair Action ${++lairN}`, text: l.replace(/^[•*-]\s*/, '') });
      list = false;
      continue;
    }
    const m = /^([A-Z][^.:]{0,60})\.\s+(.+)$/.exec(l);
    const last = entries[entries.length - 1];
    // words outside brackets: "Arc Lash (Recharge after a Short or Long Rest)" is a name
    if (m && m[1].replace(/\([^)]*\)/g, '').trim().split(' ').length <= 7 && (!last || list || /[.!?)"]$/.test(last.text))) entries.push({ section, name: m[1].trim(), text: m[2] });
    else if (last && last.section === section) last.text += ' ' + l;
    // text before the first entry of a section (the legendary actions preamble) is skipped
    list = /^(cantrips|\d(?:st|nd|rd|th)[- ]level|at will|\d\s*\/\s*day)/i.test(l);
  }
  for (const e of entries) {
    const atk = e.section === 'actions' && attackOf(e.name, e.text);
    if (atk) sheet.attacks.push(atk);
    else if (/^(innate )?spellcasting\b/i.test(e.name) && readCasting(e.text, sheet)) {
      // read into sheet.spellcasting/spells/slots; spells Verge doesn't know stay as a note
      const miss = sheet._missing as string[];
      if (miss.length) sheet.features.push(joinFeat(e.name, `Not in Verge: ${miss.join(', ')}.`));
      delete sheet._missing;
    } else sheet.features.push(joinFeat(e.section === 'traits' || e.section === 'actions' ? e.name : `${e.name} (${e.section})`, e.text));
  }
  return out;
}

const CAST_AB: Record<string, CreatureCasting['ability']> = { intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
// a spell list heading: "Cantrips (at will):", "1st level (4 slots):", "At will:", "3/day each:", 2024 "1/Day Each:"
const LIST_RE = /(cantrips\s*\(at will\)|(\d)(?:st|nd|rd|th)[- ]level\s*\((\d+)\s*slots?\)|at will|(\d)\s*\/\s*day(?:\s+each)?)\s*:/gi;

/** A "Spellcasting." or "Innate Spellcasting." trait (2014 or 2024) into the sheet: ability, DC, attack, caster
 *  level, slot spells and per-day groups. Returns false when it holds no spell list. Leaves `_missing`. */
export function readCasting(text: string, sheet: Record<string, any>): boolean {
  const heads = [...text.matchAll(LIST_RE)];
  if (!heads.length) return false;
  const sc: Record<string, any> = sheet.spellcasting || { innate: [] };
  const lvl = /(\d+)(?:st|nd|rd|th)-level spellcaster/i.exec(text);
  const main = !!lvl || heads.some(h => h[2]); // the slot caster's numbers win over an innate trait's
  const ab = /(intelligence|wisdom|charisma)/i.exec(text);
  if (ab && (main || !sheet.spellcasting)) sc.ability = CAST_AB[ab[1].toLowerCase()];
  const dc = /spell save DC\s*(\d+)/i.exec(text), atk = /([+-]\d+)\s*to hit with spell/i.exec(text);
  if (dc && (main || sc.dc === undefined)) Object.assign(sc, { dc: +dc[1], atk: atk ? +atk[1] : +dc[1] - 8, fixed: true });
  if (lvl) sc.level = +lvl[1];
  const missing: string[] = [];
  const spells: string[] = sheet.spells || [];
  const slots: number[] = sheet.slots || [];
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : text.length;
    const names = text.slice(h.index + h[0].length, end).replace(/\.\s+[A-Z*][^,]*$/, '').split(/[,;]/).map(x => x.trim()).filter(Boolean);
    const keys: string[] = [];
    for (const n of names) {
      const k = matchSpell(n);
      if (k) keys.push(k);
      else missing.push(n.replace(/[.*]+$/, '').trim());
    }
    if (h[2]) {
      slots[+h[2] - 1] = +h[3];
      spells.push(...keys);
    } else if (/^cantrips/i.test(h[1])) spells.push(...keys);
    else sc.innate.push({ per: h[4] ? +h[4] : 0, spells: keys });
  });
  for (let l = 0; l < slots.length; l++) slots[l] ||= 0;
  sheet.spells = [...new Set(spells)];
  if (slots.length) sheet.slots = slots;
  sheet.spellcasting = sc;
  sheet._missing = missing.filter(Boolean);
  return true;
}

/** "Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage." -> an Attack. */
export function attackOf(name: string, text: string): Attack | null {
  const am = /(Melee or Ranged|Melee|Ranged)\s+(?:Weapon\s+|Spell\s+)?Attack(?:\s+Roll)?:\s*([+-]\d+)/i.exec(text);
  if (!am) return null;
  const hit = /Hit:\s*(\d+)\s*(?:\(([^)]+)\))?\s*([A-Za-z]+)\s+damage/i.exec(text);
  // riders ("plus 3 (1d6) necrotic damage") stay in the text; weaponAttack rolls them on a hit (shared/spells.ts ridersOf)
  const plus = [...text.matchAll(/\bplus\s+(\d+)\s*(?:\(([^)]+)\))?\s*([A-Za-z]+)\s+damage/gi)]
    .filter(m => DAMAGE_TYPES.includes(m[3].toLowerCase()))
    .map(m => ` plus ${(m[2] || m[1]).replace(/\s+/g, '')} ${m[3].toLowerCase()}`);
  const damage = hit ? `${(hit[2] || hit[1]).replace(/\s+/g, '')} ${hit[3].toLowerCase()}${plus.join('')}` : '1';
  const reach = /reach\s+(\d+)\s*ft/i.exec(text);
  const range = /range\s+(\d+)(?:\s*\/\s*(\d+))?\s*ft/i.exec(text);
  const rng = range ? `${range[1]}/${range[2] || range[1]} ft` : '';
  const kind = am[1].toLowerCase();
  const r = kind === 'ranged' ? rng : kind.includes('or') && rng ? `reach ${reach ? reach[1] : 5} ft, thrown ${rng}` : reach && +reach[1] !== 5 ? `reach ${reach[1]} ft` : '';
  return { name, bonus: +am[2], damage, ...(r ? { range: r } : {}) };
}
