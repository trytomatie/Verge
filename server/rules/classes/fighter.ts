// Fighter behaviour (data and the maneuver design: shared/classes/fighter.ts). Hooks: server/rules/classes.ts.
// Fighting styles (two for a Champion at 10), Extra Attack, Indomitable, Improved Critical, Remarkable Athlete,
// Battle Master maneuvers and Know Your Enemy, Weapon Bond, War Magic, Eldritch Strike.
// Scratch values in Character.resources: _cantripAt (turn stamp of the last cantrip cast with the action: War
// Magic). On a creature hit by an Eldritch Knight: `_eldritch-struck:<fighter id>` (1, then 2 once the fighter's
// next turn began; gone at its end or on the first save against that fighter's spell).
// Levels 13-20: _surgeAt (turn stamp of the last Action Surge: once a turn), _charge (turn stamp: Arcane Charge's
// teleport still open after that surge).
import { ARMED, KNOW, hasShield, indomitableUses, supDieOf, supLeft } from '../../../shared/classes/fighter.ts';
import { boxesSee } from '../../../shared/vision.ts';
import { featPicks } from '../../../shared/classes/common.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { hasFeature, used, weaponsOf, humanPlays, clsLevel, levelOf } from '../../../shared/hotbar.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { SKILLS, SPELLS, acOf, checkBonus, mod, speedOf, statsOf, weaponInfo } from '../../../shared/spells.ts';
import type { Ability, Attack, Character, Id, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { hooks as classHooks, offerReaction, spendUse, type AttackInfo, type AttackedInfo, type CastInfo, type CastingInfo, type HitInfo, type RolledInfo, type RollInfo, type SavedInfo, type UseOpts } from '../classes.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, bodies, damage, dropConds, freeAt, adjFt, ftPer, sizeSq, gap, has, heal, hostile, isOut, name, rollEv, saveRoll, stamp, forced } from '../core.ts';

/* ------------------------------------------------------------------ helpers */

const TWO_HANDED = /greatsword|greataxe|maul|glaive|halberd|pike|lance|greatclub/i;
const VERSATILE = /longsword|battleaxe|warhammer|quarterstaff|spear|trident/i;
const NATURAL = /bite|claw|slam|tail|horn|tentacle|sting|gore|talon|fist|unarmed|hoof|tusk|beak|pseudopod|touch|spit|breath/i;
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];

/** Fighting styles in use: the first one, the Champion's Additional Fighting Style from level 10, and the feat
 *  Fighting Initiate's for anyone (a paladin's or ranger's own style is their module's). */
const styled = (c: Character, st: string) =>
  (hasFeature(c, 'fighting-style') && c.sheet.choices?.['fighting-style'] === st) || (hasFeature(c, 'additional-fighting-style') && c.sheet.choices?.['additional-fighting-style'] === st) ||
  featPicks(c.sheet, 'fighting-initiate', 'style').includes(st);
const weaponOf = (c: Character, attackName: string) => weaponsOf(c).find(w => w.name === attackName);
const level = (c: Character) => clsLevel(c, 'fighter');
const die = (c: Character) => `1${supDieOf(c)}`;
/** Maneuver save DC: 8 + proficiency + STR or DEX. */
const dcOf = (c: Character) => 8 + statsOf(c).prof + Math.max(mod(c.sheet.abilities.str), mod(c.sheet.abilities.dex));
/** Knows the maneuver (a Battle Master's pick or Martial Adept's) and has a die left. */
const knows = (c: Character, id: string) => hasFeature(c, id) && supLeft(c) > 0;
const spendDie = (c: Character) => void ((c.resources ??= {})['combat-superiority'] = (c.resources['combat-superiority'] || 0) + 1);
/** A player at the table answers their own reactions; everyone else (AI, NPCs) decides at once. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !INCAP.some(x => has(c, x)) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
const spendReaction = (ctx: Ctx, c: Character) => {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
};
/** Immune to `cond` without putting it on (a maneuver's own condition stands in for it: menaced = frightened). */
const immune = (ctx: Ctx, c: Character, cond: string) => !!(c.libraryId && ctx.state.library[c.libraryId]?.condImmune?.includes(cond)) || classHooks.immune(c, cond, ctx);
/** A melee weapon reaching `ft` (a real one before the unarmed strike). */
const meleeWeapon = (c: Character, ft = 0) => {
  const ws = weaponsOf(c).filter(w => weaponInfo(w).reach > 0 && weaponInfo(w).reach >= ft);
  return ws.find(w => !/unarmed/i.test(w.name)) || ws[0];
};

