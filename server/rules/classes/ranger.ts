// Ranger behaviour (data: shared/classes/ranger.ts). Hooks: server/rules/classes.ts.
// Favored Enemy (advantage on checks while one is on the scene), Fighting Style (Archery, Dueling,
// Two-Weapon Fighting here; Defense is `ac` in the data), Primeval Awareness, Hunter's Prey (Colossus
// Slayer, Giant Killer, Horde Breaker) and the Beast Master's companion with its commands. Levels 4-12:
// Extra Attack (`attacks`), the second Favored Enemy, Land's Stride and Steel Will (saves), Hide in Plain
// Sight, Defensive Tactics, Volley / Whirlwind Attack, Exceptional Training and Bestial Fury.
import { COMPANIONS, companionSheet, favoredFoe, foeDie } from '../../../shared/classes/ranger.ts';
import { PLANT_SPELLS } from '../../../shared/classes/druid.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { pathFeet, reachable } from '../../../shared/collision.ts';
import { featuresOf, hasFeature, slotFor, turnInfo, used, usesLeft, weaponsOf, humanPlays, clsLevel } from '../../../shared/hotbar.ts';
import { SPELLS, avgDice, mod, speedOf, splitDmg, weaponInfo } from '../../../shared/spells.ts';
import type { Attack, Character, GameState, Token } from '../../../shared/types.ts';
import { charOfToken, newId, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { offerReaction, type AttackedInfo, type AttackInfo, type CastInfo, type CastingInfo, type HitInfo, type RolledInfo, type RollInfo, type UseOpts } from '../classes.ts';
import { common, isRefusal, weaponAttack } from '../combat.ts';
import { addCond, attackRoll, bodies, dropConds, freeAt, adjFt, ftPer, sizeSq, cellsFor, gap, has, hostile, isOut, name, route, settle, stamp, walk } from '../core.ts';
import { endConcentration } from '../spells.ts';
import { dodgeBack } from './rogue.ts';

const pick = (c: Character, id: string) => {
  const v = c.sheet.choices?.[id];
  return Array.isArray(v) ? v[0] : v;
};
const styleOf = (c: Character) => (hasFeature(c, 'fighting-style-ranger') ? pick(c, 'fighting-style-ranger') : undefined);
const preyOf = (c: Character) => (hasFeature(c, 'hunters-prey') ? pick(c, 'hunters-prey') : undefined);
const tacticOf = (c: Character) => (hasFeature(c, 'defensive-tactics') ? pick(c, 'defensive-tactics') : undefined);

/** Extra Attack: two weapon attacks per Attack action (the engine's hooks.attacks takes the highest). */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-ranger') ? 2 : 1;
}
const res = (c: Character) => (c.resources ??= {});
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'];
/** A player at the table answers their own reactions; the AI and NPCs decide at once (as in spells.ts). */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
// set while this module makes an attack of its own (Horde Breaker, Giant Killer), so it isn't recorded as the turn's first
let inner = false;

/* ----------------------------------------------------------- favored enemy */

// creature type words, for creatures without a stat-block type (library `type`)
const TYPE_WORDS: Record<string, RegExp> = {
  aberrations: /aberration|beholder|mind flayer|illithid|aboleth|gibbering|otyugh|grell|nothic|chuul|intellect devourer/,
  beasts: /\bbeast|wolf|bear\b|boar|spider|\brat\b|\bbat\b|snake|hawk|eagle|panther|badger|horse|\bape\b|crocodile|shark|elk|lion|tiger/,
  celestials: /celestial|angel|deva\b|planetar|solar\b|pegasus|unicorn|couatl/,
  constructs: /construct|golem|animated|homunculus|modron|shield guardian|helmed horror/,
  dragons: /dragon|wyrmling|wyvern|pseudodragon/,
  elementals: /elemental|mephit|genie|djinni|efreeti|salamander|xorn|gargoyle|azer|magmin/,
  fey: /\bfey\b|sprite|pixie|dryad|satyr|\bhag\b|blink dog|redcap|quickling/,
  fiends: /fiend|devil|demon|\bimp\b|quasit|hell hound|succubus|incubus|lemure|nightmare|rakshasa|yugoloth/,
  giants: /(hill|stone|frost|fire|cloud|storm) giant|\bogres?\b|\btrolls?\b|\bettin|\boni\b|cyclops|fomorian/,
  monstrosities: /monstrosity|owlbear|basilisk|manticore|chimera|hydra|harpy|griffon|ankheg|bulette|mimic|medusa|minotaur|displacer|worg|hook horror|carrion crawler|ettercap|kraken|yeti/,
  oozes: /\booze|pudding|jelly|gelatinous cube/,
  plants: /\bplant|shrieker|violet fungus|blight|treant|shambling mound|myconid/,
  undead: /undead|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|specter|spectre|banshee|revenant/,
  humanoids: /humanoid|human|\belf|elven|dwarf|halfling|gnome|\borcs?\b|goblin|bugbear|kobold|gnoll|lizardfolk|bandit|guard|cultist|soldier|thug|noble|knight|merchant|tiefling|dragonborn|drow|duergar|sahuagin|bullywug|kuo-toa|scout|acolyte|priest|veteran/,
};
// the type word of a stat block for each Favored Enemy option
const TYPE_OF: Record<string, string> = { aberrations: 'aberration', beasts: 'beast', celestials: 'celestial', constructs: 'construct', dragons: 'dragon', elementals: 'elemental', fey: 'fey', fiends: 'fiend', giants: 'giant', monstrosities: 'monstrosity', oozes: 'ooze', plants: 'plant', undead: 'undead', humanoids: 'humanoid' };

