// Shared pieces of the rules engine: distances, damage and healing, attack rolls, saves, area templates,
// barks, and the event buffer that keeps refused actions silent.
import type { GameEvent } from '../../shared/protocol.ts';
import type { Ability, Character, Economy, GameState, Id, Token } from '../../shared/types.ts';
import { turnInfo } from '../../shared/hotbar.ts';
import { SKILLS, acOf, checkBonus, dashesOf, moveSpeed, saveBonus, speedOf } from '../../shared/spells.ts';
import { exhaustionOf } from '../../shared/classes/barbarian.ts';
import { msg } from '../../shared/i18n/index.ts';
import { findPath, isBlocked, moveCost, segmentClear, type Sq } from '../../shared/collision.ts';
import { roll, type RollResult } from '../dice.ts';
import { coverOf, sees } from '../../shared/vision.ts';
import { markDown, newId, refuse, sayMs, scene, tokenOfChar, type Ctx, type Handler } from '../table.ts';
import { hooks, type AttackInfo, type HitInfo, type RolledInfo, type RollInfo } from './classes.ts';
import { resisted } from '../../shared/statblock.ts';
import { giveAway } from '../sight.ts';
import { adeptIgnores } from './feats.ts';
import { boxFeet, cellFeet, isFine, nearFt, sizeCells, cellsToSquares } from '../../shared/grid.ts';
import { flies, flyScene } from '../../shared/monster-actions.ts';

/** Events are held back until the handler succeeds: a refusal halfway through must not animate anything. table.ts act()
 *  does the same for every action; this one still matters when a handler calls another (placeToken -> joinFight)
 *  and carries on after that one refused. */
export const buffered = (h: Handler): Handler => (ctx, a) => {
  const evs: GameEvent[] = [];
  const inner: Ctx = Object.assign(Object.create(ctx), { emit: (e: GameEvent) => void evs.push(e) });
  const r = h(inner, a);
  if (typeof r !== 'string') for (const e of evs) ctx.emit(e);
  return r;
};

export const name = (c: Character) => c.sheet.name;

/** Where spells plug into damage, conditions and attack rolls (set by server/rules/spells.ts). */
export const spellHooks: {
  damaged?: (ctx: Ctx, c: Character, n: number) => void; // concentration saves
  cond?: (ctx: Ctx, c: Character, cond: string) => void; // incapacitated: concentration ends
  hurt?: (ctx: Ctx, c: Character, by: Id) => void; // Hellish Rebuke
  hit?: (ctx: Ctx, att: Character, tgt: Character, total: number, ac: number) => 'miss' | 'ask' | undefined; // Shield
  marks?: (ctx: Ctx, att: Character, targetTok: Id, a: AttackSpec) => { expr: string; parts: { expr: string; type: string }[]; names: string[]; rider?: string; replace?: { expr: string; type: string } }; // Hex, smites
  reveal?: (ctx: Ctx, c: Character) => void; // attacking ends Invisibility (server/rules/spells.ts)
  block?: (ctx: Ctx, att: Character, atok: Token, tgt: Character, ttok: Token, a: AttackSpec) => boolean; // the attack is lost (Sanctuary, Mirror Image)
  rider?: (ctx: Ctx, h: Hit) => void; // a smite's rider after its hit landed (server/rules/spells.ts)
  timed?: (ctx: Ctx, c: Character, cond: string, t: NonNullable<Hit['timed']>) => void; // a condition for a short while
  zero?: (ctx: Ctx, c: Character) => boolean; // damage would drop it to 0 HP: true = it stays at 1 (Death Ward)
  moved?: (ctx: Ctx, t: Token, path: Sq[], willing?: boolean) => void; // a token walked or was pushed (willing false) along this path (zones: server/rules/zones.ts)
  absorb?: (ctx: Ctx, c: Character, n: number, type: string, by?: Id) => number; // elemental damage about to land: Absorb Elements may halve it
  fence?: (ctx: Ctx, t: Token, path: Sq[]) => Sq[]; // the part of a walk it may take (Antilife Shell keeps it out)
} = {};
/** The creature whose spell is resolving right now (Protection from Evil and Good asks what kind of creature a charm
 *  or fear comes from); set by server/rules/spells.ts around a cast. */
export const acting: { by?: Character } = {};
/** Feet per grid cell (5, or 1 on fine scenes): turns feet into cells for pushes and walks. */
export const ftPer = (s: GameState) => scene(s)?.grid.feet || 5;
/** "Next to you" / "within 5 ft" (shared/grid.ts nearFt): one square, or 5 ft on fine scenes. */
export const adjFt = (s: GameState) => nearFt(scene(s)?.grid);

/** Feet between two tokens (shared/grid.ts boxFeet): squares counted, diagonals as straight moves; on fine
 *  scenes the straight line between their edges. */
export function gap(s: GameState, a: Pick<Token, 'x' | 'y' | 'size'>, b: Pick<Token, 'x' | 'y' | 'size'>) {
  return boxFeet(a, b, ftPer(s));
}

/** A token's creature size in 5 ft squares (1 = medium, 2 = large...), whatever the scene's unit. */
export const sizeSq = (s: GameState, t: Pick<Token, 'size'>) => cellsToSquares(t.size, scene(s)?.grid);
/** Token cells for a creature size in 5 ft squares on the active scene. */
export const cellsFor = (s: GameState, squares: number) => sizeCells(squares, scene(s)?.grid);

/** Feet from a token to a cell (a spell's point, a teleport's landing): counted from its top-left square on
 *  5 ft squares (as always), from its edge on fine scenes. */
export function pointFt(s: GameState, me: Pick<Token, 'x' | 'y' | 'size'>, at: readonly [number, number]) {
  const f = ftPer(s);
  return isFine(scene(s)?.grid) ? boxFeet(me, { x: at[0], y: at[1], size: 1 }, f) : cellFeet(at[0] - me.x, at[1] - me.y, f);
}

/** Do they fight each other? Different sides (neutrals fight nobody), or, when both have a team (Character.team: a
 *  third faction), different teams whatever their sides. */
export const hostile = (a: Character, b: Character) =>
  a.team && b.team ? a.team !== b.team : a.side !== b.side && a.side !== 'neutral' && b.side !== 'neutral';
/** Where stat block rules plug in (set by server/rules/monster-actions.ts): Legendary Resistance on a failed save
 *  (true = it succeeds instead), a flyer knocked prone falls. */
