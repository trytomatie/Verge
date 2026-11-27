// What a creature's stat block text can do beyond its attacks and spells: recharge abilities (breath weapons),
// x/day abilities, legendary actions and resistance, lair actions, and its other speeds. Read from the
// "Name (tag). text" lines in Sheet.features (shared/statblock.ts parseStatBlock keeps them that way, the
// Creature Editor edits them as text), so library creatures made before keep working. The engine resolves
// them in server/rules/monster-actions.ts.
import type { Ability, Attack, Character, GameState, Scene, Sheet } from './types.ts';
import type { HotbarEntry } from './rules-api.ts';
import { splitFeat } from './statblock.ts';
import { english, msg } from './i18n/index.ts';

export type AreaShape = 'cone' | 'line' | 'circle' | 'cube';
export interface MonsterAction {
  id: string; // stable id: the feature's clean name, lower case ("fire breath")
  name: string; // "Fire Breath"
  text: string;
  recharge?: number; // Recharge 5-6 -> 5 (a d6 roll of at least this at the start of its turn brings it back)
  rest?: boolean; // recharges after a short or long rest
  day?: number; // x/day
  legendary?: number; // a legendary action option: its cost (1-3)
  lair?: boolean; // a lair action
  area?: { shape: AreaShape; sizeFt: number; widthFt?: number; origin: 'self' | 'point'; rangeFt?: number };
  one?: { rangeFt: number }; // one creature it can see within range
  save?: { ab: Ability; dc: number };
  dmg?: string; // "18d6" (rolled once for everyone)
  type?: string;
  half?: boolean; // half damage on a save
  cond?: string; // what a failed save brings ("prone", "paralyzed")
  repeat?: boolean; // the target repeats the save at the end of each of its turns
  attack?: string; // a legendary option that is one of its attacks (the Attack's name)
  detect?: boolean; // a legendary "Detect" (a Wisdom (Perception) check): searches for hidden foes
}

const ABS: Record<string, Ability> = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const COND_RE = /\b(?:be(?:comes?)?|is|are|has the|have the|knocked|falls?)\s+(?:knocked\s+)?(poisoned|paralyzed|frightened|stunned|prone|blinded|restrained|charmed|petrified|deafened|incapacitated|unconscious)\b/i;