/** Is this creature of the Favored Enemy option's type? The library stat block's type, else its race/name/notes.
 *  shortcut: "two humanoid races" counts every humanoid, pick the races when the level-up screen asks for two. */
export function isOfType(s: GameState, c: Character, kind: string) {
  const type = c.libraryId ? s.library[c.libraryId]?.type : undefined;
  if (type) return type.toLowerCase().trim().startsWith(TYPE_OF[kind] || kind);
  return !!TYPE_WORDS[kind]?.test(`${c.sheet.race || ''} ${c.sheet.name} ${c.sheet.notes || ''}`.toLowerCase());
}

/** The creature kinds a ranger picked as favored enemies (1, 6, 14; 'favored-foe' is no kind and matches nothing). */
const enemiesOf = (c: Character) => (['favored-enemy', 'favored-enemy-2', 'favored-enemy-3'] as const).filter(id => hasFeature(c, id)).map(id => pick(c, id)).filter(k => k && k !== 'favored-foe') as string[];

/** Favored Enemy (and the second one at 6): advantage on Survival checks (tracking) and INT checks (lore) while
 *  one is on the scene. Hide in Plain Sight: +10 Stealth. Saves: Steel Will, Land's Stride.
 *  shortcut: the check doesn't say what it is about, so a favored enemy in sight stands for "about them". */
export function roll(x: RollInfo) {
  const { c, ctx } = x;
  if (x.kind === 'save') return save(x);
  if (x.kind !== 'check') return;
  if (x.key === 'stealth' && camouflaged(ctx, c)) x.bonus += '+10';
  if (!(x.key === 'survival' || x.ability === 'int')) return;
  const kinds = enemiesOf(c);
  if (!kinds.length) return;
  if (bodies(ctx.state).some(b => b.c.id !== c.id && !b.t.hidden && !has(b.c, 'dead') && kinds.some(k => isOfType(ctx.state, b.c, k)))) x.adv(1, 'ranger favored enemy');
}

// Land's Stride: the action in which a plant spell (the druid's list) is being cast (casting -> cast)
let plantCast: Ctx | undefined;

/** Steel Will: advantage on saves against being frightened (the save says what a failure brings: RollInfo.against).
 *  Land's Stride: advantage on saves against plant spells, the first save (in the cast) and the repeats
 *  (a lasting plant spell holds the ranger), as for the druid's Land's Stride. */
function save(x: RollInfo) {
  if (x.against?.includes('frightened') && tacticOf(x.c) === 'steel-will') x.adv(1, 'ranger steel will');
  if (!hasFeature(x.c, 'lands-stride')) return;
  const held = Object.values(x.ctx.state.characters).some(o => o.effects?.some(e => PLANT_SPELLS.includes(e.spell) && e.targets.includes(x.c.id) && e.save?.ab === x.ability));
  if (plantCast === x.ctx || held) x.adv(1, 'ranger lands stride');
}

export function casting(x: CastingInfo) {
  plantCast = PLANT_SPELLS.includes(x.key) ? x.ctx : undefined;
  dropConds(x.c, k => k === 'camouflaged'); // casting gives the hider away
}
/** Share Spells (Beast Master 15): a spell on the ranger itself (range self, no area) while the companion is within
 *  30 ft: logged for the DM. shortcut: the spell's effect isn't copied onto the companion. */
export function cast(x?: CastInfo) {
  plantCast = undefined;
  if (!x) return;
  const sp = SPELLS[x.key], s = x.ctx.state;
  if (!sp || sp.range || sp.origin || !hasFeature(x.c, 'share-spells')) return;
  const b = s.characters[companionId(x.c)], me = tokenOfChar(s, x.c.id), bt = b && tokenOfChar(s, b.id);
  if (!b || !me || !bt || isOut(b) || gap(s, me, bt) > 30) return;
  x.ctx.log('act', msg('log.ranger.share', { companion: name(b), _sp: `sp.${x.key}` }), { who: name(x.c) });
}