export const monsterHooks: {
  resist?: (ctx: Ctx, c: Character, ab: Ability, against?: string[], from?: SaveFrom) => boolean;
  prone?: (ctx: Ctx, c: Character) => void;
} = {};
export const isOut = (c: Character) => c.conditions.includes('dead') || c.conditions.includes('down') || c.sheet.hp.cur <= 0;
export const has = (c: Character, cond: string) => c.conditions.includes(cond);
/** Puts a condition on `c` unless it is immune: its stat block's condition immunities or a class's `immune`
 *  hook (Mindless Rage, Aura of Courage). Pass `ctx` where you have it: auras and stat blocks need the state,
 *  and an immunity is logged. Returns whether `c` has the condition now. */
export function addCond(c: Character, cond: string, ctx?: Ctx): boolean {
  if (has(c, cond)) return true;
  const tpl = ctx && c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  if (tpl?.condImmune?.includes(cond) || hooks.immune(c, cond, ctx)) {
    ctx?.log('act', msg('log.condImmune', { name: name(c), _cond: `cond.${cond}` }));
    return false;
  }
  c.conditions.push(cond);
  if (cond === 'prone' && ctx) monsterHooks.prone?.(ctx, c);
  return true;
}
export const dropConds = (c: Character, f: (x: string) => boolean) => void (c.conditions = c.conditions.filter(x => !f(x)));

/** Tokens on the scene that are creatures. */
export function bodies(s: GameState): { t: Token; c: Character }[] {
  return Object.values(scene(s)?.tokens || {}).flatMap(t => (t.charId && s.characters[t.charId] ? [{ t, c: s.characters[t.charId] }] : []));
}

// Conditions that only mean something during a fight (cleared when it ends and on rests).
export const FIGHT_CONDS = ['dashing', 'dodging', 'disengaged', 'reckless', 'helped', 'hidden', 'raging', 'blessed', 'baned', 'outlined', 'inspired', 'shield of faith', 'asleep', 'restrained', 'paralyzed',
  'goaded', 'distracted', 'feinted', 'menaced', 'disarmed', 'evasive', 'eldritch-struck', 'stopped', 'cheered', 'surprised']; // goaded..evasive: Battle Master maneuvers, eldritch-struck: Eldritch Strike (fighter.ts), stopped: Sentinel (feats.ts), cheered: Twitch chat (cheer.ts), surprised: bactions.ts
export const isFightCond = (x: string) => FIGHT_CONDS.includes(x) || x.startsWith('mark:') || x.startsWith('dashing:');
/** One more Dash this turn: 'dashing', then 'dashing:2', 'dashing:3' (they stack: shared/spells.ts dashesOf). */
export function addDash(c: Character) {
  const n = dashesOf(c);
  if (!n) return void addCond(c, 'dashing');
  dropConds(c, x => x.startsWith('dashing:'));
  c.conditions.push(`dashing:${n + 1}`);
}
/** The end of a turn: Dash is over. */
export const isDash = (x: string) => x === 'dashing' || x.startsWith('dashing:');

/** Conditions that leave a creature unable to move or act (each brings incapacitated; the engine's plain
 *  incapacitated comes from Hypnotic Pattern and the like, which stop movement too). */
export const STUCK = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];
export const stuckBy = (c: Character) => STUCK.find(x => has(c, x));
/** Dodge counts (PHB: lost while incapacitated or at speed 0). */
export const dodges = (c: Character) => has(c, 'dodging') && !stuckBy(c) && speedOf(c) > 0;

/** Stands up from prone: in a fight it costs half the creature's speed (5e), refused when less is left or
 *  its speed is 0. Returns a refusal or undefined. */
export function standUp(ctx: Ctx, c: Character): string | undefined {
  if (!has(c, 'prone')) return refuse('err.notProne', { name: name(c) });
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) {
    const speed = speedOf(c), cost = speed / 2;
    if (!speed) return refuse('err.cantStandSpeed0', { name: name(c) }); // grappled, restrained...
    if (moveSpeed(c) - eco.moved < cost) return refuse('err.cantStand', { name: name(c), ft: cost });
    eco.moved += cost;
  }
  dropConds(c, x => x === 'prone');
  ctx.log('act', msg('log.stands'), { who: name(c) });
}

export const freshEconomy = (s: GameState): Economy => ({ action: true, bonus: true, reaction: true, moved: 0, creative: s.settings.creativeCharges });
export const stamp = (s: GameState) => turnInfo(s).stamp;

/** A roll everyone sees (the dice popup), without a log line: callers log one line with the outcome. */
export function rollEv(ctx: Ctx, who: string, label: string, expr: string, opts: { adv?: number; crit?: boolean; token?: Id; reroll?: number } = {}): RollResult {
  const r = roll(expr, ctx.rng, { ...opts, critMax: opts.crit && ctx.state.settings.critRule === 'max' });
  if (!r) throw new Error(`bad dice "${expr}"`);
  const ev: RollEvent = { type: 'roll', who, label, expr: r.expr, dice: r.dice, total: r.total, ...(opts.token ? { token: opts.token } : {}) };
  ctx.emit(ev);
  rollEvents.set(r, ev);
  return r;
}
type RollEvent = Extract<GameEvent, { type: 'roll' }>;
/** The roll event of a rollEv result: events go out only once the action went through, so an attack can still
 *  add its outcome to its popup once the hit and the damage are known. */
const rollEvents = new WeakMap<RollResult, RollEvent>();
export const natOf = (r: RollResult) => r.kept ?? r.dice[0];
export const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
/** The translation key of a skill or ability key ("stealth" -> "skill.stealth", "dex" -> "ab.dex"). */
export const skillMsg = (k: string) => (k.length === 3 ? `ab.${k}` : `skill.${k}`);

/** An NPC line from its library template ("taunt", "hurt", "death"). */
export function bark(ctx: Ctx, c: Character, kind: string) {
  const lines = c.libraryId ? ctx.state.library[c.libraryId]?.barks?.[kind] : undefined;
  if (!lines?.length) return;
  const text = lines.length > 1 ? lines[ctx.rng(lines.length) - 1] : lines[0];
  ctx.emit({ type: 'say', token: tokenOfChar(ctx.state, c.id)?.id, who: name(c), text, ms: sayMs(text) });
  ctx.log('say', text, { who: name(c) });
}

export function setDead(ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'down' || x === 'stable');
  addCond(c, 'dead');
  (c.resources ??= {}).deadAt = ctx.state.combat?.round ?? 0; // Revivify: within a minute
  ctx.log('act', msg('log.dies', { name: name(c) }));
}

