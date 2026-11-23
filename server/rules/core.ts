// Shared pieces of the rules engine: distances, damage and healing, attack rolls, saves, area templates,
// barks, and the event buffer that keeps refused actions silent.
import type { GameEvent } from '../../shared/protocol.ts';
import type { Ability, Character, Economy, GameState, Id, Token } from '../../shared/types.ts';
import { turnInfo } from '../../shared/hotbar.ts';
import { acOf, saveBonus, statsOf } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { findPath, isBlocked, pathFeet, segmentClear, type Sq } from '../../shared/collision.ts';
import { roll, type RollResult } from '../dice.ts';
import { markDown, newId, sayMs, scene, tokenOfChar, type Ctx, type Handler } from '../table.ts';

/** Events are held back until the handler succeeds: a refusal halfway through must not animate anything. */
export const buffered = (h: Handler): Handler => (ctx, a) => {
  const evs: GameEvent[] = [];
  const inner: Ctx = Object.assign(Object.create(ctx), { emit: (e: GameEvent) => void evs.push(e) });
  const r = h(inner, a);
  if (typeof r !== 'string') for (const e of evs) ctx.emit(e);
  return r;
};

export const name = (c: Character) => c.sheet.name;
export const ftPer = (s: GameState) => scene(s)?.grid.feet || 5;

/** Feet between the nearest squares of two tokens (diagonals count as straight moves). */
export function gap(s: GameState, a: Pick<Token, 'x' | 'y' | 'size'>, b: Pick<Token, 'x' | 'y' | 'size'>) {
  const dx = Math.max(0, b.x - (a.x + a.size - 1), a.x - (b.x + b.size - 1));
  const dy = Math.max(0, b.y - (a.y + a.size - 1), a.y - (b.y + b.size - 1));
  return Math.max(dx, dy) * ftPer(s);
}

export const hostile = (a: Character, b: Character) => a.side !== b.side && a.side !== 'neutral' && b.side !== 'neutral';
export const isOut = (c: Character) => c.conditions.includes('dead') || c.conditions.includes('down') || c.sheet.hp.cur <= 0;
export const has = (c: Character, cond: string) => c.conditions.includes(cond);
export const addCond = (c: Character, cond: string) => void (has(c, cond) || c.conditions.push(cond));
export const dropConds = (c: Character, f: (x: string) => boolean) => void (c.conditions = c.conditions.filter(x => !f(x)));

/** Tokens on the scene that are creatures. */
export function bodies(s: GameState): { t: Token; c: Character }[] {
  return Object.values(scene(s)?.tokens || {}).flatMap(t => (t.charId && s.characters[t.charId] ? [{ t, c: s.characters[t.charId] }] : []));
}

// Conditions that only mean something during a fight (cleared when it ends and on rests).
export const FIGHT_CONDS = ['dashing', 'dodging', 'disengaged', 'reckless', 'helped', 'hidden', 'raging', 'blessed', 'baned', 'outlined', 'inspired', 'shield of faith', 'asleep', 'restrained', 'paralyzed'];
export const isFightCond = (x: string) => FIGHT_CONDS.includes(x) || x.startsWith('mark:');

export const freshEconomy = (s: GameState): Economy => ({ action: true, bonus: true, reaction: true, moved: 0, creative: s.settings.creativeCharges });
export const stamp = (s: GameState) => turnInfo(s).stamp;

/** A roll everyone sees (the dice popup), without a log line: callers log one line with the outcome. */
export function rollEv(ctx: Ctx, who: string, label: string, expr: string, opts: { adv?: number; crit?: boolean; token?: Id } = {}): RollResult {
  const r = roll(expr, ctx.rng, opts);
  if (!r) throw new Error(`bad dice "${expr}"`);
  ctx.emit({ type: 'roll', who, label, expr: r.expr, dice: r.dice, total: r.total, ...(opts.token ? { token: opts.token } : {}) });
  return r;
}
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
  ctx.log('act', msg('log.dies', { name: name(c) }));
}

