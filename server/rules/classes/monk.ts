// Monk behaviour (data: shared/classes/monk.ts). Hooks: server/rules/classes.ts.
// Ki is counted in resources.ki (the `ki` feature: back on a short rest); features that cost ki show how
// often the pool still pays for them. "Attacked this turn" (Martial Arts, Flurry of Blows) is a turn stamp
// in resources._monkAtk, set by the attack hook.
import type { Feature } from '../../../shared/classes/index.ts';
import { kiCap, kiLeft } from '../../../shared/classes/monk.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { hasFeature, turnInfo, weaponsOf } from '../../../shared/hotbar.ts';
import { mod, statsOf, weaponInfo } from '../../../shared/spells.ts';
import type { Attack, Character, GameState, Token } from '../../../shared/types.ts';
import { lightLevels } from '../../../shared/vision.ts';
import { charOfToken, refuse, scene, type Ctx, type Result } from '../../table.ts';
import { offerReaction, spendUse, type AttackedInfo, type AttackInfo, type CastInfo, type DamageInfo, type HitInfo, type RolledInfo, type SaveDamageInfo, type UseOpts } from '../classes.ts';
import { common, isRefusal, liveTarget, tooFar, weaponAttack } from '../combat.ts';
import { addCond, attackRoll, bodies, dropConds, freeAt, ftPer, gap, has, heal, hostile, isOut, name, rollEv, saveRoll, settle, signed, stamp, walk } from '../core.ts';
import { castSpell } from '../spells.ts';

// PHB monk weapons: unarmed strikes, shortswords and simple melee weapons that are neither two-handed nor heavy
const MONK_WEAPON = /unarmed|shortsword|short sword|\bclub\b|dagger|handaxe|javelin|light hammer|\bmace\b|quarterstaff|sickle|\bspear\b/i;
const UNARMED = /unarmed/i;
const TYPES = ['piercing', 'bludgeoning', 'slashing', 'fire', 'cold', 'acid', 'lightning', 'thunder', 'poison', 'force', 'necrotic', 'radiant', 'psychic'];
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'down', 'dead'];

const lvl = (c: Character) => statsOf(c).level;
const kiOf = (c: Character) => kiLeft(c, lvl(c));
const done = (id: string, extra: Record<string, unknown> = {}) => ({ data: { done: id, ...extra } });

/** Spends ki, or the refusal when the pool is short. */
function payKi(c: Character, n: number) {
  if (kiOf(c) < n) return refuse('err.monkNoKi', { n });
  (c.resources ??= {}).ki = (c.resources.ki || 0) + n;
}

/** Martial Arts and Flurry of Blows come after attacking with an unarmed strike or monk weapon this turn
 *  (out of a fight there are no turns to count). */
const attackedThisTurn = (ctx: Ctx, c: Character) => !ctx.state.combat || c.resources?._monkAtk === stamp(ctx.state);

/** The unarmed strike (Martial Arts die), longer and burning with Fangs of the Fire Snake. */
function unarmed(c: Character): Attack {
  const w = weaponsOf(c).find(x => UNARMED.test(x.name))!;
  return has(c, 'fire snake') ? { ...w, range: 'reach 15 ft', damage: w.damage.replace(/bludgeoning/i, 'fire') } : w;
}

/** Martial Arts: a monk PC may use DEX for monk weapons. Sheet numbers of weapons that aren't finesse are
 *  taken as STR-based. shortcut: assumes the sheet used STR there, read the ability once attacks store it. */
function dexEdge(att: Character, a: { name: string; spell?: boolean }) {
  if (a.spell || att.kind !== 'pc' || statsOf(att).cls !== 'monk' || UNARMED.test(a.name) || !MONK_WEAPON.test(a.name)) return 0;
  if (weaponInfo({ name: a.name, bonus: 0, damage: '' }).finesse) return 0;
  return Math.max(0, mod(att.sheet.abilities.dex) - mod(att.sheet.abilities.str));
}