/* ----------------------------------------------------------- hide in plain sight */

/** Camouflaged and still on the square it was made on (moving ends it). */
function camouflaged(ctx: Ctx, c: Character) {
  if (!has(c, 'camouflaged')) return false;
  const t = tokenOfChar(ctx.state, c.id), r = c.resources || {};
  if (t && t.x === r._hipX && t.y === r._hipY) return true;
  dropConds(c, k => k === 'camouflaged');
  return false;
}

/* ----------------------------------------------------------- attacks */

const sheetWeapon = (c: Character, a: { name: string }) => c.sheet.attacks.find(w => w.name === a.name);
const offHand = (w?: Attack) => (w as { hand?: string } | undefined)?.hand === 'off';
const TWO_HANDED = /greatsword|greataxe|maul|glaive|halberd|pike|lance|greatclub|heavy crossbow|longbow|shortbow/i;

export function attack(x: AttackInfo) {
  const { att, a, ctx } = x;
  // Archery: +2 to hit with ranged weapons (not thrown melee weapons)
  if (!a.melee && !a.spell && styleOf(att) === 'archery') {
    const w = sheetWeapon(att, a);
    if (w && weaponInfo(w).reach === 0) x.bonus += '+2';
  }
  // Horde Breaker: remember the turn's first weapon attack (weapon and where its target stood)
  if (!a.spell && !inner && preyOf(att) === 'horde-breaker') {
    const r = res(att), i = weaponsOf(att).findIndex(w => w.name === a.name);
    if (i >= 0) Object.assign(r, { _hbAt: stamp(ctx.state), _hbW: i, _hbX: x.ttok.x, _hbY: x.ttok.y, _hbS: x.ttok.size });
  }
  giantKiller(x);
  // Escape the Horde: opportunity attacks against the hunter have disadvantage
  if (x.opportunity && tacticOf(x.tgt) === 'escape-the-horde') x.adv(-1, 'ranger escape the horde');
  dropConds(att, k => k === 'camouflaged'); // attacking ends Hide in Plain Sight
  // Feral Senses: not seeing the target gives no disadvantage (Blur is seen, so it still counts)
  if (hasFeature(att, 'feral-senses')) {
    x.cancel('hidden target', true);
    if (has(x.tgt, 'blurred')) x.adv(-1, 'hidden target');
  }
}

/** Multiattack Defense: +4 AC against a creature that already hit the hunter this turn. Foe Slayer: + WIS to the
 *  roll when that turns a miss into a hit. */
export function rolled(x: RolledInfo) {
  const st = stamp(x.ctx.state);
  if (st >= 0 && tacticOf(x.tgt) === 'multiattack-defense' && x.tgt.resources?.[`_mad:${x.att.id}`] === st) x.ac += 4;
  const w = slayer(x);
  if (w > 0 && x.total < x.ac && x.nat !== 1 && x.total + w >= x.ac) {
    x.total += w;
    res(x.att)._slayer = st;
    x.ctx.log('act', msg('log.ranger.foeSlayer', { n: w }), { who: name(x.att) });
  }
}

/** Foe Slayer (20): the WIS modifier, when the attack is against a favored enemy (or the Favored Foe mark) and it
 *  wasn't used yet this turn (once on each of the ranger's turns; out of a fight every time); else 0. */
function slayer(x: AttackInfo) {
  const { att, ctx } = x, s = ctx.state;
  if (!hasFeature(att, 'foe-slayer') || (s.combat && turnInfo(s).charId !== att.id) || (s.combat && att.resources?._slayer === stamp(s))) return 0;
  const favored = att.conditions.includes(`mark:favored foe:${x.ttok.id}`) || enemiesOf(att).some(k => isOfType(s, x.tgt, k));
  return favored ? Math.max(0, mod(att.sheet.abilities.wis)) : 0;
}

/* ----------------------------------------------------------- favored foe */

const FOE = 'favored foe'; // the concentration effect's key on the ranger (no spell of that name: spells.ts skips it)
const foeMark = (t: Token) => `mark:${FOE}:${t.id}`;

/** Favored Foe (TCE): a hit while it's readied (the AI's rangers: whenever they aren't concentrating) marks the target,
 *  concentration, 1 minute; the first hit each of the ranger's turns on the marked creature adds the die. */