/** Sets a creature's exhaustion level (0-6, condition "exhaustion:N"; PHB): 1 disadvantage on ability checks, 2 speed
 *  halved (shared/spells.ts speedOf), 3 disadvantage on attacks and saves, 4 hit point maximum halved, 5 speed 0, 6 death.
 *  Levels stack; a long rest removes one (food and drink assumed). Immune creatures (stat block, class hooks) don't gain any. */
export function setExhaustion(ctx: Ctx, c: Character, level: number) {
  const n = Math.max(0, Math.min(6, Math.round(level))), was = exhaustionOf(c);
  if (n === was) return;
  const tpl = c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  if (n > was && (tpl?.condImmune?.includes('exhaustion') || hooks.immune(c, 'exhaustion', ctx) || hooks.immune(c, 'exhausted', ctx))) {
    ctx.log('act', msg('log.condImmune', { name: name(c), _cond: 'cond.exhaustion' }));
    return;
  }
  dropConds(c, x => x.startsWith('exhaustion:'));
  if (n) c.conditions.push(`exhaustion:${n}`);
  // level 4: the hit point maximum halves (what it lost is kept in resources.exhHp and comes back below 4)
  const hp = c.sheet.hp, r = (c.resources ??= {});
  if (n >= 4 && !r.exhHp) {
    r.exhHp = hp.max - Math.floor(hp.max / 2);
    hp.max -= r.exhHp;
    hp.cur = Math.min(hp.cur, hp.max);
  } else if (n < 4 && r.exhHp) {
    hp.max += r.exhHp;
    delete r.exhHp;
  }
  ctx.log('act', n ? msg('log.exhaustion', { name: name(c), n }) : msg('log.exhaustionGone', { name: name(c) }));
  if (n >= 6 && !has(c, 'dead')) setDead(ctx, c);
}

/** Set by server/rules/combat.ts: a creature joins the running fight (it rolls initiative). */
export const fightHooks: { join?: (ctx: Ctx, c: Character) => void } = {};

/** A neutral creature the party attacks turns on them: monsters only fight hostile creatures, so a neutral one
 *  (and the party's allies next to it) would stand there all fight. */
export function provoke(ctx: Ctx, by: Character | undefined, c: Character) {
  if (!by || by.side !== 'party' || c.kind !== 'npc' || c.side !== 'neutral') return;
  // its own kind on the map (copies of the same creature: the rest of the gang) turns with it, else they stand
  // there watching; other neutrals (the farmer) stay out of it
  for (const x of [c, ...bodies(ctx.state).map(b => b.c).filter(x => x !== c && !!c.libraryId && x.libraryId === c.libraryId && x.kind === 'npc' && x.side === 'neutral' && !isOut(x))]) {
    x.side = 'enemy';
    ctx.log('act', msg('log.turnsHostile', { name: name(x) }));
    fightHooks.join?.(ctx, x);
  }
}

/** While one hit (or one effect) lands: the damage each creature at 0 HP took from it so far (core.damage). */
const oneHit: { at?: Map<Id, number> } = {};
/** Runs `f` as one hit: a PC at 0 HP fails one death save for it (two on a crit), not one per damage type. */
export function asOneHit<T>(f: () => T): T {
  if (oneHit.at) return f();
  oneHit.at = new Map();
  try {
    return f();
  } finally {
    oneHit.at = undefined;
  }
}

/** Damage after resistances and temp HP; at 0 HP a PC fails death saves instead (two on a crit). */
/** Returns the damage that got through resistances (before temp HP), when the creature wasn't already down. `noConc`: the
 *  caller asks for the concentration save itself (one attack's damage of several types is one source, one save). */
export function damage(ctx: Ctx, c: Character, amount: number, o: { crit?: boolean; type?: string; by?: Id; spell?: boolean; magical?: boolean; noConc?: boolean } = {}): number | undefined {
  if (has(c, 'dead') || has(c, 'banished') || has(c, 'sphered')) return; // banished: off this plane; Otiluke's sphere: nothing gets in
  if (o.by) provoke(ctx, ctx.state.characters[o.by] ?? (t => t?.charId ? ctx.state.characters[t.charId] : undefined)(Object.values(scene(ctx.state)?.tokens || {}).find(t => t.id === o.by)), c);
  const hp = c.sheet.hp;
  const tok = tokenOfChar(ctx.state, c.id);
  let n = Math.max(0, Math.round(amount));
  n = Math.max(0, Math.round(hooks.damaged({ ctx, c, amount: n, type: o.type, crit: o.crit, spell: o.spell }))); // class resistances (Rage)
  const pre = n;
  if (!adeptIgnores(o.by ? ctx.state.characters[o.by] : undefined, o.type)) n = resisted(c.sheet, n, o.type, !!(o.spell || o.magical)); // "nonmagical bludgeoning" & co. only against nonmagical attacks; a stat block's immunities, resistances, vulnerabilities (Elemental Adept ignores its element's resistance)
  // Petrified: resistance to all damage (not on top of a resistance it already has; with a vulnerability they cancel)
  const stone = has(c, 'petrified') && n >= pre && !has(c, 'raging');
  if (stone) n = Math.floor(n / 2);
  // Blade Ward; resistances don't stack, so not on top of Rage's
  if (has(c, 'blade ward') && !has(c, 'raging') && !stone && !o.spell && (!o.type || /bludg|pierc|slash/.test(o.type))) n = Math.floor(n / 2); // weapon attacks only
  if (n > 0 && o.type && spellHooks.absorb) n = spellHooks.absorb(ctx, c, n, o.type, o.by); // Absorb Elements (server/rules/spells.ts)
  const type = o.type ? ` ${o.type}` : ''; // shortcut: damage types stay English in every language, translate when it bothers anyone
  if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: n, crit: o.crit || undefined, ...(o.type ? { kind: o.type } : {}) });
  // an NPC knocked out at 0 HP (Character.knockOut): any more damage kills it
  if (c.kind === 'npc' && hp.cur <= 0 && has(c, 'down')) {
    if (n - Math.min(hp.temp, n) > 0) setDead(ctx, c);
    return;
  }
  if (c.kind === 'pc' && hp.cur <= 0) {
    // temp HP (given while down) take the hit first; only what gets through counts
    const soaked = Math.min(hp.temp, n);
    hp.temp -= soaked;
    n -= soaked;
    if (!n) return;
    // one hit is one failure, however many damage types it has (a rider, Hex); its parts add up for massive damage
    const prior = oneHit.at?.get(c.id);
    oneHit.at?.set(c.id, (prior ?? 0) + n);
    if ((prior ?? 0) + n >= hp.max) { // massive damage: at 0 HP, a hit of at least the HP maximum kills outright
      ctx.log('act', msg('log.massive', { name: name(c) }));
      setDead(ctx, c);
      return;
    }
    if (prior !== undefined) return;
    const ds = (c.deathSaves ??= { ok: 0, fail: 0 });
    if (has(c, 'stable')) Object.assign(ds, { ok: 0, fail: 0 }); // stable again from scratch: the old tally was reset when it got stable
    ds.fail = Math.min(3, ds.fail + (o.crit ? 2 : 1));
    dropConds(c, x => x === 'stable');
    ctx.log('act', msg(o.crit ? 'log.hitDownCrit' : 'log.hitDown', { name: name(c) }));
    if (ds.fail >= 3) setDead(ctx, c);
    return;
  }
  const absorbed = Math.min(hp.temp, n);
  hp.temp -= absorbed;
  const before = hp.cur;
  let left = n - absorbed;
  if (left >= before && before > 0 && spellHooks.zero?.(ctx, c)) left = before - 1; // Death Ward
  hp.cur = Math.max(0, hp.cur - left);
  dropConds(c, x => x === 'asleep');
  const bloodied = hp.cur > 0 && hp.cur <= hp.max / 2 && before > hp.max / 2;
  // players see party HP; a monster's stays secret (only "bloodied")
  const p = { name: name(c), n, type };
  ctx.log('act', c.kind === 'pc' ? msg('log.takesPc', { ...p, cur: hp.cur, max: hp.max }) : msg(bloodied ? 'log.takesBloodied' : 'log.takes', p));
  if (c.kind === 'pc' && hp.cur === 0 && left - before >= hp.max) {
    ctx.log('act', msg('log.massive', { name: name(c) }));
    setDead(ctx, c);
    return;
  }
  if (c.kind === 'pc' && hp.cur === 0 && before > 0) oneHit.at?.set(c.id, Math.max(0, left - before)); // the rest of this hit: no failure, counts for massive damage
  markDown(ctx, c);
  if (!o.noConc) spellHooks.damaged?.(ctx, c, n);
  if (c.kind === 'npc' && hp.cur === 0) bark(ctx, c, 'death');
  else if (c.kind === 'npc' && bloodied) bark(ctx, c, 'hurt');
  return n;
}