/** Pushes a token up to `ft` straight away from `from` (pull = toward it, stopping next to it); returns the feet moved. */
function shove(ctx: Ctx, from: Token, t: Token, ft: number, pull = false) {
  const s = ctx.state, fp = ftPer(s);
  let dx = Math.sign(t.x - from.x), dy = Math.sign(t.y - from.y);
  if (!dx && !dy) dx = 1;
  if (pull) (dx = -dx), (dy = -dy);
  let x = t.x, y = t.y, n = 0;
  for (let i = 0; i < Math.floor(ft / fp); i++) {
    const nx = x + dx, ny = y + dy;
    if (!freeAt(s, nx, ny, t.size, t.id)) break;
    if (pull && gap(s, from, { x: nx, y: ny, size: t.size }) < fp) break;
    x = nx;
    y = ny;
    n++;
  }
  if (n) walk(ctx, t, x, y, false);
  return n * fp;
}

/** Can this creature still react right now? */
function canReact(ctx: Ctx, c: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  return !c.ask && !(eco && !eco.reaction) && !has(c, 'no reactions') && !INCAP.some(x => has(c, x));
}

/** Is a player at the table to answer a "Use it?" prompt for this creature? */
const asks = (ctx: Ctx, c: Character) => c.kind === 'pc' && !!c.player && !!ctx.state.players[c.player]?.online;

/** Light on a square of the active scene: 0 dark, 1 dim, 2 bright (shared/vision.ts). */
function lightAt(s: GameState, x: number, y: number) {
  const sc = scene(s);
  if (!sc || x < 0 || y < 0 || x >= sc.grid.cols || y >= sc.grid.rows) return 2;
  return lightLevels(s, sc)[y * sc.grid.cols + x] ?? 2;
}

/** The ki a discipline is used with: `opts.item` from its ki menu, between the base cost and the level's cap. */
const kiFor = (c: Character, base: number, opts: UseOpts) => Math.max(base, Math.min(kiCap(lvl(c)), Math.floor(Number(opts.item)) || base));