/** Damage after resistances and temp HP; at 0 HP a PC fails death saves instead (two on a crit). */
export function damage(ctx: Ctx, c: Character, amount: number, o: { crit?: boolean; type?: string } = {}) {
  if (has(c, 'dead')) return;
  const hp = c.sheet.hp;
  const tok = tokenOfChar(ctx.state, c.id);
  let n = Math.max(0, Math.round(amount));
  if (has(c, 'raging') && (!o.type || /bludg|pierc|slash/.test(o.type))) n = Math.floor(n / 2);
  const type = o.type ? ` ${o.type}` : ''; // shortcut: damage types stay English in every language, translate when it bothers anyone
  if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: n, crit: o.crit || undefined });
  if (c.kind === 'pc' && hp.cur <= 0) {
    const ds = (c.deathSaves ??= { ok: 0, fail: 0 });
    ds.fail = Math.min(3, ds.fail + (o.crit ? 2 : 1));
    dropConds(c, x => x === 'stable');
    ctx.log('act', msg(o.crit ? 'log.hitDownCrit' : 'log.hitDown', { name: name(c) }));
    if (ds.fail >= 3) setDead(ctx, c);
    return;
  }
  const absorbed = Math.min(hp.temp, n);
  hp.temp -= absorbed;
  const before = hp.cur, left = n - absorbed;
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
  markDown(ctx, c);
  if (c.kind === 'npc' && hp.cur === 0) bark(ctx, c, 'death');
  else if (c.kind === 'npc' && bloodied) bark(ctx, c, 'hurt');
}

export function heal(ctx: Ctx, c: Character, amount: number, why: string) {
  const hp = c.sheet.hp;
  const n = Math.max(0, Math.min(hp.max - hp.cur, Math.round(amount)));
  hp.cur += n;
  dropConds(c, x => x === 'stable');
  const tok = tokenOfChar(ctx.state, c.id);
  if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: n, heal: true });
  ctx.log('act', c.kind === 'pc' ? msg('log.healsPc', { name: name(c), n, why, cur: hp.cur, max: hp.max }) : msg('log.heals', { name: name(c), n, why }));
  markDown(ctx, c);
}

/** One outcome on one creature: applied at once, or queued for the DM when settings.dmCalcs is on. */
export interface Hit {
  char: Id;
  damage: number;
  crit?: boolean;
  miss?: boolean;
  type?: string;
  cond?: string;
}

export function applyHit(ctx: Ctx, h: Hit, override?: number) {
  const c = ctx.state.characters[h.char];
  if (!c) return;
  const tok = tokenOfChar(ctx.state, c.id);
  if (h.miss) {
    if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 0, miss: true });
    return;
  }
  const dmg = override ?? h.damage;
  if (dmg > 0) damage(ctx, c, dmg, h);
  if (h.cond && !has(c, 'dead')) {
    addCond(c, h.cond);
    ctx.log('act', msg('log.isCond', { name: name(c), _cond: `cond.${h.cond}` }));
  }
}

export function settle(ctx: Ctx, title: string, hits: Hit[]) {
  if (ctx.state.settings.dmCalcs && hits.some(h => !h.miss && (h.damage || h.cond))) {
    const text = hits.map(h => `${name(ctx.state.characters[h.char])}: ${h.miss ? 'miss' : [h.damage && `${h.damage}${h.type ? ' ' + h.type : ''}${h.crit ? ' (crit)' : ''}`, h.cond].filter(Boolean).join(', ') || 'no effect'}`).join('; ');
    ctx.state.queue.push({ id: newId('q'), kind: 'ruling', text: `${title}: ${text}`, data: { hits } });
    return;
  }
  for (const h of hits) applyHit(ctx, h);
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
}

const HELPLESS = ['down', 'asleep', 'paralyzed'];