/** Heals up to max HP and returns the HP gained; `quiet`: no log line (the caller writes its own). */
export function heal(ctx: Ctx, c: Character, amount: number, why: string, quiet = false): number {
  if (c.conditions.includes('dead')) return 0; // healing does not raise the dead (Revivify does)
  if (c.conditions.includes('unhealing')) return (ctx.log('act', msg('log.noHeal', { name: name(c) })), 0); // Chill Touch
  const hp = c.sheet.hp;
  const top = hp.max - (c.resources?.woundHp || 0); // Sword of Wounding: those hit points only come back with a rest
  const n = Math.max(0, Math.min(top - hp.cur, Math.round(amount)));
  if (n < Math.min(hp.max - hp.cur, Math.round(amount))) ctx.log('act', msg('log.woundNoHeal', { name: name(c) }));
  hp.cur += n;
  dropConds(c, x => x === 'stable');
  const tok = tokenOfChar(ctx.state, c.id);
  if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: n, heal: true });
  if (!quiet) ctx.log('act', c.kind === 'pc' ? msg('log.healsPc', { name: name(c), n, why, cur: hp.cur, max: hp.max }) : msg('log.heals', { name: name(c), n, why }));
  markDown(ctx, c);
  return n;
}

/** One outcome on one creature: applied at once, or queued for the DM when settings.dmCalcs is on. */
export interface Hit {
  char: Id;
  damage: number;
  crit?: boolean;
  miss?: boolean;
  type?: string;
  cond?: string; // "a,b" for several
  held?: boolean; // waits for a reaction (Shield): not applied now
  by?: Id; // the attacker (for Hellish Rebuke)
  magical?: boolean; // a magical weapon attack (shared/gear.ts magicalAttack): gets through "nonmagical" resistances
  spell?: boolean; // damage from a spell, also a lasting effect's tick or a hit held for a reaction (Aura of Warding)
  parts?: { damage: number; type?: string }[]; // more damage of its own type (Hex necrotic, a smite's radiant), resisted apart
  timed?: { end: 'start' | 'end'; of: Id }; // its condition ends at the start or end of that creature's next turn
  rider?: { spell: string; by: Id; slot: number }; // a smite's rider (save, push...) once the hit is in
}

/** One outcome on its creature (one hit: its damage types together are one death save failure at 0 HP). */
export function applyHit(ctx: Ctx, h: Hit, override?: number) {
  asOneHit(() => applyHit1(ctx, h, override));
}
function applyHit1(ctx: Ctx, h: Hit, override?: number) {
  const c = ctx.state.characters[h.char];
  if (!c) return;
  const tok = tokenOfChar(ctx.state, c.id);
  if (h.held) return;
  // a missed attack or a condition from the party turns a neutral hostile too (damage does it in damage())
  if (h.by && (h.miss || h.cond)) provoke(ctx, ctx.state.characters[h.by], c);
  if (h.miss) {
    if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 0, miss: true });
    return;
  }
  const dmg = override ?? h.damage;
  const parts = override === undefined ? (h.parts || []).filter(p => p.damage > 0) : [];
  // Hex, smites: their own type, resisted apart; still one source of damage, so one concentration save for the lot
  let dealt = 0;
  if (dmg > 0) dealt += damage(ctx, c, dmg, { ...h, noConc: parts.length > 0 }) || 0;
  for (const p of parts) dealt += damage(ctx, c, p.damage, { ...h, type: p.type, noConc: true }) || 0;
  if (parts.length && dealt > 0) spellHooks.damaged?.(ctx, c, dealt);
  if (h.cond && !has(c, 'dead')) {
    const conds = h.cond.split(',').filter(x => addCond(c, x, ctx));
    if (conds.length) ctx.log('act', msg('log.isCond', { name: name(c), _cond: conds.map(x => `cond.${x}`).join(',') }));
    for (const x of conds) spellHooks.cond?.(ctx, c, x);
    if (h.timed) for (const x of conds) spellHooks.timed?.(ctx, c, x, h.timed);
  }
  if (h.rider) spellHooks.rider?.(ctx, h);
  if ((dmg > 0 || h.parts?.some(p => p.damage > 0)) && h.by) spellHooks.hurt?.(ctx, c, h.by);
}