// the readied maneuver: resources `_arm:<id>` (one at a time)
const armedOf = (c: Character) => ARMED.find(id => c.resources?.[`_arm:${id}`]);
const unarm = (c: Character) => {
  for (const k of Object.keys(c.resources || {})) if (k.startsWith('_arm:')) delete c.resources![k];
};

// marks a maneuver leaves on a creature: the condition (shown) + `_<cond>:<fighter id>` in its resources;
// false when the creature is immune (core addCond: stat block, class hooks, auras)
const mark = (ctx: Ctx, x: Character, cond: string, by: Id) => {
  if (!addCond(x, cond, ctx)) return false;
  (x.resources ??= {})[`_${cond}:${by}`] = 1;
  return true;
};
const markers = (x: Character, cond: string) => Object.keys(x.resources || {}).filter(k => k.startsWith(`_${cond}:`)).map(k => k.slice(cond.length + 2));
const markedBy = (x: Character, cond: string, by?: Id) => has(x, cond) && markers(x, cond).some(m => !by || m === by);
const unmark = (x: Character, cond: string, by: Id) => {
  if (x.resources) delete x.resources[`_${cond}:${by}`];
  if (!markers(x, cond).length) dropConds(x, y => y === cond);
};
const unmarkIf = (x: Character, cond: string, by: Id) => {
  if (x.resources?.[`_${cond}:${by}`] !== undefined) unmark(x, cond, by);
};

// the attack in progress (the hooks of one attack run one after another, synchronously)
let cur: { att: Id; mv?: string; feint?: boolean; bonus?: string; fired?: boolean } | undefined;
// an attack a feature makes itself (Riposte, Lunging, Commander's Strike): its die goes on the damage
let pending: { att: Id; label: string } | undefined;

function strike(ctx: Ctx, c: Character, me: Token, w: Attack, t: Token, label: string) {
  pending = { att: c.id, label };
  try {
    return weaponAttack(ctx, c, me, w, t);
  } finally {
    pending = undefined;
  }
}