function favoredFoeHit(x: HitInfo) {
  const { att, ctx } = x, s = ctx.state;
  if (!hasFeature(att, 'favored-foe')) return;
  let marked = att.conditions.includes(foeMark(x.ttok));
  const f = featuresOf(att).find(y => y.id === 'favored-foe');
  const auto = !asks(ctx, att) && !att.effects?.some(e => e.conc);
  if (!marked && f && usesLeft(att, f) > 0 && (has(att, 'foe-ready') || auto) && !isOut(x.tgt)) {
    endConcentration(ctx, att);
    const mark = foeMark(x.ttok);
    (att.effects ??= []).push({ id: newId('e'), spell: FOE, slot: 0, left: 10, targets: [], conc: true, self: [mark], set: stamp(s) });
    att.conditions.push(mark);
    addCond(att, 'concentrating');
    res(att)['favored-foe'] = used(att, 'favored-foe') + 1;
    dropConds(att, k => k === 'foe-ready');
    ctx.log('act', msg('log.ranger.foeMark', { target: name(x.tgt) }), { who: name(att) });
    marked = true;
  }
  if (!marked || (s.combat && turnInfo(s).charId !== att.id)) return;
  const st = stamp(s);
  if (s.combat && att.resources?._foeAt === st) return;
  res(att)._foeAt = st;
  x.extra(`+${foeDie(clsLevel(att, 'ranger'))}`, 'ranger favored foe');
}

export function attacked(x: AttackedInfo) {
  tide(x);
  const st = stamp(x.ctx.state), key = `_mad:${x.att.id}`;
  if (!x.hit || st < 0 || tacticOf(x.tgt) !== 'multiattack-defense' || x.tgt.resources?.[key] === st) return;
  res(x.tgt)[key] = st;
  x.ctx.log('act', msg('log.ranger.mad', { name: name(x.att) }), { who: name(x.tgt) });
}

/** Stand Against the Tide (Hunter 15 pick): a hostile melee attack misses the hunter; its reaction makes the attacker
 *  repeat it against another creature next to the attacker (a foe of the hunter first, else anyone but the attacker).
 *  shortcut: used by itself, for players too (no prompt: the attack can't wait), the creature picked by the engine. */
function tide(x: AttackedInfo) {
  const { ctx, att, tgt } = x, s = ctx.state;
  if (inner || x.hit || pick(tgt, 'superior-hunters-defense') !== 'stand-against-the-tide' || !x.a?.melee || x.a.spell || !hostile(att, tgt) || !hasFeature(tgt, 'superior-hunters-defense')) return;
  if (isOut(tgt) || INCAP.some(k => has(tgt, k)) || tgt.ask) return;
  const eco = s.combat?.economy[tgt.id];
  if (eco && !eco.reaction) return;
  const near = bodies(s).filter(b => b.c.id !== att.id && b.c.id !== tgt.id && !isOut(b.c) && gap(s, x.atok, b.t) <= Math.max(adjFt(s), x.dist));
  const other = near.find(b => hostile(tgt, b.c)); // the hunter picks one of its own foes
  if (!other) return;
  if (eco) eco.reaction = false;
  ctx.log('act', msg('log.ranger.tide', { name: name(tgt), target: name(other.c) }), { who: name(tgt) });
  inner = true;
  try {
    settle(ctx, `${name(att)}: ${x.a.name}`, [attackRoll(ctx, att, x.atok, other.c, other.t, x.a)]);
  } finally {
    inner = false;
  }
}

/** Giant Killer: a Large or bigger creature within 5 ft attacks the hunter, who strikes back with the reaction.
 *  A player is asked (the answer runs `use` with 'hunters-prey'); the AI and NPCs strike at once.
 *  shortcut: the hook runs before the attacker's roll, so an AI ranger's counter is logged before the attack it answers. */
function giantKiller(x: AttackInfo) {
  const { ctx, att, tgt } = x;
  if (inner || preyOf(tgt) !== 'giant-killer' || sizeSq(ctx.state, x.atok) < 2 || x.dist > adjFt(ctx.state) || !hostile(att, tgt)) return;
  if (isOut(tgt) || INCAP.some(k => has(tgt, k)) || has(att, 'dead')) return;
  const eco = ctx.state.combat?.economy[tgt.id];
  if (eco && !eco.reaction) return;
  if (asks(ctx, tgt)) {
    if (offerReaction(ctx, tgt, 'hunters-prey', att)) ctx.log('act', msg('log.ranger.giantKillerWait', { name: name(tgt) }));
    return;
  }
  const me = tokenOfChar(ctx.state, tgt.id);
  if (!me) return;
  const r = strikeBack(ctx, tgt, me, x.atok);
  if (!isRefusal(r) && eco) eco.reaction = false;
}

/** A weapon attack at a creature: a weapon that reaches it, else one with the range. */
function strikeBack(ctx: Ctx, c: Character, me: Token, t: Token): Result {
  const d = gap(ctx.state, me, t);
  const ws = weaponsOf(c);
  const w = ws.find(w => weaponInfo(w).reach >= d) || ws.find(w => (weaponInfo(w).range?.[1] || 0) >= d);
  if (!w) return refuse('err.pickTarget');
  inner = true;
  try {
    return weaponAttack(ctx, c, me, w, t);
  } finally {
    inner = false;
  }
}