/* ------------------------------------------------------------ the bar */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts = {}): Result {
  const who = name(c);
  switch (f.id) {
    case 'martial-arts': {
      if (!attackedThisTurn(ctx, c)) return refuse('err.monkAttackFirst');
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      return weaponAttack(ctx, c, me, unarmed(c), r.t);
    }
    case 'flurry-of-blows':
      return flurry(ctx, c, me, targets, hasFeature(c, 'open-hand-technique') && ['topple', 'push', 'addle'].includes(String(opts.item)) ? String(opts.item) : '');
    case 'flurry-topple':
    case 'flurry-push':
    case 'flurry-addle':
      return flurry(ctx, c, me, targets, f.id.slice(7));
    case 'patient-defense': {
      const no = payKi(c, 1);
      if (no) return no;
      addCond(c, 'dodging');
      ctx.log('act', msg('log.monkPatient', { ki: kiOf(c) }), { who });
      return done(f.id);
    }
    case 'step-of-the-wind':
    case 'step-of-the-wind-disengage': {
      const no = payKi(c, 1);
      if (no) return no;
      ctx.log('act', msg('log.monkWind', { ki: kiOf(c) }), { who });
      return common(ctx, c, me, f.id === 'step-of-the-wind' ? 'dash' : 'disengage', targets);
    }
    case 'deflect-missiles':
      return throwBack(ctx, c, me, targets);
    // Way of Shadow: spells for 2 ki, no slot
    case 'shadow-darkness':
      return kiCast(ctx, c, me, 2, 'darkness', 2, targets, opts);
    case 'shadow-darkvision':
      return kiCast(ctx, c, me, 2, 'darkvision', 2, targets, opts);
    case 'shadow-pass-without-trace':
      return kiCast(ctx, c, me, 2, 'pass without trace', 2, targets, opts);
    case 'shadow-silence':
      return kiCast(ctx, c, me, 2, 'silence', 2, targets, opts);
    case 'shadow-minor-illusion':
      return castSpell(ctx, c, me, 'minor illusion', targets, { at: opts.at, dir: opts.dir });
    // Way of the Four Elements
    case 'elemental-attunement':
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.monkAttune'), { who });
      return done(f.id, { narrate: true });
    case 'fangs-of-the-fire-snake': {
      const no = payKi(c, 1);
      if (no) return no;
      addCond(c, 'fire snake');
      ctx.log('act', msg('log.monkFireSnake', { ki: kiOf(c) }), { who });
      return done(f.id);
    }
    // disciplines that cast a spell: extra ki (the ki menu) raises the spell level
    case 'fist-of-four-thunders':
    case 'sweeping-cinder-strike':
    case 'clench-of-the-north-wind':
    case 'gong-of-the-summit':
    case 'flames-of-the-phoenix': {
      const [key, base, slot] = DISCIPLINE_SPELLS[f.id];
      const k = kiFor(c, base, opts);
      return kiCast(ctx, c, me, k, key, slot + k - base, targets, opts);
    }
    case 'mist-stance':
      return kiCast(ctx, c, me, 4, 'gaseous form', 3, [me], opts);
    case 'ride-the-wind':
      return kiCast(ctx, c, me, 4, 'fly', 3, [me], opts);
    case 'rush-of-the-gale-spirits':
      return kiCast(ctx, c, me, 2, 'gust of wind', 2, targets, opts);
    // levels 4-12
    case 'slow-fall': {
      const n = 5 * lvl(c);
      ctx.log('act', msg('log.monkSlowFall', { n }), { who });
      return done(f.id, { less: n, narrate: true }); // shortcut: no falling in the engine, the DM applies the fall
    }
    case 'stunning-strike':
      if (has(c, 'stunning strike')) {
        dropConds(c, x => x === 'stunning strike');
        ctx.log('act', msg('log.monkStunOff'), { who });
        return done(f.id, { on: false });
      }
      addCond(c, 'stunning strike');
      ctx.log('act', msg('log.monkStunPrimed'), { who });
      return done(f.id, { on: true });
    case 'stillness-of-mind': {
      const gone: string[] = c.conditions.filter(x => x === 'charmed' || x === 'frightened');
      dropConds(c, x => gone.includes(x));
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', gone.length ? msg('log.monkStill', { conds: gone.join(', ') }) : msg('log.monkStillNone'), { who });
      return done(f.id, { ended: gone });
    }
    case 'wholeness-of-body':
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.monkWhole'), { who });
      heal(ctx, c, 3 * lvl(c), f.name);
      return done(f.id, { healed: 3 * lvl(c) });
    case 'shadow-step':
      return shadowStep(ctx, c, me, opts);
    case 'cloak-of-shadows':
      if (lightAt(ctx.state, me.x, me.y) >= 2) return refuse('err.monkNotDark');
      addCond(c, 'invisible');
      (c.resources ??= {})._cloak = 1;
      ctx.log('act', msg('log.monkCloak'), { who });
      return done(f.id);
    case 'shape-the-flowing-river': {
      const no = payKi(c, 1);
      if (no) return no;
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast', at: opts.at });
      ctx.log('act', msg('log.monkRiver', { ki: kiOf(c) }), { who });
      return done(f.id, { narrate: true });
    }
    case 'fist-of-unbroken-air':
    case 'water-whip':
      return elementalBlow(ctx, c, me, f, targets, opts);
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Disciplines that cast a spell with a ki menu: [spell, base ki, spell level at the base ki]. */
const DISCIPLINE_SPELLS: Record<string, [string, number, number]> = {
  'fist-of-four-thunders': ['thunderwave', 2, 1],
  'sweeping-cinder-strike': ['burning hands', 2, 1],
  'clench-of-the-north-wind': ['hold person', 3, 2],
  'gong-of-the-summit': ['shatter', 3, 2],
  'flames-of-the-phoenix': ['fireball', 4, 3],
};

/** Shadow Step: from dim light or darkness to a free square in dim light or darkness within 60 ft (a
 *  teleport: no walk, no opportunity attacks); the next melee attack this turn has advantage. */
function shadowStep(ctx: Ctx, c: Character, me: Token, opts: UseOpts): Result {
  const s = ctx.state, at = opts.at;
  if (lightAt(s, me.x, me.y) >= 2) return refuse('err.monkNotDark');
  if (!at) return refuse('err.monkLanding');
  const [x, y] = at.map(Math.round);
  if (gap(s, me, { x, y, size: me.size }) > 60 || !freeAt(s, x, y, me.size, me.id) || lightAt(s, x, y) >= 2) return refuse('err.monkLanding');
  ctx.emit({ type: 'fx', fx: 'misty step', from: me.id, at: [x, y] });
  Object.assign(me, { x, y });
  addCond(c, 'shadow step');
  ctx.log('act', msg('log.monkShadowStep'), { who: name(c) });
  return done('shadow-step', { at: [x, y] });
}

/** Flurry of Blows: 1 ki, two unarmed strikes (at two targets, or one twice; if the second target is down
 *  or out of reach by then, pushed away for instance, the next foe in reach). Open Hand Technique on each hit. */
function flurry(ctx: Ctx, c: Character, me: Token, targets: Token[], tech: string): Result {
  if (!attackedThisTurn(ctx, c)) return refuse('err.monkAttackFirst');
  const first = liveTarget(ctx, targets);
  if (isRefusal(first)) return first;
  const no = payKi(c, 1);
  if (no) return no;
  ctx.log('act', msg('log.monkFlurry', { ki: kiOf(c) }), { who: name(c) });
  const w = unarmed(c), reach = weaponInfo(w).reach;
  const strikes: unknown[] = [];
  for (let i = 0; i < 2; i++) {
    let t = targets[Math.min(i, targets.length - 1)];
    let tc = charOfToken(ctx.state, t.id);
    if (i && (!tc || isOut(tc) || gap(ctx.state, me, t) > reach)) {
      const next = bodies(ctx.state).find(b => b.t.id !== me.id && hostile(c, b.c) && !isOut(b.c) && gap(ctx.state, me, b.t) <= reach);
      if (!next) break;
      (t = next.t), (tc = next.c);
    }
    const r = weaponAttack(ctx, c, me, w, t);
    if (isRefusal(r) || !r) return r;
    const d = r.data as { hit: boolean };
    strikes.push(d);
    if (d.hit && tech && tc && !isOut(tc)) technique(ctx, c, me, t, tc, tech);
  }
  return { data: { strikes, ki: kiOf(c) } };
}

/** Open Hand Technique on a Flurry hit: topple (DEX save or prone), push (STR save or 15 ft away), or addle
 *  (no reactions until the end of the monk's next turn). */
function technique(ctx: Ctx, c: Character, me: Token, t: Token, tc: Character, tech: string) {
  const dc = statsOf(c).spellDc, p = { name: name(tc), dc };
  if (tech === 'topple') {
    const sv = saveRoll(ctx, tc, 'dex');
    if (sv < dc) addCond(tc, 'prone');
    ctx.log('roll', msg(sv < dc ? 'log.monkToppleFail' : 'log.monkToppleOk', { ...p, sv }), { who: name(c) });
  } else if (tech === 'push') {
    const sv = saveRoll(ctx, tc, 'str');
    const ft = sv < dc ? shove(ctx, me, t, 15) : 0;
    ctx.log('roll', msg(sv < dc ? 'log.monkPushFail' : 'log.monkPushOk', { ...p, sv, ft }), { who: name(c) });
  } else if (tech === 'addle') {
    addCond(tc, 'no reactions');
    const eco = ctx.state.combat?.economy[tc.id];
    if (eco) eco.reaction = false;
    (c.resources ??= {})._addled = stamp(ctx.state);
    ctx.log('act', msg('log.monkAddled', { name: name(tc), who: name(c) }));
  }
}

/** Casts a spell for ki instead of a slot (Shadow Arts, the elemental disciplines), with the ki save DC.
 *  The engine spends slots, so the monk gets one slot of that level for the cast only. */
function kiCast(ctx: Ctx, c: Character, me: Token, ki: number, key: string, slot: number, targets: Token[], opts: UseOpts): Result {
  const no = payKi(c, ki);
  if (no) return no;
  const sh = c.sheet, res = (c.resources ??= {}), k = `slot${slot}`;
  const hadSlots = Object.hasOwn(sh, 'slots'), slots = sh.slots, usedBefore = res[k];
  sh.slots = Array.from({ length: slot }, (_, i) => (i === slot - 1 ? 1 : 0));
  res[k] = 0;
  try {
    return castSpell(ctx, c, me, key, targets, { at: opts.at, dir: opts.dir, slot });
  } finally {
    if (hadSlots) sh.slots = slots;
    else delete sh.slots;
    if (usedBefore === undefined) delete res[k];
    else res[k] = usedBefore;
  }
}

/** Fist of Unbroken Air (STR save: 3d10, pushed 20 ft, prone) and Water Whip (DEX save: 3d10, prone or,
 *  with opts.item 'pull', pulled 25 ft closer); half damage and nothing else on a save. */
function elementalBlow(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const r = liveTarget(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.t.id === me.id) return refuse('err.attackSelf');
  const far = tooFar(ctx, me, r.t, 30, f.name);
  if (far) return far;
  const k = kiFor(c, 2, opts); // extra ki: +1d10 each
  const no = payKi(c, k);
  if (no) return no;
  const air = f.id === 'fist-of-unbroken-air', dc = statsOf(c).spellDc;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
  const rolled = rollEv(ctx, name(c), `${f.name} damage`, `${1 + k}d10`).total;
  const sv = saveRoll(ctx, r.c, air ? 'str' : 'dex');
  const failed = sv < dc, dmg = failed ? rolled : Math.floor(rolled / 2);
  ctx.log('roll', msg(air ? 'log.monkUnbrokenAir' : 'log.monkWaterWhip', { target: name(r.c), sv, dc, dmg }), { who: name(c) });
  const pull = !air && opts.item === 'pull';
  if (failed) {
    const ft = shove(ctx, me, r.t, air ? 20 : 25, pull);
    if (pull && ft) ctx.log('act', msg('log.monkPulled', { name: name(r.c), ft }));
    else if (air && ft) ctx.log('act', msg('log.monkPushFail', { name: name(r.c), ft, sv, dc }));
  }
  settle(ctx, `${name(c)}: ${f.name} -> ${name(r.c)}`, [{ char: r.c.id, damage: dmg, type: 'bludgeoning', cond: failed && !pull ? 'prone' : undefined, by: c.id }]);
  return { data: { target: name(r.c), save: sv, dc, saved: !failed, damage: dmg } };
}

/** Deflect Missiles, the catch: throw the missile back for 1 ki (a monk weapon, proficient, 20/60 ft). */
function throwBack(ctx: Ctx, c: Character, me: Token, targets: Token[]): Result {
  const die = c.resources?._caught;
  if (!die) return refuse('err.monkNothingCaught');
  const r = liveTarget(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.t.id === me.id) return refuse('err.attackSelf');
  const d = gap(ctx.state, me, r.t);
  if (d > 60) return refuse('err.outOfRange', { name: name(r.c), d, what: 'Deflect Missiles', near: 20, far: 60 });
  const no = payKi(c, 1);
  if (no) return no;
  const type = TYPES[c.resources!._caughtType ?? 0] || 'piercing';
  delete c.resources!._caught;
  delete c.resources!._caughtType;
  const m = mod(Math.max(c.sheet.abilities.dex, c.sheet.abilities.str));
  const hit = attackRoll(ctx, c, me, r.c, r.t, { name: 'Deflected missile', bonus: statsOf(c).prof + m, dmg: `1d${die}${signed(m)}`, type, melee: false, longRange: d > 20 });
  ctx.emit({ type: 'fx', fx: 'dagger', from: me.id, to: r.t.id });
  settle(ctx, `${name(c)}: Deflected missile -> ${name(r.c)}`, [hit]);
  return { data: { target: name(r.c), hit: !hit.miss, damage: hit.damage } };
}

/* ------------------------------------------------------------- hooks */

// A ranged weapon hit on a monk, waiting for its damage (hit hook -> damaged hook of the same attack).
// Keyed by the character object, so nothing outlives the state it belongs to.
const pending = new WeakMap<Character, { by: Character; die: number; type: string }>();

/** Extra Attack: two weapon attacks per Attack action from level 5 (combat.ts counts them). */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-monk') ? 2 : 1;
}

/** Marks "attacked with a monk weapon this turn"; Martial Arts DEX for monk weapons; Shadow Step's
 *  advantage; attacking ends Tranquility; Purity of Body takes away a poisoned disadvantage. */
export function attack(x: AttackInfo) {
  const { ctx, att, a } = x;
  if (!a.spell && MONK_WEAPON.test(a.name) && ctx.state.combat && turnInfo(ctx.state).charId === att.id && hasFeature(att, 'martial-arts')) (att.resources ??= {})._monkAtk = stamp(ctx.state);
  const d = dexEdge(att, a);
  if (d) x.bonus += `+${d}`;
  if (has(att, 'shadow step') && a.melee) {
    x.adv(1, 'shadow-step');
    dropConds(att, y => y === 'shadow step');
  }
  dropConds(att, y => y === 'tranquility');
  if (has(att, 'poisoned') && hasFeature(att, 'purity-of-body')) {
    dropConds(att, y => y === 'poisoned');
    if (!has(att, 'prone') && !has(att, 'restrained')) x.adv(1, 'purity-of-body'); // cancels the 'hindered' already counted
  }
}

/** Tranquility (sanctuary): a hostile attacker makes a WIS save against the monk's ki DC or misses.
 *  shortcut: a natural 20 still hits, and spells that don't roll to hit ignore it. */
export function rolled(x: RolledInfo) {
  const { ctx, att, tgt } = x;
  if (!has(tgt, 'tranquility') || !hostile(att, tgt) || x.nat === 20) return;
  const dc = statsOf(tgt).spellDc, sv = saveRoll(ctx, att, 'wis');
  const p = { name: name(att), target: name(tgt), sv, dc };
  if (sv >= dc) ctx.log('roll', msg('log.monkTranqOk', p), { who: name(tgt) });
  else {
    x.total = -99;
    ctx.log('roll', msg('log.monkTranqFail', p), { who: name(tgt) });
  }
}

/** Stunning Strike (toggled on): a melee weapon hit spends 1 ki; CON save or stunned until the end of the
 *  monk's next turn (resources[`_stun:<id>`] = the turn stamp, see turnEnd). */
export function attacked(x: AttackedInfo) {
  const { ctx, att, tgt, a } = x;
  if (!x.hit || x.out.held || a.spell || !a.melee || !has(att, 'stunning strike') || isOut(tgt)) return;
  if (kiOf(att) < 1) return;
  att.resources!.ki = (att.resources!.ki || 0) + 1;
  dropConds(att, y => y === 'stunning strike');
  const dc = statsOf(att).spellDc, sv = saveRoll(ctx, tgt, 'con', ['stunned']);
  if (sv < dc) {
    addCond(tgt, 'stunned');
    att.resources![`_stun:${tgt.id}`] = stamp(ctx.state);
  }
  ctx.log('roll', msg(sv < dc ? 'log.monkStunFail' : 'log.monkStunOk', { name: name(tgt), sv, dc }), { who: name(att) });
}

/** Casting a spell ends Tranquility and Cloak of Shadows. */
export function cast(x: CastInfo) {
  const c = x.c;
  dropConds(c, y => y === 'tranquility');
  if (c.resources?._cloak) {
    delete c.resources._cloak;
    dropConds(c, y => y === 'invisible');
  }
}

/** Evasion: a DEX save for half takes none on a success, half on a failure (the rogue's hook, reused). */
export function saveDamage(x: SaveDamageInfo) {
  if (x.ab !== 'dex' || !x.half || !hasFeature(x.c, 'evasion-monk')) return x.amount;
  const n = Math.min(x.amount, x.saved ? 0 : Math.floor(x.rolled / 2));
  if (n !== x.amount) x.ctx.log('act', msg('log.monkEvasion', { target: name(x.c), dmg: n, was: x.amount }), { who: name(x.c) });
  return n;
}

/** Martial Arts DEX damage, Fangs of the Fire Snake's extra fire, and Deflect Missiles (the reaction is
 *  taken by itself when a ranged weapon attack hits; the reduction comes in `damaged`). */
export function hit(x: HitInfo) {
  const { ctx, att, tgt, a } = x;
  const d = dexEdge(att, a);
  if (d) x.extra(`+${d}`, 'martial-arts');
  if (has(att, 'fire snake') && UNARMED.test(a.name) && att.resources?._fangs !== stamp(ctx.state) && kiOf(att) >= 1) {
    att.resources!.ki = (att.resources!.ki || 0) + 1;
    att.resources!._fangs = stamp(ctx.state);
    x.extra('+1d10', 'fire-snake');
  }
  if (!a.melee && !a.spell && hasFeature(tgt, 'deflect-missiles') && canReact(ctx, tgt)) {
    // shortcut: always taken (it only costs the reaction, which an opportunity attack could want); ask first once classes can hold a hit like Shield
    const die = Number(/\d*d(\d+)/.exec(a.dmg)?.[1]) || 6;
    pending.set(tgt, { by: att, die, type: a.type });
  } else pending.delete(tgt);
}

/** Deflect Missiles: 1d10 + DEX + monk level less; at 0 the missile is caught and may go back for 1 ki
 *  (the player is asked; NPCs and AI-played monks throw it at once). */
export function damaged(x: DamageInfo) {
  if (x.type === 'poison' && hasFeature(x.c, 'purity-of-body')) return 0; // Purity of Body
  const p = pending.get(x.c);
  if (!p) return x.amount;
  pending.delete(x.c);
  const { ctx, c } = x, who = name(c);
  const cut = rollEv(ctx, who, 'Deflect Missiles', `1d10${signed(mod(c.sheet.abilities.dex) + lvl(c))}`).total;
  const left = Math.max(0, x.amount - cut);
  ctx.log('act', msg('log.monkDeflect', { n: x.amount - left }), { who });
  if (!left) {
    ctx.log('act', msg('log.monkCatch'), { who });
    const res = (c.resources ??= {});
    res._caught = p.die;
    res._caughtType = Math.max(0, TYPES.indexOf(p.type));
    const me = bodies(ctx.state).find(b => b.c.id === c.id)?.t, them = bodies(ctx.state).find(b => b.c.id === p.by.id)?.t;
    if (me && them && kiOf(c) >= 1 && !isOut(p.by)) {
      if (asks(ctx, c)) offerReaction(ctx, c, 'deflect-missiles', p.by); // the same reaction: asked before it's marked spent
      else if (gap(ctx.state, me, them) <= 60) throwBack(ctx, c, me, [them]);
    }
  }
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
  return left;
}

export function turnStart(ctx: Ctx, c: Character) {
  pending.delete(c);
  if (has(c, 'no reactions')) {
    const eco = ctx.state.combat?.economy[c.id];
    if (eco) eco.reaction = false; // Open Hand Technique holds through its turn
  }
  if (c.resources?._caught) {
    delete c.resources._caught; // a caught missile not thrown back by now is just held
    delete c.resources._caughtType;
  }
  // shortcut: Purity of Body drops poisoned at the monk's turn start (and before its attacks), not the moment it lands
  if (hasFeature(c, 'purity-of-body')) dropConds(c, x => x === 'poisoned');
}

/** Fangs of the Fire Snake and Shadow Step's advantage end with the turn; an addled foe gets its reactions
 *  back, and a stunned one comes to, at the end of the monk's next turn; Cloak of Shadows ends in bright light. */
export function turnEnd(ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'fire snake' || x === 'shadow step');
  const now = stamp(ctx.state), res = c.resources;
  for (const k of Object.keys(res || {})) {
    if (!k.startsWith('_stun:') || res![k] === now) continue;
    const tc = ctx.state.characters[k.slice(6)];
    if (tc) dropConds(tc, x => x === 'stunned');
    delete res![k];
  }
  if (res?._cloak) {
    const me = bodies(ctx.state).find(b => b.c.id === c.id)?.t;
    if (!has(c, 'invisible') || !me || lightAt(ctx.state, me.x, me.y) >= 2) {
      delete res._cloak;
      dropConds(c, x => x === 'invisible');
    }
  }
  const at = c.resources?._addled;
  if (at !== undefined && at !== stamp(ctx.state)) {
    delete c.resources!._addled;
    // shortcut: frees every addled creature (one Open Hand monk per fight assumed), track the source when two meet
    for (const x of Object.values(ctx.state.characters)) dropConds(x, y => y === 'no reactions');
  }
}

/** Fight-only marks don't outlast a rest; a stunned foe comes to; Tranquility starts after a long rest. */
export function rest(ctx: Ctx, c: Character, kind?: string) {
  dropConds(c, x => x === 'no reactions' || x === 'fire snake' || x === 'shadow step' || x === 'stunning strike');
  if (c.resources) {
    for (const k of Object.keys(c.resources)) {
      if (!k.startsWith('_stun:')) continue;
      const tc = ctx.state.characters[k.slice(6)];
      if (tc) dropConds(tc, x => x === 'stunned');
      delete c.resources[k];
    }
    if (c.resources._cloak) dropConds(c, x => x === 'invisible');
    for (const k of ['_addled', '_caught', '_caughtType', '_monkAtk', '_fangs', '_cloak']) delete c.resources[k];
  }
  if (kind === 'long' && hasFeature(c, 'tranquility')) addCond(c, 'tranquility');
}