function saveLine(ctx: Ctx, c: Character, t: Character, mv: string, ab: Ability) {
  const dc = dcOf(c), sv = saveRoll(ctx, t, ab, undefined, dc), ok = sv >= dc;
  ctx.log('roll', msg('log.mvSave', { _mv: `maneuver.${mv}`, name: name(t), _ab: `ab.${ab}`, sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  return ok;
}

/** Moves a token up to `ft` straight away from `from`, square by square while there is room. */
function shove(ctx: Ctx, t: Token, from: Token, ft: number) {
  const s = ctx.state;
  let dx = Math.sign(t.x - from.x);
  const dy = Math.sign(t.y - from.y);
  if (!dx && !dy) dx = 1;
  let x = t.x, y = t.y, n = 0;
  for (let i = 0; i < Math.floor(ft / ftPer(s)); i++) {
    if (!freeAt(s, x + dx, y + dy, t.size, t.id)) break;
    x += dx;
    y += dy;
    n++;
  }
  if (n) forced(ctx, t, x, y);
  return n * ftPer(s);
}

/* --------------------------------------------------------------------- use */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts = {}): Result {
  const s = ctx.state, who = name(c);
  const eco = s.combat?.economy[c.id];
  switch (f.id) {
    case 'war-magic': {
      if (c.resources?._cantripAt !== stamp(s)) return refuse(hasFeature(c, 'improved-war-magic') ? 'err.warMagicSpell' : 'err.warMagic');
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      // a weapon that reaches, else one with the range (a real weapon before the unarmed strike)
      const d = gap(s, me, r.t), ws = [...weaponsOf(c)].sort((a, b) => Number(/unarmed/i.test(a.name)) - Number(/unarmed/i.test(b.name)));
      const w = ws.find(w => weaponInfo(w).reach >= d) || ws.find(w => (weaponInfo(w).range?.[1] || 0) >= d) || ws[0];
      if (!w) return refuse('err.noMeleeWeapon');
      delete c.resources!._cantripAt;
      ctx.log('act', msg('log.warMagic'), { who });
      return weaponAttack(ctx, c, me, w, r.t);
    }
    case 'know-your-enemy': {
      if (s.combat) return refuse('err.knowFight');
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.pickTarget');
      const [a, b, more] = String(opts.item || '').split(/[+,]/).map(k => k.trim());
      if (!KNOW.includes(a) || !KNOW.includes(b) || a === b || more !== undefined) return refuse('err.knowPick');
      const val = (x: Character, k: string) =>
        k === 'ac' ? acOf(x) : k === 'hp' ? x.sheet.hp.cur : k === 'levels' ? (x.sheet.classId ? statsOf(x).level : 0) : k === 'fighter' ? levelOf(x, 'fighter') : x.sheet.abilities[k as Ability];
      const cmp = (k: string) => (val(r.c, k) === val(c, k) ? 'equal' : val(r.c, k) > val(c, k) ? 'superior' : 'inferior');
      // the DM's answer, as the narrator: only the comparison, never the creature's numbers
      ctx.log('narr', msg('log.knowEnemy', { who, name: name(r.c), _a: `know.${a}`, _ra: `know.${cmp(a)}`, _b: `know.${b}`, _rb: `know.${cmp(b)}` }));
      return { data: { [a]: cmp(a), [b]: cmp(b) } };
    }
    case 'second-wind': {
      if (c.sheet.hp.cur >= c.sheet.hp.max) return refuse('err.fullHp', { name: name(c) }); // nothing to heal: keep the use
      const r = rollEv(ctx, who, 'Second Wind', `1d10+${level(c)}`);
      heal(ctx, c, r.total, 'Second Wind');
      spendUse(c, f);
      return { data: { healed: r.total } };
    }
    case 'action-surge': {
      const r = (c.resources ??= {});
      if (s.combat && r._surgeAt === stamp(s)) return refuse('err.surgeOnce'); // two uses at 17, still one a turn
      if (eco) eco.action = true;
      spendUse(c, f);
      r._surgeAt = stamp(s);
      if (hasFeature(c, 'arcane-charge')) r._charge = stamp(s);
      ctx.log('act', msg('log.surges'), { who });
      return { data: { done: f.id } };
    }
    case 'arcane-charge': {
      if (c.resources?._charge !== stamp(s)) return refuse('err.arcaneCharge');
      const at = opts.at, sc = scene(s);
      if (!at || !sc) return refuse('err.arcaneChargeAt');
      const [x, y] = at.map(Math.round), to = { x, y, size: me.size };
      const ft = gap(s, me, to);
      if (ft > 30 || !freeAt(s, x, y, me.size, me.id) || !boxesSee(sc, me, to)) return refuse('err.arcaneChargeAt');
      delete c.resources!._charge;
      ctx.emit({ type: 'fx', fx: 'misty step', from: me.id, at: [x, y] });
      Object.assign(me, { x, y });
      ctx.log('act', msg('log.arcaneCharge', { ft }), { who });
      return { data: { done: f.id, at: [x, y] } };
    }
    case 'weapon-bond':
      dropConds(c, x => x === 'disarmed');
      ctx.log('act', msg('log.bond'), { who });
      return { data: { done: f.id } };
    case 'maneuvering-attack': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id || hostile(c, r.c)) return refuse('err.allyOnly');
      for (const x of Object.values(s.characters)) if (x.resources) delete x.resources[`_ally:${c.id}`];
      if (armedOf(c) !== f.id) (r.c.resources ??= {})[`_ally:${c.id}`] = 1;
      break; // readied (or put away) below
    }
    case 'evasive-footwork': {
      const n = rollEv(ctx, who, 'Evasive Footwork', die(c)).total;
      spendDie(c);
      (c.resources ??= {})._evasive = n;
      addCond(c, 'evasive', ctx);
      ctx.log('act', msg('log.footwork', { n }), { who });
      return { data: { ac: n } };
    }
    case 'feinting-attack': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (!hostile(c, r.c)) return refuse('err.enemyOnly');
      spendDie(c);
      if (mark(ctx, r.c, 'feinted', c.id)) ctx.log('act', msg('log.feints', { name: name(r.c) }), { who });
      return { data: { feinted: name(r.c) } };
    }
    case 'rally': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id || hostile(c, r.c)) return refuse('err.allyOnly');
      const n = Math.max(0, rollEv(ctx, who, 'Rally', die(c)).total + mod(c.sheet.abilities.cha));
      spendDie(c);
      r.c.sheet.hp.temp = Math.max(r.c.sheet.hp.temp, n); // temporary hit points don't stack
      ctx.log('act', msg('log.rally', { name: name(r.c), n }), { who });
      return { data: { temp: n } };
    }
    case 'lunging-attack': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      const w = meleeWeapon(c);
      if (!w) return refuse('err.noMeleeWeapon');
      spendDie(c);
      return strike(ctx, c, me, { ...w, range: `reach ${weaponInfo(w).reach + 5} ft` }, r.t, f.id);
    }
    case 'commanders-strike': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id || hostile(c, r.c)) return refuse('err.allyOnly');
      if (eco && !eco.action) return refuse('err.actionNeeded');
      if (!canReact(ctx, r.c)) return refuse('err.reactionUsed');
      // the ally's opening: the nearest enemy in reach of a melee weapon, else in range of a ranged one
      const foes = bodies(s).filter(b => hostile(r.c, b.c) && !isOut(b.c)).sort((a, b) => gap(s, r.t, a.t) - gap(s, r.t, b.t));
      let pick: { w: Attack; t: Token } | undefined;
      for (const b of foes) {
        const d = gap(s, r.t, b.t), ws = weaponsOf(r.c);
        const w = ws.find(w => weaponInfo(w).reach >= d) || ws.find(w => !weaponInfo(w).reach && (weaponInfo(w).range?.[1] || 0) >= d);
        if (w) {
          pick = { w, t: b.t };
          break;
        }
      }
      if (!pick) return refuse('err.noOpening', { name: name(r.c) });
      if (eco) eco.action = false;
      spendDie(c);
      spendReaction(ctx, r.c);
      ctx.log('act', msg('log.commands', { name: name(r.c) }), { who });
      return strike(ctx, r.c, r.t, pick.w, pick.t, f.id);
    }
    case 'riposte': {
      const t = targets[0], tc = t && charOfToken(s, t.id);
      if (!t || !tc || c.resources?._riposte !== stamp(s)) return refuse('err.noRiposte');
      const w = meleeWeapon(c, gap(s, me, t));
      if (!w) return refuse('err.noMeleeWeapon');
      delete c.resources!._riposte;
      spendDie(c);
      ctx.log('act', msg('log.riposte', { name: name(tc) }), { who });
      return strike(ctx, c, me, w, t, f.id);
    }
    case 'parry': {
      const taken = c.resources?._parry || 0;
      if (!taken || c.resources?._parryAt !== stamp(s)) return refuse('err.noParry');
      delete c.resources!._parry;
      const n = Math.min(taken, Math.max(0, rollEv(ctx, who, 'Parry', die(c)).total + mod(c.sheet.abilities.dex)));
      spendDie(c);
      ctx.log('act', msg('log.parry', { n }), { who });
      heal(ctx, c, n, 'Parry'); // the player was asked after the hit landed: the parried part comes back
      return { data: { parried: n } };
    }
  }
  if (ARMED.includes(f.id)) {
    const was = armedOf(c);
    unarm(c);
    if (was === f.id) {
      ctx.log('act', msg('log.mvStow', { _mv: `maneuver.${f.id}` }), { who });
      return { data: { ready: null } };
    }
    (c.resources ??= {})[`_arm:${f.id}`] = 1;
    ctx.log('act', msg('log.mvReady', { _mv: `maneuver.${f.id}` }), { who });
    return { data: { ready: f.id } };
  }
  return refuse('err.featPassive', { name: f.name });
}