export function settle(ctx: Ctx, title: string, hits: Hit[]) {
  hits = hits.filter(h => !h.held);
  if (ctx.state.settings.dmCalcs && hits.some(h => !h.miss && (h.damage || h.cond))) {
    const text = hits.map(h => `${name(ctx.state.characters[h.char])}: ${h.miss ? 'miss' : [h.damage && `${h.damage}${h.type ? ' ' + h.type : ''}${h.crit ? ' (crit)' : ''}`, h.cond].filter(Boolean).join(', ') || 'no effect'}`).join('; ');
    ctx.state.queue.push({ id: newId('q'), kind: 'ruling', text: `${title}: ${text}`, data: { hits } });
    return;
  }
  asOneHit(() => { for (const h of hits) applyHit(ctx, h); }); // an attack's hit and its riders: one hit
}

/* ------------------------------------------------------------------ attacks */

export interface AttackSpec {
  name: string;
  bonus: number;
  dmg: string; // dice expression without the type
  type: string;
  melee: boolean;
  spell?: boolean;
  finesse?: boolean;
  longRange?: boolean;
  opportunity?: boolean; // an opportunity attack (rules/opportunity.ts); class hooks see it as x.opportunity
  noShot?: boolean; // a ranged attack that sends its own projectile (Throw): no arrow from here
  magical?: boolean; // a magic weapon (shared/gear.ts magicalAttack): Hit.magical
  offHand?: boolean; // the off-hand attack of two-weapon fighting (Attack.hand: 'off'), told apart from a same-named main-hand weapon
}

const HELPLESS = ['down', 'asleep', 'paralyzed', 'unconscious'];

/** Help (combat.ts common 'help') remembers what it helps with in Character.resources: `_helpvs:<token>` the foe the
 *  helper distracted, `_helpvs:check` the next ability check. Plain 'helped' without one (a class feature, the DM)
 *  helps against anyone. Does the help count for an attack on this token? */
export function helpFits(c: Character, tokenId: Id) {
  if (!has(c, 'helped')) return false;
  const keys = Object.keys(c.resources || {}).filter(k => k.startsWith('_helpvs:'));
  return !keys.length || keys.includes(`_helpvs:${tokenId}`);
}
/** The help is used up (or a new one replaces it). */
export function dropHelp(c: Character) {
  dropConds(c, x => x === 'helped');
  for (const k of Object.keys(c.resources || {})) if (k.startsWith('_helpvs:')) delete c.resources![k];
}

/** 5e: any advantage and any disadvantage cancel out to a straight roll, however many reasons each side has. */
export const netAdv = (ds: number[]) => (ds.some(d => d > 0) ? 1 : 0) - (ds.some(d => d < 0) ? 1 : 0);

/** Advantage reasons (+1 / -1 each, netted by netAdv) that aren't a class's: conditions, range, helpers.
 *  `cancel` takes a reason back (Sharpshooter: no long-range disadvantage; `all`: every reason of that name). */
function advantage(s: GameState, att: Character, atok: Token, tgt: Character, ttok: Token, a: AttackSpec) {
  const list: { d: number; w: string }[] = [];
  const r = {
    add: (d: number, w: string) => void list.push({ d, w }),
    cancel: (w: string, all = false) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].w !== w) continue;
        list.splice(i, 1);
        if (!all) return;
      }
    },
    get n() { return netAdv(list.map(x => x.d)); },
    get dis() { return list.some(x => x.d < 0) ? -1 : 0; }, // only the disadvantage (AttackInfo.noAdv: Elusive)
    get why() { return list.map(x => x.w); },
  };
  const add = r.add;
  const helpless = HELPLESS.some(x => has(tgt, x)) || tgt.sheet.hp.cur <= 0;
  const dist = gap(s, atok, ttok);
  if (dodges(tgt) && !helpless) add(-1, 'dodging');
  if (has(tgt, 'outlined')) add(1, 'outlined');
  if (has(tgt, 'guided')) add(1, 'guided');
  if (has(tgt, 'blinded') || has(tgt, 'stunned') || has(tgt, 'petrified')) add(1, 'helpless target');
  if (has(tgt, 'invisible')) add(-1, 'hidden target');
  if (has(tgt, 'blurred')) add(-1, 'hidden target'); // apart: seeing the invisible cancels one, not the blur
  if (has(att, 'invisible')) add(1, 'unseen');
  if (has(att, 'blinded') || has(att, 'frightened')) add(-1, 'hindered');
  if (helpless || has(tgt, 'restrained')) add(1, 'helpless target');
  // an unconscious creature (a downed PC, Sleep) lies prone too (PHB): from farther than 5 ft that cancels the advantage
  if (has(tgt, 'prone') || ['down', 'unconscious', 'asleep'].some(x => has(tgt, x))) add(dist <= adjFt(s) ? 1 : -1, 'prone target');
  if (has(tgt, 'hidden')) add(-1, 'hidden target');
  if (has(att, 'helped') && helpFits(att, ttok.id)) add(1, 'helped');
  if (has(att, 'hidden')) add(1, 'unseen');
  if (['prone', 'restrained', 'poisoned'].some(x => has(att, x))) add(-1, 'hindered');
  if (a.longRange) add(-1, 'long range');
  // darkness (shared/vision.ts): can't see the target = disadvantage, the target can't see you = advantage
  if (!sees(s, att, atok, ttok)) add(-1, 'hidden target');
  if (!helpless && !sees(s, tgt, ttok, atok)) add(1, 'unseen');
  if (a.melee && s.settings.flanking && flanked(s, att, atok, tgt, ttok)) add(1, 'flanking');
  // (a hostile that is incapacitated doesn't hinder the shot)
  if (!a.melee && bodies(s).some(b => b.c.id !== att.id && hostile(att, b.c) && !isOut(b.c) && !stuckBy(b.c) && gap(s, atok, b.t) <= adjFt(s))) add(-1, 'enemy next to you');
  return Object.assign(r, { helpless, dist });
}

/** Optional flanking rule (settings.flanking): the attacker is next to the target and an ally that can act
 *  stands next to it on the opposite side. shortcut: compares token centres, so big creatures flank loosely. */