export function hit(x: HitInfo) {
  const { att, a, tgt, ctx } = x;
  extraOnHit(x);
  if (a.spell) return;
  // Colossus Slayer: +1d8 once a turn against a creature below its maximum
  if (preyOf(att) === 'colossus-slayer' && tgt.sheet.hp.cur < tgt.sheet.hp.max) {
    const st = stamp(ctx.state);
    if (st < 0 || att.resources?._colossus !== st) {
      x.extra('+1d8', 'ranger colossus slayer');
      res(att)._colossus = st;
    }
  }
  const style = styleOf(att);
  const w = sheetWeapon(att, a);
  // Dueling: +2 damage with a one-handed melee weapon and no off-hand weapon
  if (style === 'dueling' && a.melee && w && !TWO_HANDED.test(w.name) && !att.sheet.attacks.some(offHand)) x.extra('+2', 'ranger dueling');
  // Two-Weapon Fighting: the ability modifier counts for the off-hand attack's damage
  if (style === 'two-weapon' && a.offHand) {
    const s = att.sheet.abilities, m = mod(a.finesse ? Math.max(s.str, s.dex) : a.melee ? s.str : s.dex);
    if (m > 0) x.extra(`+${m}`, 'ranger two-weapon');
  }
}

/** Any attack roll's hit (spell attacks too): Favored Foe; Foe Slayer onto the damage when the roll didn't need it. */
function extraOnHit(x: HitInfo) {
  favoredFoeHit(x);
  const w = slayer(x);
  if (w > 0) {
    res(x.att)._slayer = stamp(x.ctx.state);
    x.extra(`+${w}`, 'ranger foe slayer');
  }
}

/* ----------------------------------------------------------- companion */

const companionId = (c: Character) => `${c.id}-companion`;
const ownerOf = (s: GameState, b: Character) => (b.id.endsWith('-companion') ? s.characters[b.id.slice(0, -'-companion'.length)] : undefined);

/** The ranger's companion, alive and on the map, or why it can't act. */
function beast(ctx: Ctx, c: Character): { b: Character; t: Token } | string {
  const b = ctx.state.characters[companionId(c)];
  const t = b && tokenOfChar(ctx.state, b.id);
  if (!b || !t || has(b, 'dead')) return refuse('err.ranger.noCompanion');
  if (isOut(b) || INCAP.some(k => has(b, k))) return refuse('err.ranger.companionOut', { name: name(b) });
  return { b, t };
}

/** The creature or square picked: a token id in `targets`, else the square `at`. */
function picked(ctx: Ctx, targets: Token[], at?: [number, number]): { tok?: Token; at?: [number, number] } {
  if (targets[0]) return { tok: targets[0], at: [targets[0].x, targets[0].y] };
  if (!at) return {};
  const [x, y] = at;
  const tok = bodies(ctx.state).find(o => x >= o.t.x && x < o.t.x + o.t.size && y >= o.t.y && y < o.t.y + o.t.size)?.t;
  return { tok, at };
}

/** Feet the companion may still move this turn (its own budget, kept per ranger turn); unlimited out of a fight. */
function moveLeft(ctx: Ctx, b: Character) {
  const s = ctx.state;
  if (!s.combat) return Infinity;
  const st = stamp(s), r = b.resources || {};
  return speedOf(b) * (has(b, 'dashing') ? 2 : 1) - (r._mvAt === st ? r._mv || 0 : 0);
}
function spendMove(ctx: Ctx, b: Character, feet: number) {
  if (!ctx.state.combat) return;
  const st = stamp(ctx.state), r = res(b);
  r._mv = (r._mvAt === st ? r._mv || 0 : 0) + feet;
  r._mvAt = st;
}

/** Walks the companion to a square within its movement. */
function moveBeast(ctx: Ctx, b: Character, t: Token, x: number, y: number): Result {
  const s = ctx.state;
  if (x === t.x && y === t.y) return;
  if (!freeAt(s, x, y, t.size, t.id)) return refuse('err.blocked');
  const path = route(s, t, x, y);
  if (!path) return refuse('err.blocked');
  const feet = pathFeet(path, ftPer(s)), left = moveLeft(ctx, b);
  if (feet > left + 0.01) return refuse('err.ranger.companionTooFar', { name: name(b), ft: Math.max(0, left) });
  spendMove(ctx, b, feet);
  walk(ctx, t, x, y, false, path);
}