/* ------------------------------------------------------------------- hooks */

export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  cur = { att: att.id };
  const w = a.spell ? undefined : weaponOf(att, a.name);
  if (!a.spell && hasFeature(att, 'improved-critical')) x.critOn = Math.min(x.critOn, hasFeature(att, 'superior-critical') ? 18 : 19);
  // Archery: ranged weapons (not thrown melee weapons)
  if (w && styled(att, 'archery') && !weaponInfo(w).reach) x.bonus += '+2';
  // the maneuver riding on this attack: a feature's own (Riposte...), else the readied one
  if (pending?.att === att.id) cur.bonus = pending.label;
  else if (!a.spell) cur.mv = armedOf(att);
  if (markedBy(tgt, 'feinted', att.id)) {
    x.adv(1, 'feint');
    cur.feint = true;
    unmark(tgt, 'feinted', att.id);
  }
  const other = has(tgt, 'distracted') ? markers(tgt, 'distracted').find(by => by !== att.id) : undefined;
  if (other) {
    x.adv(1, 'distracted');
    unmark(tgt, 'distracted', other);
  }
  if (has(att, 'goaded') && markers(att, 'goaded').some(by => by !== tgt.id)) x.adv(-1, 'goaded');
  if (markedBy(att, 'menaced')) x.adv(-1, 'menaced');
  // Disarmed: fights with its fists until it picks the weapon up
  if (has(att, 'disarmed') && !a.spell && !NATURAL.test(a.name)) {
    a.dmg = String(Math.max(1, 1 + mod(att.sheet.abilities.str)));
    a.type = 'bludgeoning';
  }
  // Protection: a fighter with a shield next to the target gives the attacker disadvantage (reaction).
  // shortcut: used by itself for players too (the roll can't wait for an answer), add a toggle if it bothers anyone
  for (const b of bodies(s)) {
    if (b.c.id === att.id || b.c.id === tgt.id || !styled(b.c, 'protection') || !hasShield(b.c)) continue;
    if (hostile(b.c, tgt) || !hostile(b.c, att) || !canReact(ctx, b.c) || gap(s, b.t, x.ttok) > adjFt(s)) continue;
    spendReaction(ctx, b.c);
    x.adv(-1, 'protection');
    ctx.log('act', msg('log.protects', { name: name(tgt) }), { who: name(b.c) });
    break;
  }
}