export function flanked(s: GameState, att: Character, atok: Token, tgt: Character, ttok: Token) {
  if (gap(s, atok, ttok) > adjFt(s)) return false;
  const mid = (t: Token) => [t.x + t.size / 2, t.y + t.size / 2];
  const [tx, ty] = mid(ttok), [ax, ay] = mid(atok);
  return bodies(s).some(b => {
    if (b.c.id === att.id || b.c.id === tgt.id || hostile(att, b.c) || !hostile(b.c, tgt) || isOut(b.c) || !!stuckBy(b.c) || gap(s, b.t, ttok) > adjFt(s)) return false;
    const [bx, by] = mid(b.t);
    return Math.sign(bx - tx) === -Math.sign(ax - tx) && Math.sign(by - ty) === -Math.sign(ay - ty);
  });
}

/** Cover against this attack (shared/vision.ts): +2 half, +5 three-quarters, from walls and other creatures. */
export function coverAc(s: GameState, att: Character, atok: Token, tgt: Character, ttok: Token) {
  const others = bodies(s).filter(b => b.c.id !== att.id && b.c.id !== tgt.id && !has(b.c, 'dead')).map(b => b.t);
  return coverOf(scene(s), atok, ttok, others);
}

/** Is a creature hostile to `tgt` (other than the attacker, not incapacitated) standing next to it? (Sneak Attack) */
export function allyNextTo(s: GameState, att: Character, tgt: Character, ttok: Token) {
  return bodies(s).some(b => b.c.id !== att.id && b.c.id !== tgt.id && !hostile(att, b.c) && hostile(b.c, tgt) && !isOut(b.c) && !stuckBy(b.c) && gap(s, b.t, ttok) <= adjFt(s));
}

/** A token the DM hid (Token.hidden) that attacks or casts at someone is out in the open: the token shows for
 *  everyone and the log says so, so its name in the attack lines gives nothing away. */
export function unhide(ctx: Ctx, c: Character, t: Token) {
  if (!t.hidden) return;
  delete t.hidden;
  ctx.log('act', msg('log.revealed', { name: name(c) }), { who: name(c) });
}

/** Rolls an attack against AC and its damage (doubled dice on a crit). Class hooks (server/rules/classes.ts)
 *  add advantage, to-hit, crit range and damage (Rage, Sneak Attack); spell marks add their dice. */
export function attackRoll(ctx: Ctx, att: Character, atok: Token, tgt: Character, ttok: Token, a: AttackSpec): Hit {
  const s = ctx.state;
  if (spellHooks.block?.(ctx, att, atok, tgt, ttok, a)) return { char: tgt.id, damage: 0, miss: true, by: att.id };
  const base = advantage(s, att, atok, tgt, ttok, a);
  const { helpless, dist } = base;
  const x: AttackInfo = { ctx, att, atok, tgt, ttok, a, dist, helpless, adv: (d, w) => base.add(d, w), cancel: (w, all) => base.cancel(w, all), bonus: '', critOn: 20, ...(a.opportunity ? { opportunity: true } : {}) };
  hooks.attack(x);
  const adv = x.noAdv ? base.dis : base.n, why = base.why;
  if (helpFits(att, ttok.id)) dropHelp(att); // Help: the first attack against the distracted foe (another target keeps it)
  dropConds(att, x => x === 'hidden');
  if (spellHooks.reveal) spellHooks.reveal(ctx, att);
  else dropConds(att, x => x === 'invisible');
  dropConds(tgt, x => x === 'guided'); // Guiding Bolt: only the next attack
  const luck = (has(att, 'blessed') ? '+1d4' : '') + (has(att, 'baned') ? '-1d4' : '');
  unhide(ctx, att, atok); // a token the DM kept hidden shows itself (its name is in the log now)
  giveAway(att, atok); // players learn where it is (and see the swing) even when it stands in the dark
  ctx.emit({ type: 'anim', token: atok.id, anim: a.spell ? 'cast' : a.melee ? 'attack' : 'shoot', target: ttok.id });
  // a ranged weapon attack: the projectile flies (the map picks arrow / bolt / javelin... from the weapon's name)
  if (!a.spell && !a.melee && !a.noShot) ctx.emit({ type: 'fx', fx: `shot:${a.name.toLowerCase()}`, from: atok.id, to: ttok.id });
  const r = rollEv(ctx, name(att), `${a.name} -> ${name(tgt)}`, `1d20${signed(a.bonus)}${luck}${x.bonus}`, { adv });
  // class reactions to the number (Bardic Inspiration, Cutting Words, Combat Inspiration) may change it or the AC
  const rolled: RolledInfo = { ...x, nat: natOf(r), total: r.total, ac: acOf(tgt) + coverAc(s, att, atok, tgt, ttok) };
  hooks.rolled(rolled);
  const nat = rolled.nat, ac = rolled.ac;
  r.total = rolled.total;
  let hit = nat !== 1 && (nat >= x.critOn || r.total >= ac);
  // a reaction may turn the hit into a miss (Shield): cast at once, or the hit waits for the player
  const react = hit && nat < x.critOn ? spellHooks.hit?.(ctx, att, tgt, r.total, ac) : undefined;
  if (react === 'miss') hit = false;
  // 5e: a hit on an unconscious or paralyzed creature from within 5 ft is a crit
  const crit = hit && (nat >= x.critOn || !!x.critHit || (helpless && dist <= adjFt(s)));
  if (a.spell) ctx.emit({ type: 'fx', fx: a.name.toLowerCase(), from: atok.id, to: ttok.id });
  let expr = a.dmg;
  const extras: string[] = [];
  const typed: { expr: string; type: string }[] = [];
  const hx: HitInfo = { ...x, advantage: adv, crit, reroll: 0, extra: (e, label) => void ((expr += e), extras.push(label)), typed: (e, type, label) => void (type === a.type ? (expr += e) : typed.push({ expr: e.replace(/^\+/, ''), type }), extras.push(label)) };
  let rider: string | undefined;
  let outType = a.type;
  if (hit) {
    hooks.hit(hx);
    const marks = spellHooks.marks?.(ctx, att, ttok.id, a);
    if (marks) {
      expr += marks.expr;
      typed.push(...marks.parts.filter(p => p.type !== a.type));
      for (const p of marks.parts.filter(p => p.type === a.type)) expr += `+${p.expr}`;
      extras.push(...marks.names);
      rider = marks.rider;
      if (marks.replace) (expr = marks.replace.expr), (outType = marks.replace.type); // Lightning Arrow
    }
  }
  const total = hit ? Math.max(0, rollEv(ctx, name(att), `${a.name} damage`, expr, { crit, reroll: hx.reroll }).total) : 0;
  // extra dice of another damage type: rolled apart (doubled on a crit), resisted apart
  const parts = typed.map(p => ({ damage: Math.max(0, rollEv(ctx, name(att), `${a.name} ${p.type}`, p.expr, { crit }).total), type: p.type }));
  // one line of translatable pieces ("_" params name keys, see shared/i18n); a PC's AC is public, a monster's is not
  ctx.log('roll', msg('log.attack', {
    atk: a.name, target: name(tgt), total: r.total, ac, dmg: total + parts.reduce((n, p) => n + p.damage, 0), type: a.type ? ' ' + a.type : '',
    _adv: adv ? (adv > 0 ? 'frag.adv' : 'frag.dis') : why.length ? 'frag.even' : '', _why: why.map(w => `why.${w}`).join(','),
    _ac: tgt.kind === 'pc' ? 'frag.vsAc' : '', _res: crit ? 'frag.crit' : hit ? 'frag.hit' : 'frag.miss', _dmg: hit ? 'frag.for' : '',
    _extra: extras.length ? 'frag.extras' : '', _extras: extras.map(x => `extra.${x}`).join(','),
  }), { who: name(att) });
  // the attack's dice popup says the outcome too (what the log line already tells everyone)
  const ev = rollEvents.get(r);
  // (not while the target may still answer with Shield: then nobody knows yet)
  if (ev && !(react === 'ask' && tgt.ask)) Object.assign(ev, { total: r.total, res: crit ? 'crit' : hit ? 'hit' : 'miss' }, hit ? { dmg: total + parts.reduce((n, p) => n + p.damage, 0) } : {});
  const out: Hit = { char: tgt.id, damage: total, crit: crit || undefined, miss: !hit || undefined, type: outType || undefined, by: att.id, spell: a.spell || undefined, ...(a.magical ? { magical: true } : {}) };
  if (parts.length) out.parts = parts;
  if (rider) out.rider = { spell: rider, by: att.id, slot: att.effects?.find(e => e.spell === rider)?.slot ?? 1 };
  if (react === 'ask' && tgt.ask) {
    tgt.ask.hit = { ...out };
    out.held = true;
  }
  hooks.attacked({ ...rolled, total: r.total, hit, crit, out }); // after the line: Riposte, Parry, maneuver riders
  return out;
}