/** Advantage (+1), disadvantage (-1) or neither, with the reasons. */
function advantage(s: GameState, att: Character, atok: Token, tgt: Character, ttok: Token, a: AttackSpec) {
  let n = 0;
  const why: string[] = [];
  const add = (d: number, w: string) => ((n += d), why.push(w));
  const helpless = HELPLESS.some(x => has(tgt, x)) || tgt.sheet.hp.cur <= 0;
  const dist = gap(s, atok, ttok);
  if (has(tgt, 'dodging') && !helpless) add(-1, 'dodging');
  if (has(tgt, 'outlined')) add(1, 'outlined');
  if (has(tgt, 'reckless')) add(1, 'reckless target');
  if (helpless || has(tgt, 'restrained')) add(1, 'helpless target');
  if (has(tgt, 'prone')) add(dist <= ftPer(s) ? 1 : -1, 'prone target');
  if (has(tgt, 'hidden')) add(-1, 'hidden target');
  if (has(att, 'helped')) add(1, 'helped');
  if (has(att, 'reckless') && a.melee) add(1, 'reckless');
  if (has(att, 'hidden')) add(1, 'unseen');
  if (['prone', 'restrained', 'poisoned'].some(x => has(att, x))) add(-1, 'hindered');
  if (a.longRange) add(-1, 'long range');
  if (!a.melee && bodies(s).some(b => b.c.id !== att.id && hostile(att, b.c) && !isOut(b.c) && gap(s, atok, b.t) <= ftPer(s))) add(-1, 'enemy next to you');
  return { adv: Math.sign(n), why, helpless, dist };
}

/** Rolls an attack against AC and its damage (doubled dice on a crit), with rage, Sneak Attack and marks. */
export function attackRoll(ctx: Ctx, att: Character, atok: Token, tgt: Character, ttok: Token, a: AttackSpec): Hit {
  const s = ctx.state;
  const { adv, why, helpless, dist } = advantage(s, att, atok, tgt, ttok, a);
  dropConds(att, x => x === 'helped' || x === 'hidden');
  const luck = (has(att, 'blessed') ? '+1d4' : '') + (has(att, 'baned') ? '-1d4' : '');
  ctx.emit({ type: 'anim', token: atok.id, anim: a.spell ? 'cast' : 'attack', target: ttok.id });
  const r = rollEv(ctx, name(att), `${a.name} -> ${name(tgt)}`, `1d20${signed(a.bonus)}${luck}`, { adv });
  const nat = natOf(r), ac = acOf(tgt);
  const hit = nat !== 1 && (nat === 20 || r.total >= ac);
  // 5e: a hit on an unconscious or paralyzed creature from within 5 ft is a crit
  const crit = hit && (nat === 20 || (helpless && dist <= ftPer(s)));
  if (a.spell) ctx.emit({ type: 'fx', fx: a.name.toLowerCase(), from: atok.id, to: ttok.id });
  let expr = a.dmg;
  const extras: string[] = [];
  if (hit) {
    const st = statsOf(att);
    if (a.melee && !a.spell && has(att, 'raging')) (expr += `+${st.level < 9 ? 2 : 3}`), extras.push('rage');
    const sneaky = st.cls === 'rogue' || att.sheet.features.some(f => /sneak attack/i.test(f));
    const allyNear = bodies(s).some(b => b.c.id !== att.id && b.c.id !== tgt.id && !hostile(att, b.c) && hostile(b.c, tgt) && !isOut(b.c) && gap(s, b.t, ttok) <= ftPer(s));
    if (sneaky && !a.spell && (a.finesse || !a.melee) && adv >= 0 && (adv > 0 || allyNear) && att.resources?._sneak !== stamp(s)) {
      expr += `+${Math.ceil(st.level / 2)}d6`;
      extras.push('Sneak Attack');
      (att.resources ??= {})._sneak = stamp(s);
    }
    for (const m of att.conditions.filter(x => x.startsWith('mark:'))) {
      const [, spell, on] = m.split(':');
      const dice = spell === 'hex' || spell === "hunter's mark" ? '1d6' : '1d4';
      if ((on === '*' || on === ttok.id) && !(a.spell && spell !== 'hex')) (expr += `+${dice}`), extras.push(spell);
    }
  }
  const total = hit ? Math.max(0, rollEv(ctx, name(att), `${a.name} damage`, expr, { crit }).total) : 0;
  // one line of translatable pieces ("_" params name keys, see shared/i18n); a PC's AC is public, a monster's is not
  ctx.log('roll', msg('log.attack', {
    atk: a.name, target: name(tgt), total: r.total, ac, dmg: total, type: a.type ? ' ' + a.type : '',
    _adv: adv ? (adv > 0 ? 'frag.adv' : 'frag.dis') : '', _why: why.map(w => `why.${w}`).join(','),
    _ac: tgt.kind === 'pc' ? 'frag.vsAc' : '', _res: crit ? 'frag.crit' : hit ? 'frag.hit' : 'frag.miss', _dmg: hit ? 'frag.for' : '',
    _extra: extras.length ? 'frag.extras' : '', _extras: extras.map(x => `extra.${x}`).join(','),
  }), { who: name(att) });
  return { char: tgt.id, damage: total, crit: crit || undefined, miss: !hit || undefined, type: a.type || undefined };
}