/** Precision Attack: a readied one adds the die when the roll would miss. */
export function rolled(x: RolledInfo) {
  const { att } = x;
  if (cur?.att !== att.id || cur.mv !== 'precision-attack' || x.nat === 1 || x.nat >= x.critOn || x.total >= x.ac || !supLeft(att)) return;
  const n = rollEv(x.ctx, name(att), 'Precision Attack', die(att)).total;
  spendDie(att);
  unarm(att);
  cur.mv = undefined;
  x.total += n;
  x.ctx.log('roll', msg('log.precision', { n, total: x.total }), { who: name(att) });
}

export function hit(x: HitInfo) {
  const { att, a } = x;
  const w = a.spell ? undefined : weaponOf(att, a.name);
  const st = (x: string) => styled(att, x);
  if (w && a.melee && !/unarmed/i.test(w.name)) {
    // Great Weapon Fighting: two-handed (or versatile without a shield) melee weapons reroll 1s and 2s
    if (st('great-weapon') && (TWO_HANDED.test(w.name) || (VERSATILE.test(w.name) && !hasShield(att)))) x.reroll = Math.max(x.reroll, 2);
    // Dueling: a melee weapon that isn't two-handed, with no weapon in the other hand
    if (st('dueling') && !TWO_HANDED.test(w.name) && !att.sheet.attacks.some(o => o.hand === 'off')) x.extra('+2', 'dueling');
  }
  // Two-Weapon Fighting: the off-hand attack (equipment builds it without a positive modifier) gets it back
  if (w && st('two-weapon') && a.offHand) {
    const ab = att.sheet.abilities;
    const m = a.finesse ? Math.max(mod(ab.str), mod(ab.dex)) : mod(weaponInfo(w).reach ? ab.str : ab.dex);
    if (m > 0) x.extra(`+${m}`, 'two-weapon');
  }
  if (cur?.att !== att.id) return;
  if (cur.bonus) x.extra(`+${die(att)}`, cur.bonus); // Riposte, Lunging, Commander's Strike (die spent already)
  if (cur.feint) x.extra(`+${die(att)}`, 'feinting-attack');
  const mv = cur.mv;
  if (!mv || mv === 'precision-attack' || !supLeft(att)) return;
  if (mv === 'sweeping-attack') {
    if (!a.melee || !sweepTarget(x)) return; // nobody to sweep: stays readied
  } else x.extra(`+${die(att)}`, mv);
  spendDie(att);
  unarm(att);
  cur.fired = true;
}

