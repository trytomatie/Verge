// Class behaviour hooks: the engine calls these instead of knowing any class. Each class has a module in
// server/rules/classes/<id>.ts exporting any of the hooks below (as `function` declarations: the modules
// import the engine back, and hoisted functions are safe in that import cycle). The data side is in
// shared/classes/<id>.ts. Guide: docs/classes.md.
//
// Every hook runs for EVERY creature (PCs, NPCs, monsters), in class order: check that the creature is
// yours first, with hasFeature(c, '<feature id>') (it also covers a feature named on an NPC sheet) or a
// condition you set (has(c, 'raging')).
import type { Ability, Character, Id, Token } from '../../shared/types.ts';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import type { SpellDef } from '../../shared/spells.ts';
import { FEATURES, type Feature } from '../../shared/classes/index.ts';
import { FEAT_ACTIONS } from '../../shared/feats.ts';
import { CLASS_IDS, type ClassId, type Recovery } from '../../shared/classes/types.ts';
import { used } from '../../shared/hotbar.ts';
import { resisted } from '../../shared/statblock.ts';
import { newId, tokenOfChar, type Ctx, type Result } from '../table.ts';
import type { AttackSpec, Hit } from './core.ts';
import * as artificer from './classes/artificer.ts';
import * as barbarian from './classes/barbarian.ts';
import * as bard from './classes/bard.ts';
import * as cleric from './classes/cleric.ts';
import * as druid from './classes/druid.ts';
import * as fighter from './classes/fighter.ts';
import * as monk from './classes/monk.ts';
import * as paladin from './classes/paladin.ts';
import * as ranger from './classes/ranger.ts';
import * as rogue from './classes/rogue.ts';
import * as sorcerer from './classes/sorcerer.ts';
import * as warlock from './classes/warlock.ts';
import * as wizard from './classes/wizard.ts';
import * as feats from './feats.ts';
import * as items from './items.ts';
import * as spellConds from './spell-conds.ts';
import * as cheer from './cheer.ts';
import * as races from './races.ts';
import * as bactions from './bactions.ts';

/** What `use` passes on besides the targets (the rest of the `use` action). */
export interface UseOpts {
  at?: [number, number];
  dir?: string;
  item?: string;
}

/** An attack about to be rolled: add advantage reasons, to-hit dice, or lower the crit range. */
export interface AttackInfo {
  ctx: Ctx;
  att: Character;
  atok: Token;
  tgt: Character;
  ttok: Token;
  a: AttackSpec;
  dist: number; // feet between them
  helpless: boolean; // target down, asleep or paralyzed
  adv(d: 1 | -1, why: string): void; // why: a key `why.<why>` (shown in the log line)
  cancel(why: string, all?: boolean): void; // takes back one reason of that name (all: every one): Sharpshooter vs long range
  bonus: string; // extra to-hit terms, e.g. '+1d4'
  critOn: number; // lowest natural d20 that crits (20; Improved Critical 19)
  critHit?: boolean; // every hit is a crit (Assassinate against a surprised creature)
  noAdv?: boolean; // no reason for advantage counts, whoever adds it (Elusive); disadvantage still does
  opportunity?: boolean; // an opportunity attack (server/rules/opportunity.ts): Eagle totem, Sentinel...
}

/** An attack that hit: add damage (Sneak Attack, Rage, Divine Smite) before it is rolled. */
export interface HitInfo extends AttackInfo {
  advantage: number; // +1, 0, -1 as rolled
  crit: boolean;
  extra(expr: string, label: string): void; // '+1d6', label: a key `extra.<label>` (shown in the log line)
  typed?(expr: string, type: string, label: string): void; // more dice of their own damage type, resisted apart (Elemental Weapon)
  reroll: number; // damage dice showing this or less are rerolled once (Great Weapon Fighting: 2)
}

/** An attack is decided and logged, its damage not applied yet: riders and reactions (Riposte, Parry,
 *  maneuvers). `out` may be changed (less damage); `total` is the final attack roll. */
export interface AttackedInfo extends RolledInfo {
  hit: boolean;
  crit: boolean;
  out: Hit;
}