/** Class hooks on a save, check or initiative: the extra dice text and the advantage (+1 / 0 / -1). */
export function rollMods(ctx: Ctx, c: Character, kind: 'save' | 'check' | 'init', key: string, against?: string[], from?: SaveFrom) {
  const ds: number[] = [];
  const x: RollInfo = { ctx, c, kind, key, ability: (SKILLS[key] || key) as Ability, adv: d => void ds.push(d), bonus: '', ...(against?.length ? { against } : {}), ...from };
  // conditions (PHB appendix A): poisoned and frightened: disadvantage on ability checks; restrained: on DEX saves; Dodge: advantage on DEX saves
  if (kind === 'check' && (has(c, 'poisoned') || has(c, 'frightened'))) ds.push(-1);
  if (kind === 'save' && x.ability === 'dex' && has(c, 'restrained')) ds.push(-1);
  if (kind === 'save' && x.ability === 'dex' && dodges(c)) ds.push(1);
  // Help with a task: advantage on the next ability check (used up by it)
  if (kind === 'check' && has(c, 'helped') && c.resources?.['_helpvs:check']) (ds.push(1), dropHelp(c));
  hooks.roll(x);
  return { bonus: x.bonus, adv: netAdv(ds), advs: ds, min: x.min, reroll1: x.reroll1 };
}

/** A check's d20 roll with the hooks' reroll of a natural 1 (Lucky): the new roll counts. */
function d20Check(ctx: Ctx, c: Character, label: string, expr: string, m: ReturnType<typeof rollMods>, o: { token?: Id } = {}) {
  const r = rollEv(ctx, name(c), label, expr, { ...o, adv: m.adv });
  if (!m.reroll1 || natOf(r) !== 1) return r;
  ctx.log('act', msg(m.reroll1, { name: name(c) }));
  return rollEv(ctx, name(c), `${label} (Lucky)`, expr, { ...o, adv: m.adv });
}

/** Initiative everyone sees (over the token's head): a DEX check, class hooks get kind 'init' (Jack of All Trades). */
export function initRoll(ctx: Ctx, c: Character, token: Id) {
  const m = rollMods(ctx, c, 'init', 'dex');
  return d20Check(ctx, c, 'Initiative', `1d20${signed(c.sheet.initBonus)}${m.bonus}`, m, { token }).total;
}

/** A saving throw everyone sees; Bless/Bane add or take a d4, class hooks may add more. `against`: the
 *  conditions a failed save brings (RollInfo.against: Countercharm, advantage against charmed / frightened).
 *  `dc`: when the caller knows it, a failed save goes to the class `saved` hooks (Indomitable rerolls). */
/** What a save is against, when the caller knows it: a spell key, the creature behind it (Scarab of Protection). */
export type SaveFrom = { spell?: string; by?: Id; cover?: number }; // cover: +2 / +5 on a DEX save (spells.ts saves)

export function saveRoll(ctx: Ctx, c: Character, ab: Ability, against?: string[], dc?: number, adv = 0, from?: SaveFrom) {
  // paralyzed, stunned, petrified and unconscious (also a PC at 0 HP) creatures fail STR and DEX saves
  if ((ab === 'str' || ab === 'dex') && ['paralyzed', 'stunned', 'asleep', 'unconscious', 'petrified', 'down'].some(x => has(c, x))) return 0;
  const luck = (has(c, 'blessed') ? '+1d4' : '') + (has(c, 'baned') ? '-1d4' : '');
  const m = rollMods(ctx, c, 'save', ab, against, from);
  let nat = 0;
  const again = () => {
    const cover = ab === 'dex' && from?.cover ? signed(from.cover) : '';
    const r = rollEv(ctx, name(c), `${ab.toUpperCase()} save`, `1d20${signed(saveBonus(c, ab))}${luck}${m.bonus}${cover}`, { adv: netAdv([...m.advs, adv]) });
    nat = natOf(r);
    return r.total;
  };
  const total = again();
  if (dc === undefined) return total;
  let final = total < dc ? hooks.saved({ ctx, c, ab, total, dc, again, nat: () => nat, ...from }) : total;
  if (final < dc && monsterHooks.resist?.(ctx, c, ab, against, from)) final = dc; // Legendary Resistance
  const tok = tokenOfChar(ctx.state, c.id);
  if (tok) ctx.emit({ type: 'save', token: tok.id, ok: final >= dc }); // the map's "Saved" / "Failed" tag
  return final;
}