/** Sweeping Attack: another enemy next to the target and in the attacker's reach. */
function sweepTarget(x: AttackInfo) {
  const s = x.ctx.state, w = weaponOf(x.att, x.a.name);
  const reach = (w && weaponInfo(w).reach) || adjFt(s);
  return bodies(s).find(b => b.c.id !== x.tgt.id && b.c.id !== x.att.id && hostile(x.att, b.c) && !isOut(b.c) && gap(s, b.t, x.ttok) <= adjFt(s) && gap(s, x.atok, b.t) <= reach);
}

/** After the attack line: maneuver riders, Riposte and Parry. */
export function attacked(x: AttackedInfo) {
  const { att, tgt, ctx, out } = x, s = ctx.state;
  const c = cur;
  cur = undefined;
  if (c?.att === att.id && c.fired && c.mv && !out.miss) rider(x, c.mv);
  // Eldritch Strike: a weapon hit sets up disadvantage on the target's next save against this fighter's spell
  if (!out.miss && !x.a.spell && att.id !== tgt.id && hasFeature(att, 'eldritch-strike') && weaponOf(att, x.a.name) && !isOut(tgt)) {
    if (mark(ctx, tgt, 'eldritch-struck', att.id)) ctx.log('act', msg('log.eldritchStrike', { name: name(tgt) }), { who: name(att) });
  }
  if (!x.a.melee || x.a.spell || att.id === tgt.id) return;
  const { ttok, atok } = x;
  // Riposte: a melee attack missed the fighter
  if (out.miss && knows(tgt, 'riposte') && canReact(ctx, tgt) && !isOut(att)) {
    const w = meleeWeapon(tgt, gap(s, ttok, atok));
    if (!w) return;
    (tgt.resources ??= {})._riposte = stamp(s);
    if (asks(ctx, tgt)) return void offerReaction(ctx, tgt, 'riposte', att);
    delete tgt.resources._riposte;
    spendDie(tgt);
    spendReaction(ctx, tgt);
    ctx.log('act', msg('log.riposte', { name: name(att) }), { who: name(tgt) });
    strike(ctx, tgt, ttok, w, atok, 'riposte');
    return;
  }
  // Parry: a melee hit on the fighter
  if (!out.miss && !out.held && out.damage > 0 && knows(tgt, 'parry') && canReact(ctx, tgt)) {
    if (asks(ctx, tgt)) {
      Object.assign((tgt.resources ??= {}), { _parry: out.damage, _parryAt: stamp(s) });
      return void offerReaction(ctx, tgt, 'parry', att);
    }
    const n = Math.min(out.damage, Math.max(0, rollEv(ctx, name(tgt), 'Parry', die(tgt)).total + mod(tgt.sheet.abilities.dex)));
    spendDie(tgt);
    spendReaction(ctx, tgt);
    out.damage -= n;
    ctx.log('act', msg('log.parry', { n }), { who: name(tgt) });
  }
}