/** Command: Attack. The companion runs into reach (within its movement) and uses its best attack; with Bestial
 *  Fury it attacks twice. shortcut: the second attack goes at the same creature (none when it fell). */
function beastAttack(ctx: Ctx, c: Character, b: Character, t: Token, foe: Token): Result {
  const r = beastStrike(ctx, b, t, foe);
  if (isRefusal(r)) return r;
  res(b)._atkAt = stamp(ctx.state);
  const fc = charOfToken(ctx.state, foe.id);
  if (!hasFeature(c, 'bestial-fury') || !fc || has(fc, 'dead')) return r;
  const r2 = beastStrike(ctx, b, t, foe);
  return isRefusal(r2) ? r : { data: { ...(r as { data: object }).data, second: (r2 as { data?: unknown })?.data } };
}

function beastStrike(ctx: Ctx, b: Character, t: Token, foe: Token): Result {
  const s = ctx.state;
  const fc = charOfToken(s, foe.id);
  if (!fc || foe.id === t.id) return refuse('err.pickTarget');
  if (has(fc, 'dead')) return refuse('err.alreadyDead', { name: name(fc) });
  const w = b.sheet.attacks.slice().sort((p, q) => avgDice(splitDmg(q.damage).expr) - avgDice(splitDmg(p.damage).expr))[0];
  if (!w) return refuse('err.pickTarget');
  const reach = weaponInfo(w).reach || adjFt(s);
  if (gap(s, t, foe) > reach) {
    const left = moveLeft(ctx, b);
    const to = reachable(scene(s), t, t.size, Number.isFinite(left) ? left : undefined)
      .filter(p => freeAt(s, p.x, p.y, t.size, t.id) && gap(s, { x: p.x, y: p.y, size: t.size }, foe) <= reach)
      .sort((p, q) => p.steps - q.steps)[0];
    if (!to) return refuse('err.cantReach', { name: name(fc), ft: Math.max(0, Math.floor(Number.isFinite(left) ? left : 0)) });
    const path = to.path();
    spendMove(ctx, b, pathFeet(path, ftPer(s)));
    walk(ctx, t, to.x, to.y, false, path);
  }
  return weaponAttack(ctx, b, t, w, foe);
}

/** Ranger's Companion: a new beast (full HP), or the living one brought up to date and to the ranger's side. */
function callCompanion(ctx: Ctx, c: Character, me: Token): Result {
  const s = ctx.state, who = name(c);
  if (s.combat) return refuse('err.ranger.companionFight');
  const kind = pick(c, 'rangers-companion') || COMPANIONS[0].id;
  const level = clsLevel(c, 'ranger'), id = companionId(c);
  const fresh = companionSheet(kind, level);
  const old = s.characters[id];
  const keep = !!old && !has(old, 'dead') && old.sheet.name === fresh.name;
  if (keep) {
    // level-ups: new AC, attacks, maximum HP; the damage it has taken stays
    const lost = old.sheet.hp.max - old.sheet.hp.cur;
    Object.assign(old.sheet, { ac: fresh.ac, attacks: fresh.attacks, skills: fresh.skills, hp: { ...old.sheet.hp, max: fresh.hp.max, cur: Math.max(0, fresh.hp.max - lost) } });
    Object.assign(old, { player: c.player, ai: c.ai, side: c.side });
  } else {
    if (old) {
      const t = tokenOfChar(s, id);
      if (t) delete scene(s).tokens[t.id];
    }
    s.characters[id] = { id, kind: 'npc', side: c.side, sheet: fresh, conditions: [], player: c.player, ai: c.ai };
  }
  const b = s.characters[id];
  if (!tokenOfChar(s, id)) {
    const g = scene(s).grid;
    let spot: [number, number] | undefined;
    const k = cellsFor(s, 1); // a medium companion: 1 square, 5 x 5 cells on fine scenes
    for (let r = k; r <= 2 * k && !spot; r++)
      for (let dy = -r; dy <= r + me.size - 1 && !spot; dy++)
        for (let dx = -r; dx <= r + me.size - 1 && !spot; dx++) {
          const x = me.x + dx, y = me.y + dy;
          if (x >= 0 && y >= 0 && x < g.cols && y < g.rows && freeAt(s, x, y, k)) spot = [x, y];
        }
    if (!spot) return refuse('err.ranger.companionNoRoom');
    const tid = newId('t');
    scene(s).tokens[tid] = { id: tid, charId: id, x: spot[0], y: spot[1], size: k };
  }
  ctx.log('act', msg(keep ? 'log.ranger.companionCalled' : 'log.ranger.companionNew', { name: name(b) }), { who });
  return { data: { companion: id, name: name(b), hp: b.sheet.hp.cur } };
}

/* ----------------------------------------------------------- hunter's multiattack */