/** An ability check everyone sees (skill or ability key), with class hooks (Jack of All Trades, Rage). */
export function checkRoll(ctx: Ctx, c: Character, key: string, label: string): RollResult {
  const m = rollMods(ctx, c, 'check', key);
  const r = d20Check(ctx, c, label, `1d20${signed(checkBonus(c.sheet, key))}${m.bonus}`, m);
  const nat = natOf(r);
  return m.min && nat < m.min ? { ...r, total: r.total + m.min - nat } : r; // Reliable Talent
}

/* -------------------------------------------------------------------- areas */

/** Is token p inside the template? Squares; `at` is the aimed square, the caster the origin for 'self'. */
export function inArea(s: GameState, shape: string, sizeFt: number, origin: 'self' | 'point', caster: Token, at: [number, number], p: Token, widthFt = 5) {
  const cell = sizeFt / ftPer(s);
  const cx = caster.x + caster.size / 2, cy = caster.y + caster.size / 2;
  const x = p.x + p.size / 2, y = p.y + p.size / 2;
  // 5 ft squares: a token counts by its centre (half a square of slack); fine scenes: any part of it inside
  const fine = isFine(scene(s)?.grid), half = fine ? p.size / 2 : 0;
  // an even-sided cube can't centre on a square: it covers the aimed square and reaches one more right and down
  // (a 20 ft cube = 4x4 squares, the same squares the client's template shows)
  const even = shape === 'cube' && origin === 'point' && !fine && Math.round(cell) % 2 === 0 ? 0.5 : 0;
  const px = at[0] + 0.5 + even, py = at[1] + 0.5 + even;
  if (shape === 'wall') {
    // a wall stands across the line from the caster to the aimed square, centred on it, `widthFt` thick
    // (a diagonal wall takes the squares the line passes through: a little slack)
    const l = Math.hypot(px - cx, py - cy);
    const [ux, uy] = l ? [(px - cx) / l, (py - cy) / l] : [1, 0];
    const dx = x - px, dy = y - py;
    return Math.abs(-dx * uy + dy * ux) <= cell / 2 + half && Math.abs(dx * ux + dy * uy) <= widthFt / ftPer(s) / 2 + (fine ? half : 0.21);
  }
  if (origin === 'point') {
    if (shape === 'circle') return Math.hypot(Math.max(0, Math.abs(x - px) - half), Math.max(0, Math.abs(y - py) - half)) <= cell + 0.01;
    return Math.abs(x - px) < cell / 2 + half && Math.abs(y - py) < cell / 2 + half; // cube centred on the point
  }
  if (p.id === caster.id) return false;
  if (shape === 'circle') return gap(s, caster, p) <= sizeFt;
  const ang = Math.atan2(py - cy, px - cx);
  const dx = x - cx, dy = y - cy;
  const along = dx * Math.cos(ang) + dy * Math.sin(ang), across = -dx * Math.sin(ang) + dy * Math.cos(ang);
  const slack = fine ? half : 0.5, start = fine ? caster.size / 2 : 0; // fine: measured from the caster's edge
  if (shape === 'cone') return along > 0 && along <= cell + start + slack && Math.abs(across) <= Math.max(0, along - start) / 2 + slack;
  if (shape === 'line') return along > 0 && along <= cell + start + slack && Math.abs(across) <= widthFt / ftPer(s) / 2 + (fine ? half : 0);
  if (shape === 'cube') return along > 0 && along <= cell + start + slack && Math.abs(across) < cell / 2 + (fine ? half : 0);
  return false;
}

/** Can a token of this size stand at x, y? On the map, not on a wall or a living creature. */
export function freeAt(s: GameState, x: number, y: number, size: number, self?: Id) {
  if (isBlocked(scene(s), x, y, size)) return false;
  return !bodies(s).some(({ t, c }) => t.id !== self && !has(c, 'dead') && x < t.x + t.size && t.x < x + size && y < t.y + t.size && t.y < y + size);
}

/** The way from a token to (x, y): a straight line when nothing is in the way, else the shortest path
 *  around the walls; null if there is none. */
export function route(s: GameState, t: Token, x: number, y: number): Sq[] | null {
  const sc = scene(s);
  return segmentClear(sc, t, { x, y }, t.size) ? [[t.x, t.y], [x, y]] : findPath(sc, t, { x, y }, t.size);
}

/** The scene as this creature moves over it: a flyer's skips low obstacles and difficult terrain (shared/monster-actions.ts flyScene). */
export const moveScene = (s: GameState, c?: Character) => (c && flies(c) ? flyScene(scene(s)) : scene(s));

/** Set while a push, pull or shove moves a creature (not of its own will: Booming Blade doesn't go off). */
export const forcedWalk = { on: false };
/** A walk that isn't the creature's own (pushed, pulled, shoved). */
export function forced(ctx: Ctx, t: Token, x: number, y: number) {
  const was = forcedWalk.on;
  forcedWalk.on = true;
  try {
    walk(ctx, t, x, y, false);
  } finally {
    forcedWalk.on = was;
  }
}

/** Moves a token (walking animation) along `path` (default: straight) and counts the feet against the
 *  turn's movement. */
export function walk(ctx: Ctx, t: Token, x: number, y: number, count = true, path: Sq[] = [[t.x, t.y], [x, y]], run = false) {
  if (spellHooks.fence) {
    path = spellHooks.fence(ctx, t, path); // Antilife Shell: it stops at the barrier
    [x, y] = path[path.length - 1];
  }
  if (x === t.x && y === t.y) return;
  const s = ctx.state;
  const c = t.charId ? s.characters[t.charId] : undefined;
  const eco = c && s.combat?.economy[c.id];
  if (eco && count) eco.moved += moveCost(moveScene(s, c), path, t.size, !!c && has(c, 'prone')); // difficult terrain costs double (not for flyers), crawling one more
  ctx.emit({ type: 'walk', token: t.id, path, ...(run ? { run: true as const } : {}) });
  const [lx, ly] = path.at(-2)!;
  t.facing = Math.abs(x - lx) >= Math.abs(y - ly) ? (x > lx ? 'right' : 'left') : y > ly ? 'down' : 'up';
  t.x = x;
  t.y = y;
  spellHooks.moved?.(ctx, t, path, !forcedWalk.on);
  if (!forcedWalk.on) moveHooks.drag?.(ctx, t, path);
}

/** Set by server/rules/bactions.ts: a grappler that walked of its own will drags the creature it grapples along. */
export const moveHooks: { drag?: (ctx: Ctx, t: Token, path: Sq[]) => void } = {};