/** What a maneuver does after its hit (its damage die is on the hit already). */
function rider(x: AttackedInfo, mv: string) {
  const { att, tgt, ctx, out } = x, s = ctx.state, ttok = x.ttok;
  if (!out.held && out.damage >= tgt.sheet.hp.cur + tgt.sheet.hp.temp) return; // the hit drops it anyway
  const big = sizeSq(s, ttok) > 2; // Huge or larger
  switch (mv) {
    case 'trip-attack':
      if (big || saveLine(ctx, att, tgt, mv, 'str') || !addCond(tgt, 'prone', ctx)) return;
      ctx.log('act', msg('log.tripped', { name: name(tgt) }));
      return;
    case 'pushing-attack': {
      if (big || saveLine(ctx, att, tgt, mv, 'str')) return;
      const ft = shove(ctx, ttok, x.atok, 15);
      if (ft) ctx.log('act', msg('log.pushed', { name: name(tgt), ft }));
      return;
    }
    case 'disarming-attack':
      if (saveLine(ctx, att, tgt, mv, 'str')) return;
      if (hasFeature(tgt, 'weapon-bond')) return void ctx.log('act', msg('log.bondHolds', { name: name(tgt) }));
      if (!addCond(tgt, 'disarmed', ctx)) return;
      ctx.log('act', msg('log.disarmedNow', { name: name(tgt) }));
      return;
    case 'goading-attack':
      if (saveLine(ctx, att, tgt, mv, 'wis') || !mark(ctx, tgt, 'goaded', att.id)) return;
      ctx.log('act', msg('log.isCond', { name: name(tgt), _cond: 'cond.goaded' }));
      return;
    case 'menacing-attack': // frightened: whatever keeps that off (stat block, Aura of Courage, Mindless Rage) keeps this off
      if (saveLine(ctx, att, tgt, mv, 'wis') || immune(ctx, tgt, 'frightened') || !mark(ctx, tgt, 'menaced', att.id)) return;
      ctx.log('act', msg('log.isCond', { name: name(tgt), _cond: 'cond.menaced' }));
      return;
    case 'distracting-strike':
      if (!mark(ctx, tgt, 'distracted', att.id)) return;
      ctx.log('act', msg('log.isCond', { name: name(tgt), _cond: 'cond.distracted' }));
      return;
    case 'sweeping-attack': {
      const b = sweepTarget(x);
      if (!b) return;
      if (x.total < acOf(b.c)) return void ctx.log('roll', msg('log.sweepMiss', { name: name(b.c) }), { who: name(att) });
      const n = rollEv(ctx, name(att), 'Sweeping Attack', die(att)).total;
      ctx.log('roll', msg('log.sweep', { name: name(b.c), n }), { who: name(att) });
      damage(ctx, b.c, n, { type: x.a.type || undefined });
      return;
    }
    case 'maneuvering-attack': {
      const ally = Object.values(s.characters).find(c => c.resources?.[`_ally:${att.id}`]);
      const at = ally && tokenOfChar(s, ally.id);
      if (!ally || !at) return;
      delete ally.resources![`_ally:${att.id}`];
      if (!canReact(ctx, ally)) return;
      spendReaction(ctx, ally);
      // shortcut: the ally steps straight away from the target (no square to pick), until a move prompt exists
      const ft = shove(ctx, at, ttok, Math.floor(speedOf(ally) / 2));
      ctx.log('act', msg('log.stepsAway', { name: name(ally), ft }));
      return;
    }
  }
}

/** Menacing Attack = frightened: disadvantage on ability checks (on attacks: in `attack`). */
export function roll(x: RollInfo) {
  const { c } = x;
  if (x.kind === 'check' && markedBy(c, 'menaced')) x.adv(-1, 'menaced');
  // Relentless (Battle Master 15): initiative with no superiority dice left brings one back
  if (x.kind === 'init' && hasFeature(c, 'relentless-bm') && supLeft(c) === 0 && used(c, 'combat-superiority') > 0) {
    c.resources!['combat-superiority'] -= 1;
    x.ctx.log('act', msg('log.relentlessBm'), { who: name(c) });
  }
  // Remarkable Athlete: half proficiency (rounded up) on STR / DEX / CON checks without proficiency, initiative too
  if (x.kind !== 'save' && ['str', 'dex', 'con'].includes(x.ability) && hasFeature(c, 'remarkable-athlete')) {
    const p = statsOf(c).prof, sh = c.sheet;
    const prof = x.kind === 'check' && x.key in SKILLS && (sh.profs ? sh.profs.skills.includes(x.key) : checkBonus(sh, x.key) - mod(sh.abilities[x.ability]) >= p);
    if (!prof) x.bonus += `+${Math.ceil(p / 2)}`;
  }
  // Eldritch Strike: the save against the marking fighter's spell, as it is cast or as a repeat save
  if (x.kind === 'save' && has(c, 'eldritch-struck') && !x.against?.includes('concentration')) {
    const by = markers(c, 'eldritch-struck').find(id => {
      const k = x.ctx.state.characters[id];
      // shortcut: a repeat save counts when the fighter holds a spell on it that saves with this ability
      return casters.get(x.ctx) === id || !!k?.effects?.some(e => e.save?.ab === x.ability && e.targets.includes(c.id));
    });
    if (by) {
      x.adv(-1, 'eldritch-strike');
      unmark(c, 'eldritch-struck', by);
    }
  }
}