/** Volley: a ranged attack at every foe within 10 ft of a point in range. Whirlwind Attack: a melee attack at
 *  every foe within reach. One roll each, with the sheet's first ranged / melee weapon.
 *  shortcut: "any number of creatures" = every hostile one (allies are spared); no ammunition count. */
function manyAttacks(ctx: Ctx, c: Character, me: Token, volley: boolean, at?: [number, number]): Result {
  const s = ctx.state, fp = ftPer(s), ws = weaponsOf(c);
  const w = volley ? ws.find(x => !weaponInfo(x).reach && !!weaponInfo(x).range) : ws.find(x => weaponInfo(x).reach > 0 && !/unarmed/i.test(x.name)) || ws.find(x => weaponInfo(x).reach > 0);
  if (!w) return refuse(volley ? 'err.ranger.noRanged' : 'err.ranger.noMelee');
  const wi = weaponInfo(w);
  let near: (t: Token) => boolean;
  if (volley) {
    if (!at) return refuse('err.ranger.companionWhere');
    const pt = { x: at[0], y: at[1], size: 1 }, d = gap(s, me, pt), far = wi.range![1];
    if (d > far) return refuse('err.ranger.volleyFar', { d, what: w.name, ft: far });
    near = t => gap(s, pt, t) <= 2 * fp;
  } else near = t => gap(s, me, t) <= Math.max(wi.reach, fp);
  const foes = bodies(s).filter(b => b.c.id !== c.id && hostile(c, b.c) && !has(b.c, 'dead') && near(b.t)).map(b => b.t);
  if (!foes.length) return refuse('err.ranger.noFoes');
  const done: unknown[] = [];
  let first: Result | undefined;
  inner = true;
  try {
    for (const t of foes) {
      const r = weaponAttack(ctx, c, me, w, t);
      if (isRefusal(r)) first ??= r;
      else done.push((r as { data?: unknown })?.data);
    }
  } finally {
    inner = false;
  }
  if (!done.length) return first;
  ctx.log('act', msg(volley ? 'log.ranger.volley' : 'log.ranger.whirlwind', { n: done.length }), { who: name(c) });
  return { data: { weapon: w.name, attacks: done } };
}