/** A saving throw everyone sees; Bless/Bane add or take a d4. */
export function saveRoll(ctx: Ctx, c: Character, ab: Ability) {
  const luck = (has(c, 'blessed') ? '+1d4' : '') + (has(c, 'baned') ? '-1d4' : '');
  return rollEv(ctx, name(c), `${ab.toUpperCase()} save`, `1d20${signed(saveBonus(c, ab))}${luck}`).total;
}

/* -------------------------------------------------------------------- areas */

/** Is token p inside the template? Squares; `at` is the aimed square, the caster the origin for 'self'. */
export function inArea(s: GameState, shape: string, sizeFt: number, origin: 'self' | 'point', caster: Token, at: [number, number], p: Token) {
  const cell = sizeFt / ftPer(s);
  const cx = caster.x + caster.size / 2, cy = caster.y + caster.size / 2;
  const x = p.x + p.size / 2, y = p.y + p.size / 2;
  const px = at[0] + 0.5, py = at[1] + 0.5;
  if (origin === 'point') {
    if (shape === 'circle') return Math.hypot(x - px, y - py) <= cell + 0.01;
    return Math.abs(x - px) < cell / 2 && Math.abs(y - py) < cell / 2; // cube centred on the point
  }
  if (p.id === caster.id) return false;
  if (shape === 'circle') return gap(s, caster, p) <= sizeFt;
  const ang = Math.atan2(py - cy, px - cx);
  const dx = x - cx, dy = y - cy;
  const along = dx * Math.cos(ang) + dy * Math.sin(ang), across = -dx * Math.sin(ang) + dy * Math.cos(ang);
  if (shape === 'cone') return along > 0 && along <= cell + 0.5 && Math.abs(across) <= along / 2 + 0.5;
  if (shape === 'line') return along > 0 && along <= cell + 0.5 && Math.abs(across) <= 0.5;
  if (shape === 'cube') return along > 0 && along <= cell + 0.5 && Math.abs(across) < cell / 2;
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

/** Moves a token (walking animation) along `path` (default: straight) and counts the feet against the
 *  turn's movement. */
export function walk(ctx: Ctx, t: Token, x: number, y: number, count = true, path: Sq[] = [[t.x, t.y], [x, y]]) {
  if (x === t.x && y === t.y) return;
  const s = ctx.state;
  const c = t.charId ? s.characters[t.charId] : undefined;
  const eco = c && s.combat?.economy[c.id];
  if (eco && count) eco.moved += pathFeet(path, ftPer(s));
  ctx.emit({ type: 'walk', token: t.id, path });
  const [lx, ly] = path.at(-2)!;
  t.facing = Math.abs(x - lx) >= Math.abs(y - ly) ? (x > lx ? 'right' : 'left') : y > ly ? 'down' : 'up';
  t.x = x;
  t.y = y;
}