/** The area, save, damage and condition in an ability's text (2014 and 2024 wording). */
export function readEffect(text: string): Pick<MonsterAction, 'area' | 'one' | 'save' | 'dmg' | 'type' | 'half' | 'cond' | 'repeat'> {
  const t = text.replace(/[–—−]/g, '-');
  const out: ReturnType<typeof readEffect> = {};
  let m: RegExpExecArray | null;
  if ((m = /(\d+)-foot-long,?\s*(\d+)-foot-wide\s+line/i.exec(t))) out.area = { shape: 'line', sizeFt: +m[1], widthFt: +m[2], origin: 'self' };
  else if ((m = /(\d+)-foot(?:-long)?[ -]line(?:[^.]*?(\d+) feet wide)?/i.exec(t))) out.area = { shape: 'line', sizeFt: +m[1], widthFt: m[2] ? +m[2] : 5, origin: 'self' };
  else if ((m = /(\d+)-foot[ -]cone/i.exec(t))) out.area = { shape: 'cone', sizeFt: +m[1], origin: 'self' };
  else if ((m = /(\d+)-foot[ -]radius[^.]*?(?:centered on|on|at) a point[^.]*?within (\d+) feet/i.exec(t))) out.area = { shape: 'circle', sizeFt: +m[1], origin: 'point', rangeFt: +m[2] };
  else if ((m = /a point[^.]*?within (\d+) feet[^.]*?(\d+)-foot[ -]radius/i.exec(t))) out.area = { shape: 'circle', sizeFt: +m[2], origin: 'point', rangeFt: +m[1] };
  else if ((m = /(\d+)-foot[ -]cube/i.exec(t))) out.area = { shape: 'cube', sizeFt: +m[1], origin: 'self' };
  else if ((m = /(\d+)-foot[ -](?:radius|emanation)/i.exec(t)) || (m = /\bwithin (\d+) feet of (?:the |it\b|itself|him|her|them)/i.exec(t)))
    out.area = { shape: 'circle', sizeFt: +m[1], origin: 'self' };
  else if ((m = /\b(?:one|a) (?:creature|target)[^.]*?within (\d+) feet/i.exec(t))) out.one = { rangeFt: +m[1] };
  if ((m = /DC\s*(\d+)\s+(strength|dexterity|constitution|intelligence|wisdom|charisma)\s+saving throw/i.exec(t))) out.save = { ab: ABS[m[2].toLowerCase()], dc: +m[1] };
  else if ((m = /(strength|dexterity|constitution|intelligence|wisdom|charisma)\s+saving throw:\s*DC\s*(\d+)/i.exec(t))) out.save = { ab: ABS[m[1].toLowerCase()], dc: +m[2] };
  if ((m = /\(\s*(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*\)\s*([a-z]+)\s+damage/i.exec(t))) {
    out.dmg = m[1].replace(/\s+/g, '');
    out.type = m[2].toLowerCase();
  }
  if (/half as much damage|half damage|half the damage/i.test(t)) out.half = true;
  if ((m = COND_RE.exec(t))) out.cond = m[1].toLowerCase();
  if (out.cond && /repeat the saving throw|repeats the save/i.test(t)) out.repeat = true;
  return out;
}

/** The attack a legendary option makes ("makes a tail attack", 2024 "makes one Rend attack"), among its attacks. */
function attackIn(text: string, attacks: Attack[]) {
  const m = /makes? (?:one|a|an|two)?\s*([a-z' ]+?) attack/i.exec(text);
  if (!m) return;
  const w = m[1].toLowerCase().trim().replace(/s$/, '');
  return attacks.find(a => { const n = a.name.toLowerCase(); return n.includes(w) || (w.length > 2 && w.includes(n.replace(/s$/, ''))); })?.name;
}

const memo = new Map<string, MonsterAction[]>();

/** Every usable stat block ability of a sheet: recharge / rest / x-day abilities with an area or a target and a
 *  save, legendary options and lair actions (those also when the engine can't resolve them: their text is logged). */
export function monsterActions(sh: Pick<Sheet, 'features' | 'attacks'>): MonsterAction[] {
  const key = sh.features.join('\n') + '\u0001' + sh.attacks.map(a => a.name).join('|');
  const hit = memo.get(key);
  if (hit) return hit;
  const out: MonsterAction[] = [];
  for (const f of sh.features) {
    const { name: raw, text } = splitFeat(f);
    if (!raw) continue;
    const tags = raw.replace(/[–—−]/g, '-');
    const name = raw.replace(/\s*\([^)]*\)/g, '').trim();
    if (!name || /^legendary (actions|resistance)$/i.test(name) || /^(multiattack|spellcasting|innate spellcasting)$/i.test(name)) continue;
    const legendary = /\(legendary actions?\)/i.test(tags);
    const lair = /\(lair actions?\)/i.test(tags);
    const rch = /\(recharge\s*(\d)(?:\s*-\s*6)?\)/i.exec(tags);
    const rest = /\(recharges? after a (?:short|long)/i.test(tags);
    const day = /\((\d)\s*\/\s*day\)/i.exec(tags);
    if (!legendary && !lair && !rch && !rest && !day) continue;
    const a: MonsterAction = { id: name.toLowerCase(), name, text, ...readEffect(text) };
    if (rch) a.recharge = Math.min(6, Math.max(2, +rch[1]));
    if (rest) a.rest = true;
    if (day) a.day = +day[1];
    if (lair) a.lair = true;
    if (legendary) {
      a.legendary = Math.min(3, +(/\(costs (\d) actions?\)/i.exec(tags)?.[1] || 1));
      if (!a.save) {
        const atk = attackIn(text, sh.attacks);
        if (atk) a.attack = atk;
        else if (/perception|detect/i.test(name + ' ' + text)) a.detect = true;
      }
    }
    // a recharge or daily ability the engine can't aim (no area, no target, no save) stays text for the DM
    if (!legendary && !lair && !(a.save && (a.area || a.one))) continue;
    out.push(a);
  }
  if (memo.size > 500) memo.clear();
  memo.set(key, out);
  return out;
}

/** Can the engine resolve this ability (an area or a target with a save, an attack, a search)? */
export const resolvable = (a: MonsterAction) => !!((a.save && (a.area || a.one)) || a.attack || a.detect);

/** Legendary actions per round: the "Legendary Actions" line's number (2014 "can take 3", 2024 "Uses: 3"), else
 *  3 when it has legendary options, 0 without. */
export function legendaryPoints(sh: Pick<Sheet, 'features' | 'attacks'>) {
  const line = sh.features.find(f => /^legendary actions?\b/i.test(f));
  const n = line ? /(?:take|uses:?)\s*(\d+)/i.exec(line)?.[1] : undefined;
  if (n) return Math.min(5, +n);
  return monsterActions(sh).some(a => a.legendary) ? 3 : 0;
}

/** Legendary Resistance uses per day ("Legendary Resistance (3/Day)"), 0 without. */
export function legendaryResistance(sh: Pick<Sheet, 'features'>) {
  const f = sh.features.find(x => /^legendary resistance\b/i.test(x));
  if (!f) return 0;
  return Math.min(5, +(/(\d)\s*\/\s*day/i.exec(f)?.[1] || 3));
}

/** Does it fly (a fly speed on its sheet) and can right now (not prone)? Flyers path over difficult terrain and
 *  low obstacles (flyScene). shortcut: swim, climb and burrow speeds are shown, not used for pathing (no water or
 *  cliff squares on scenes yet). */
export const flies = (c: Pick<Character, 'sheet' | 'conditions'>) => !!c.sheet.speeds?.fly && !c.conditions.includes('prone');

const NONE: string[] = [];
const flyMemo = new WeakMap<object, { low: object; walls: string[] }>();
/** The scene as a flyer moves over it: low walls (tables, crates) and low map objects don't block, no difficult
 *  terrain or wind. The same wall list while the scene's walls stay the same (collision caches on it). */
export function flyScene(sc: Scene): Scene {
  const walls = sc.walls || NONE, low = sc.low || NONE;
  let m = flyMemo.get(walls);
  if (!m || m.low !== low) {
    const lw = new Set(low);
    m = { low, walls: low.length ? walls.filter(k => !lw.has(k)) : walls };
    flyMemo.set(walls, m);
  }
  const lowObj = Object.values(sc.tokens).some(t => t.prop?.block === 'low');
  const tokens = lowObj ? Object.fromEntries(Object.entries(sc.tokens).filter(([, t]) => t.prop?.block !== 'low')) : sc.tokens;
  return { ...sc, walls: m.walls, low: undefined, tokens, difficult: undefined, winds: undefined };
}

/** Resource keys (Character.resources) of an ability's use: spent recharge, spent until a rest, uses today. */
export const rechargeKey = (a: MonsterAction) => (a.rest ? `rst:${a.id}` : a.day ? `mday:${a.id}` : `rch:${a.id}`);

/** An NPC's stat block abilities (PCs' features are their class's). */
export const actionsOf = (c: Character) => (c.kind === 'npc' ? monsterActions(c.sheet) : []);
const used = (c: Character, k: string) => c.resources?.[k] || 0;

/** Why it can't use this ability now (recharging, used up, no legendary actions left, not the lair, nothing the
 *  engine can resolve), or undefined. */
export function abilityBlock(s: GameState | undefined, c: Character, a: MonsterAction): string | undefined {
  if (a.recharge && used(c, rechargeKey(a))) return msg('err.recharging', { name: a.name });
  if (a.rest && used(c, rechargeKey(a))) return msg('err.restFirst', { name: a.name });
  if (a.day && used(c, rechargeKey(a)) >= a.day) return msg('err.noneLeft');
  if (a.legendary && legendaryPoints(c.sheet) - used(c, 'leg') < a.legendary) return msg('err.noLegendary');
  if (a.lair && !s?.scenes[s.activeScene]?.lair) return msg('err.notLair');
  if (!resolvable(a)) return msg('err.byHand');
}

/** The action bar entries of its abilities ("mon:<id>", used through `use`): breath weapons cost the action,
 *  legendary and lair actions are free (they spend legendary actions / the lair's round). */
export function abilityEntries(c: Character, s?: GameState): HotbarEntry[] {
  return actionsOf(c).map(a => {
    const kind = a.legendary ? 'hb.monLegendary' : a.lair ? 'hb.monLair' : a.recharge ? 'hb.monRecharge' : a.day ? 'hb.monDay' : 'hb.monRest';
    const nameMsg = msg(kind, { name: a.name, n: a.legendary || a.recharge || a.day || 0 });
    const why = abilityBlock(s, c, a);
    const ar = a.area;
    return {
      id: `mon:${a.id}`, name: english(nameMsg), nameMsg, kind: 'feature', cost: a.legendary || a.lair ? 'free' : 'action',
      target: ar ? 'area' : a.one || a.attack ? 'token' : 'self',
      ...(ar ? { area: { shape: ar.shape, sizeFt: ar.sizeFt, ...(ar.widthFt ? { widthFt: ar.widthFt } : {}) }, rangeFt: ar.origin === 'point' ? ar.rangeFt || 120 : ar.sizeFt } : a.one ? { rangeFt: a.one.rangeFt } : {}),
      ...(a.save ? { save: { ability: a.save.ab, dc: a.save.dc } } : {}),
      ...(a.dmg ? { damage: `${a.dmg}${a.type ? ' ' + a.type : ''}` } : {}),
      ...(a.day ? { uses: { left: Math.max(0, a.day - used(c, rechargeKey(a))), max: a.day } } : {}),
      text: a.text.slice(0, 300),
      ...(why ? { disabled: english(why), disabledMsg: why } : {}),
    } satisfies HotbarEntry;
  });
}