/* ----------------------------------------------------------- features */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const s = ctx.state, who = name(c);
  switch (f.id) {
    case 'primeval-awareness': {
      const lvl = slotFor(c, 1);
      if (!lvl) return refuse('err.noSlot');
      res(c)[`slot${lvl}`] = used(c, `slot${lvl}`) + 1;
      // shortcut: "within a mile" = everyone on the active scene, hidden tokens too
      const kinds = ['aberrations', 'celestials', 'dragons', 'elementals', 'fey', 'fiends', 'undead'];
      const found = kinds.filter(k => bodies(s).some(b => b.c.id !== c.id && !has(b.c, 'dead') && isOfType(s, b.c, k)));
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.ranger.primeval', { min: lvl }), { who });
      ctx.log('sys', found.length ? msg('log.ranger.primevalDm', { name: who, _types: found.map(k => `enemy.${k}`).join(',') }) : msg('log.ranger.primevalNone', { name: who }), { secret: true });
      return { data: { minutes: lvl, slot: lvl } };
    }
    case 'hunters-prey': // Giant Killer, answered "yes" (server/rules/classes.ts answerFeature)
      if (preyOf(c) !== 'giant-killer' || !targets[0]) return refuse('err.featPassive', { name: f.name });
      return strikeBack(ctx, c, me, targets[0]);
    case 'horde-breaker': {
      if (preyOf(c) !== 'horde-breaker') return refuse('err.ranger.preyNotPicked', { name: f.name });
      const st = stamp(s), r = c.resources || {};
      if (r._hbAt !== st || r._hbW === undefined) return refuse('err.ranger.hordeFirst');
      if (r._hbUsed === st) return refuse('err.ranger.hordeUsed');
      const t = picked(ctx, targets, opts.at).tok;
      if (!t || !charOfToken(s, t.id)) return refuse('err.pickTarget');
      if (t.id === me.id) return refuse('err.attackSelf');
      if (t.x === r._hbX && t.y === r._hbY) return refuse('err.ranger.hordeOther');
      if (gap(s, t, { x: r._hbX ?? 0, y: r._hbY ?? 0, size: r._hbS || 1 }) > adjFt(s)) return refuse('err.ranger.hordeNear');
      const w = weaponsOf(c)[r._hbW];
      if (!w) return refuse('err.ranger.hordeFirst');
      inner = true;
      let out: Result;
      try {
        out = weaponAttack(ctx, c, me, w, t);
      } finally {
        inner = false;
      }
      if (!isRefusal(out)) res(c)._hbUsed = st;
      return out;
    }
    case 'rangers-companion':
      return callCompanion(ctx, c, me);
    case 'command-attack':
    case 'command-dash':
    case 'command-disengage':
    case 'command-dodge':
    case 'command-help':
    case 'companion-move':
    case 'training-dash':
    case 'training-disengage':
    case 'training-dodge':
    case 'training-help': {
      const bt = beast(ctx, c);
      if (isRefusal(bt)) return bt;
      const { b, t } = bt;
      const p = picked(ctx, targets, opts.at);
      // Exceptional Training: a bonus-action command only on a turn the companion doesn't attack
      const trained = f.id.startsWith('training-'), cmd = trained ? `command-${f.id.slice(9)}` : f.id;
      const st = stamp(s), br = b.resources || {};
      if (s.combat && trained && br._atkAt === st) return refuse('err.ranger.beastAttacked', { name: name(b) });
      if (s.combat && cmd === 'command-attack' && br._trainAt === st) return refuse('err.ranger.beastTrained', { name: name(b) });
      let out: Result;
      if (cmd === 'command-attack') {
        if (!p.tok) return refuse('err.pickTarget');
        return beastAttack(ctx, c, b, t, p.tok);
      }
      if (cmd === 'command-help') {
        if (!p.tok) return refuse('err.pickAlly');
        out = common(ctx, b, t, 'help', [p.tok]);
      } else {
        if (cmd === 'companion-move' && !p.at) return refuse('err.ranger.companionWhere');
        if (cmd !== 'companion-move') {
          const r = common(ctx, b, t, cmd.slice(8), []); // dash / disengage / dodge
          if (isRefusal(r)) return r;
        }
        if (p.at && cmd !== 'command-dodge') {
          const m = moveBeast(ctx, b, t, p.at[0], p.at[1]);
          if (isRefusal(m)) return m;
        }
        out = { data: { done: f.id, companion: name(b), at: [t.x, t.y] } };
      }
      if (!isRefusal(out) && trained) res(b)._trainAt = st;
      return out;
    }
    case 'hide-in-plain-sight': {
      if (s.combat) return refuse('err.ranger.hipFight');
      addCond(c, 'camouflaged');
      Object.assign(res(c), { _hipX: me.x, _hipY: me.y });
      ctx.log('act', msg('log.ranger.camouflage'), { who });
      return { data: { camouflaged: true, stealthBonus: 10 } };
    }
    case 'volley':
    case 'whirlwind-attack':
      return manyAttacks(ctx, c, me, f.id === 'volley', opts.at);
    case 'vanish':
      return common(ctx, c, me, 'hide', targets);
    case 'superior-uncanny-dodge':
      return dodgeBack(ctx, c);
    case 'favored-foe': {
      if (!favoredFoe(c)) return refuse('err.featPassive', { name: f.name });
      if (has(c, 'foe-ready')) {
        dropConds(c, k => k === 'foe-ready');
        ctx.log('act', msg('log.ranger.foeOff'), { who });
        return { data: { ready: false } };
      }
      addCond(c, 'foe-ready');
      ctx.log('act', msg('log.ranger.foeOn'), { who });
      return { data: { ready: true } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** The companion acts on the ranger's turn: it leaves the initiative order (its commands come from the ranger's
 *  bar), and Dodge ends when the ranger's next turn starts. A companion whose own turn comes up first may only move. */
export function turnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, cb = s.combat;
  if (!cb) return;
  if (hasFeature(c, 'rangers-companion')) {
    const b = s.characters[companionId(c)];
    if (!b) return;
    dropConds(b, x => x === 'dodging');
    const t = tokenOfChar(s, b.id);
    if (t && cb.order.some(o => o.tokenId === t.id)) {
      const cur = cb.order[cb.turn]?.tokenId;
      cb.order = cb.order.filter(o => o.tokenId !== t.id);
      cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
    }
    return;
  }
  const owner = ownerOf(s, c);
  if (owner && !isOut(owner) && !has(owner, 'dead') && tokenOfChar(s, owner.id)) {
    const eco = cb.economy[c.id];
    if (eco) Object.assign(eco, { action: false, bonus: false });
  }
}

/** Dash and Disengage of the companion last the ranger's turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  if (!hasFeature(c, 'rangers-companion')) return;
  const b = ctx.state.characters[companionId(c)];
  if (b) dropConds(b, x => x === 'dashing' || x === 'disengaged');
}

/** A long rest heals the companion too (it isn't a PC, so the engine's rest skips it). */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  if (kind !== 'long' || !hasFeature(c, 'rangers-companion')) return;
  const b = ctx.state.characters[companionId(c)];
  if (!b || has(b, 'dead')) return;
  b.sheet.hp.cur = b.sheet.hp.max;
  b.resources = {};
}