/** Who is casting a spell in this action (Eldritch Strike), from `casting` to `cast`. */
const casters = new WeakMap<Ctx, Id>();
export function casting(x: CastingInfo) {
  casters.set(x.ctx, x.c.id);
}

/** War Magic: a cantrip cast with the action opens the bonus-action weapon attack this turn. */
export function cast(x: CastInfo) {
  casters.delete(x.ctx);
  const sp = SPELLS[x.key];
  // Improved War Magic (18): any spell cast with the action opens it, not only a cantrip
  if (sp?.time === 'action' && hasFeature(x.c, 'war-magic') && (sp.lvl === 0 || hasFeature(x.c, 'improved-war-magic'))) (x.c.resources ??= {})._cantripAt = stamp(x.ctx.state);
}

/** War Magic reaches as far as the fighter's longest weapon (no walking up to a target a bow can hit). */
export function entry(_ctx: Ctx, c: Character, e: HotbarEntry) {
  if (e.id === 'feat:war-magic') e.rangeFt = Math.max(5, ...weaponsOf(c).map(w => Math.max(weaponInfo(w).reach, weaponInfo(w).range?.[1] || 0)));
}

/** Extra Attack: two weapon attacks per Attack action at 5, three at 11, four at 20. */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-3') ? 4 : hasFeature(c, 'extra-attack-2') ? 3 : hasFeature(c, 'extra-attack') ? 2 : 1;
}

/** Indomitable: a failed save (with a known DC) is rolled again by itself while uses are left; the new roll counts. */
export function saved(x: SavedInfo) {
  const { c } = x;
  if (!hasFeature(c, 'indomitable') || used(c, 'indomitable') >= Math.max(1, indomitableUses(level(c)))) return x.total;
  (c.resources ??= {}).indomitable = used(c, 'indomitable') + 1;
  x.ctx.log('act', msg('log.indomitable', { _ab: `ab.${x.ab}` }), { who: name(c) });
  return x.again();
}

export function turnStart(ctx: Ctx, c: Character) {
  // Survivor (Champion 18): at half HP or less, but above 0, regain 5 + CON modifier
  const hp = c.sheet.hp;
  if (hp.cur > 0 && hp.cur <= hp.max / 2 && !has(c, 'dead') && hasFeature(c, 'survivor')) {
    const n = Math.max(0, 5 + mod(c.sheet.abilities.con));
    ctx.log('act', msg('log.survivor', { n }), { who: name(c) });
    heal(ctx, c, n, 'Survivor');
  }
  for (const x of Object.values(ctx.state.characters)) {
    unmarkIf(x, 'distracted', c.id); // until the start of the fighter's next turn
    for (const k of ['goaded', 'menaced', 'eldritch-struck']) if (x.resources?.[`_${k}:${c.id}`] === 1) x.resources[`_${k}:${c.id}`] = 2; // the fighter's next turn began
  }
  // Disarmed: picks the weapon up, which costs half its movement
  if (has(c, 'disarmed')) {
    dropConds(c, x => x === 'disarmed');
    const eco = ctx.state.combat?.economy[c.id];
    if (eco) eco.moved += Math.floor(speedOf(c) / 2);
    ctx.log('act', msg('log.pickUp'), { who: name(c) });
  }
}

export function turnEnd(ctx: Ctx, c: Character) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const k of ['goaded', 'menaced', 'eldritch-struck']) if (x.resources?.[`_${k}:${c.id}`] === 2) unmark(x, k, c.id); // until the end of the fighter's next turn
    unmarkIf(x, 'feinted', c.id); // only this turn
  }
  unarm(c);
  dropConds(c, x => x === 'evasive');
}

/** A rest: maneuver and Eldritch Strike marks, readied maneuvers and War Magic's opening are gone. */
export function rest(_ctx: Ctx, c: Character) {
  for (const k of Object.keys(c.resources || {})) if (/^_(arm|ally|goaded|menaced|distracted|feinted|riposte|parry|evasive|eldritch-struck|cantripAt|surgeAt|charge)/.test(k)) delete c.resources![k];
  dropConds(c, x => x === 'eldritch-struck');
}