/** An attack roll was rolled, hit or miss not decided yet: a reaction to the number may change `total`
 *  (Bardic Inspiration, Cutting Words) or `ac` (Combat Inspiration). Roll and log your own dice. A natural
 *  1 still misses and a crit still hits. */
export interface RolledInfo extends AttackInfo {
  nat: number;
  total: number;
  ac: number;
}

/** A saving throw, ability check or initiative roll ('init', key and ability 'dex') about to be rolled. */
export interface RollInfo {
  ctx: Ctx;
  c: Character;
  kind: 'save' | 'check' | 'init';
  key: string; // ability for saves, skill or ability key for checks
  ability: Ability;
  adv(d: 1 | -1, why: string): void;
  bonus: string; // extra terms, e.g. '+1d4' or '+1'
  against?: string[]; // a save: the conditions a failure brings, when the caller knows them (spell saves: 'charmed', 'frightened')
  min?: number; // checks: a lower natural d20 counts as this (Reliable Talent: 10); core.ts checkRoll applies it
  reroll1?: string; // checks and initiative: a natural 1 is rolled again, this log key says why (Lucky); core.ts checkRoll
  spell?: string; // a save against this spell (or 'item:<key>'), when the caller knows it
  by?: Id; // the creature behind the save, when the caller knows it
}

/** A saving throw failed against a DC the caller knew (core.ts saveRoll with `dc`): return the new total.
 *  `again()` rolls the same save once more (same bonuses, logged): Indomitable. */
export interface SavedInfo {
  ctx: Ctx;
  c: Character;
  ab: Ability;
  total: number;
  dc: number;
  again(): number;
  nat(): number; // the natural d20 of the latest roll (Bountiful Luck: a 1)
  spell?: string; // as in RollInfo
  by?: Id;
}

/** Damage from an effect that allowed a saving throw (spells.ts saves), after the save: return the new
 *  amount. `rolled` = the full damage, `half` = a success takes half. Evasion (rogue; a monk can reuse it). */
export interface SaveDamageInfo {
  ctx: Ctx;
  c: Character;
  ab: Ability;
  saved: boolean;
  half: boolean;
  rolled: number;
  amount: number;
}

/** Damage about to be taken (after the roll, before temp HP): return the new amount. */
export interface DamageInfo {
  ctx: Ctx;
  c: Character;
  amount: number;
  type?: string;
  crit?: boolean;
  spell?: boolean; // spell damage (Hit.spell): a cast, a lasting effect's tick, a hit held for a reaction
  resisted?: boolean; // a module already halved this damage (set by `resist`)
}

/** "Drop to 1 HP instead" features (Relentless Rage, Relentless Endurance) work inside `damaged`, before core.ts applies the
 *  sheet's resistances: `taken` is what a hook's amount `n` really costs, `leaving(want)` the amount that costs `want`.
 *  shortcut: with a vulnerability the rounding may cost one less; Elemental Adept's ignored resistance isn't counted. */
export function sheetCost(x: DamageInfo) {
  const ty = String(x.type || '').toLowerCase(), sh = x.c.sheet;
  const halves = !!ty && !!sh.resist?.includes(ty), doubles = !!ty && !!sh.vulnerable?.includes(ty);
  return {
    taken: (n: number) => resisted(sh, n, ty),
    leaving: (want: number) => (halves ? want * 2 : doubles ? Math.floor(want / 2) : want),
  };
}

/** Resistance from a class feature: half the damage, unless another module already halved it or the sheet
 *  resists the type (core.ts applies that after the hooks). Resistances don't stack. */
export function resist(x: DamageInfo, n = x.amount): number {
  const ty = String(x.type || '').toLowerCase();
  if (x.resisted || (ty && (x.c.sheet.resist?.includes(ty) || x.c.sheet.immune?.includes(ty)))) return n;
  x.resisted = true;
  return Math.floor(n / 2);
}

/** A spell that was just cast (server/rules/spells.ts castSpell): Arcane Ward, Grim Harvest. */
export interface CastInfo {
  ctx: Ctx;
  c: Character;
  key: string; // spell key (shared/spells)
  slot: number; // slot level spent (0: cantrip; a ritual: the spell's level)
  killed: Id[]; // creatures that died from it
}

/** A spell about to be cast, before its slot is spent (castSpell): refuse with a string, or put a changed
 *  copy of the spell in `sp` for this cast only (Metamagic: range, duration, targets). */
export interface CastingInfo {
  ctx: Ctx;
  c: Character;
  me: Token;
  key: string;
  sp: SpellDef;
  targets: Token[];
  slot?: number; // the asked slot level (unset: the lowest free one)
  meta: unknown; // cast options sent with `use` (Metamagic ids), unchecked
  fromItem?: boolean; // a magic item's spell (a potion, a wand), not the creature's own casting
}

/** Saving throws against the caster's own spell are about to be rolled: `spare` a creature to have it
 *  succeed without rolling, `unharmed` = no damage even where a success takes half (Sculpt Spells). */
export interface SpareInfo {
  ctx: Ctx;
  c: Character;
  key: string;
  slot: number;
  chars: Character[];
  spare(id: Id, unharmed: boolean): void;
}

export interface ClassModule {
  /** Runs a feature of this class (or its subclasses) from the bar (`use` with action `feat:<id>`). The
   *  caller checked uses, turn and economy, walked into range (rangeFt 5 for 'token' features) and spends
   *  the action after; spend uses with spendUse. Refuse with refuse(key, params) (nothing is changed then);
   *  end with `return refuse('err.featPassive', { name: f.name })` for features without an action. */
  use?(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result;
  attack?(x: AttackInfo): void;
  hit?(x: HitInfo): void;
  rolled?(x: RolledInfo): void;
  attacked?(x: AttackedInfo): void;
  roll?(x: RollInfo): void;
  damaged?(x: DamageInfo): number;
  saveDamage?(x: SaveDamageInfo): number;
  saved?(x: SavedInfo): number; // a save failed against a known DC: return the new total (Indomitable)
  turnStart?(ctx: Ctx, c: Character): void;
  turnEnd?(ctx: Ctx, c: Character): void;
  rest?(ctx: Ctx, c: Character, kind: Recovery): void; // after the engine's own rest handling
  cast?(x: CastInfo): void;
  spare?(x: SpareInfo): void;
  casting?(x: CastingInfo): string | void;
  entry?(ctx: Ctx, c: Character, e: HotbarEntry, a: { meta?: unknown }): void; // a bar entry about to be used: change it for this use (Quickened: cost, Distant: range)
  attacks?(c: Character): number; // weapon attacks per Attack action (Extra Attack: 2; the engine takes the highest, default 1)
  keepFocus?(ctx: Ctx, c: Character, key: string): boolean; // damage would ask for a concentration save on spell `key`: true keeps it without one (Focused Conjuration)
  immune?(c: Character, cond: string, ctx?: Ctx): boolean; // core addCond: true = `cond` doesn't land on `c` (Mindless Rage, Aura of Courage); no ctx when the caller has none
}

export const MODULES: Record<ClassId, ClassModule> = { barbarian, bard, cleric, druid, fighter, monk, paladin, ranger, rogue, sorcerer, warlock, wizard, artificer };
const all = (): ClassModule[] => [...CLASS_IDS.map(id => MODULES[id]), bactions as ClassModule, feats, races as ClassModule, items as ClassModule, spellConds as ClassModule, cheer as ClassModule]; // races: racial traits (server/rules/races.ts) // cheer: Twitch chat's +1d4 (server/rules/cheer.ts) // spell conditions last (server/rules/spell-conds.ts) // feats (server/rules/feats.ts) after the classes, then magic items (server/rules/items.ts)

/** Counts uses of a feature (Character.resources[f.id]). */
export function spendUse(c: Character, f: Feature, n = 1) {
  if (f.max) (c.resources ??= {})[f.id] = used(c, f.id) + n;
}

/** The engine's side: run a hook of every class module. */
export const hooks = {
  attack: (x: AttackInfo) => all().forEach(m => m.attack?.(x)),
  hit: (x: HitInfo) => all().forEach(m => m.hit?.(x)),
  rolled: (x: RolledInfo) => all().forEach(m => m.rolled?.(x)),
  attacked: (x: AttackedInfo) => all().forEach(m => m.attacked?.(x)),
  roll: (x: RollInfo) => all().forEach(m => m.roll?.(x)),
  /** One info object for every module, so `resisted` set by one (Rage) stops another halving again (resistances don't stack). */
  damaged: (x: DamageInfo) => {
    const o = { ...x };
    for (const m of all()) if (m.damaged) o.amount = m.damaged(o);
    return o.amount;
  },
  saveDamage: (x: SaveDamageInfo) => all().reduce((n, m) => (m.saveDamage ? m.saveDamage({ ...x, amount: n }) : n), x.amount),
  /** A failed save with a known DC: each module may change the total while it still fails. */
  saved: (x: SavedInfo) => all().reduce((n, m) => (m.saved && n < x.dc ? m.saved({ ...x, total: n }) : n), x.total),
  turnStart: (ctx: Ctx, c: Character) => all().forEach(m => m.turnStart?.(ctx, c)),
  turnEnd: (ctx: Ctx, c: Character) => all().forEach(m => m.turnEnd?.(ctx, c)),
  rest: (ctx: Ctx, c: Character, kind: Recovery) => all().forEach(m => m.rest?.(ctx, c, kind)),
  cast: (x: CastInfo) => all().forEach(m => m.cast?.(x)),
  casting: (x: CastingInfo) => all().map(m => m.casting?.(x)).find(r => typeof r === 'string'),
  entry: (ctx: Ctx, c: Character, e: HotbarEntry, a: { meta?: unknown }) => all().forEach(m => m.entry?.(ctx, c, e, a)),
  /** Weapon attacks per Attack action (combat.ts use: the first spends the action, the rest go free). */
  attacks: (c: Character) => Math.max(1, ...all().map(m => m.attacks?.(c) ?? 1)),
  /** Concentration survives damage without a save (spells.ts, before the CON save). */
  keepFocus: (ctx: Ctx, c: Character, key: string) => all().some(m => m.keepFocus?.(ctx, c, key)),
  /** A condition can't land on the creature (core.ts addCond). */
  immune: (c: Character, cond: string, ctx?: Ctx) => all().some(m => m.immune?.(c, cond, ctx)),
  /** Creature id -> unharmed, for the creatures spared from this spell's saves. */
  spare: (x: Omit<SpareInfo, 'spare'>) => {
    const out = new Map<Id, boolean>();
    all().forEach(m => m.spare?.({ ...x, spare: (id, unharmed) => void out.set(id, unharmed || !!out.get(id)) }));
    return out;
  },
};

/* --------------------------------------------------------------- reactions */
// One mechanism for spells and classes: Character.ask (the player's "Use it?" prompt, answered with the
// `react` action, server/rules/spells.ts). A class offers a reaction from any hook with offerReaction; a
// yes runs the feature's `use` with the triggering creature as the target and spends the reaction. Feats'
// reaction entries (shared/feats.ts FEAT_ACTIONS: Sentinel, Mage Slayer...) go the same way to feats.ts `use`.

/** A class feature or a feat's bar entry by id. */
const featureOf = (id: string): Feature | undefined => FEATURES.find(x => x.id === id) || (FEAT_ACTIONS.find(x => x.id === id) as unknown as Feature | undefined);

/** Offers `featureId` as a reaction to `c` (who was hit / attacked by `by`). Returns false when it can't
 *  (already asked, reaction spent). NPCs and the AI don't get asked: decide for them in the hook. */
export function offerReaction(ctx: Ctx, c: Character, featureId: string, by: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  const free = featureOf(featureId)?.cost === 'free'; // offered, but takes no reaction (Portent)
  if (c.ask || (eco && !eco.reaction && !free)) return false;
  c.ask = { id: newId('r'), spell: '', feature: featureId, by: by.id, byName: by.sheet.name };
  return true;
}

/** The player said yes to a class (or feat) reaction (called from the `react` answer). */
export function answerFeature(ctx: Ctx, c: Character, featureId: string, by: Id) {
  const f = featureOf(featureId);
  const me = tokenOfChar(ctx.state, c.id), them = tokenOfChar(ctx.state, by);
  const use = !f ? undefined : FEATURES.includes(f) ? MODULES[f.cls].use : feats.use;
  if (!f || !me || !use) return;
  const r = use(ctx, c, me, f, them ? [them] : [], {});
  const eco = ctx.state.combat?.economy[c.id];
  if (typeof r !== 'string' && eco && f.cost !== 'free') eco.reaction = false;
}
