// Barbarian behaviour (data: shared/classes/barbarian.ts). Hooks: server/rules/classes.ts.
// Scratch values in Character.resources (cleared by a long rest): _rageLeft (rounds), _rageAt (turn stamp the
// rage began), _fed (attacked a foe or took damage since the last turn end), _atk (stamp of the last own attack),
// _relentless (Relentless Rage tries since the last rest), `_ipx:<char id>` (that creature saved against Intimidating
// Presence: immune until a long rest). On the frightened creature: `_ipBy:<barbarian id>` (the round it was last
// frightened or kept frightened; on the target so a long rest of the barbarian doesn't lose it).
// Levels 13-20: _retaliate (turn stamp: a creature next to you just damaged you, Retaliation may answer), `_wolf:<char id>`
// (turn stamp of a raging melee weapon hit on that creature: Wolf Knockdown).
import { aspectOf, attunementOf, brutalDice, exhaustionOf, rageBonus, totemOf, wearsHeavy } from '../../../shared/classes/barbarian.ts';
import { mod } from '../../../shared/classes/common.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { hasFeature, turnInfo, weaponsOf, clsLevel, humanPlays } from '../../../shared/hotbar.ts';
import { msg, nest } from '../../../shared/i18n/index.ts';
import { checkBonus, statsOf, weaponInfo } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { hooks as classHooks, offerReaction, resist, sheetCost, spendUse, type AttackInfo, type AttackedInfo, type CastingInfo, type DamageInfo, type HitInfo, type RollInfo } from '../classes.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, bodies, dropConds, adjFt, gap, has, hostile, isOut, name, rollEv, saveRoll, setDead, sizeSq, stamp } from '../core.ts';
import type { AttackSpec } from '../core.ts';
import { endConcentration } from '../spells.ts';

const RAGE_ROUNDS = 10; // 1 minute
const res = (c: Character) => (c.resources ??= {});
const done = (f: Feature): Result => ({ data: { done: f.id } });
// Rage and Reckless Attack only work with Strength: a finesse weapon counts when STR is the better score
const strMelee = (c: Character, a: AttackSpec) => a.melee && !a.spell && (!a.finesse || c.sheet.abilities.str >= c.sheet.abilities.dex);
const NO_SENSE = ['blinded', 'deafened', 'incapacitated', 'asleep', 'paralyzed', 'stunned', 'unconscious', 'down'];
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !INCAP.some(x => has(c, x)) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
/** A melee weapon reaching `ft` (a real one before the unarmed strike). */
const meleeWeapon = (c: Character, ft = 0) => {
  const ws = weaponsOf(c).filter(w => weaponInfo(w).reach > 0 && weaponInfo(w).reach >= ft);
  return ws.find(w => !/unarmed/i.test(w.name)) || ws[0];
};

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  const who = name(c), s = ctx.state, r = res(c);
  switch (f.id) {
    case 'rage':
      if (has(c, 'raging')) {
        endRage(ctx, c); // ending it is a bonus action too
        return done(f);
      }
      if (wearsHeavy(c)) return refuse('err.rageHeavy');
      addCond(c, 'raging');
      spendUse(c, f);
      Object.assign(r, { _rageLeft: RAGE_ROUNDS, _rageAt: stamp(s) });
      // Feral Instinct: a surprised barbarian who rages first acts normally
      // shortcut: the engine doesn't stop surprised creatures acting, so this only ends 'surprised' (Assassinate crits)
      if (has(c, 'surprised') && hasFeature(c, 'feral-instinct')) {
        dropConds(c, x => x === 'surprised');
        ctx.log('act', msg('log.feralInstinct', { name: who }));
      }
      calm(ctx, c);
      endConcentration(ctx, c, true); // no concentration while raging
      ctx.emit({ type: 'anim', token: me.id, anim: 'rage' });
      ctx.log('act', msg('log.rages', nest(f.text!(clsLevel(c, 'barbarian')), '_text')), { who });
      return done(f);
    case 'reckless-attack':
      if (s.combat && r._atk === stamp(s)) return refuse('err.recklessLate');
      addCond(c, 'reckless');
      ctx.log('act', msg('log.reckless'), { who });
      return done(f);
    case 'frenzy':
      if (!has(c, 'raging')) return refuse('err.notRaging');
      if (r._rageAt !== stamp(s)) return refuse('err.frenzyNow');
      addCond(c, 'frenzied');
      ctx.log('act', msg('log.frenzy'), { who });
      return done(f);
    case 'frenzy-attack': {
      if (!has(c, 'frenzied') || !has(c, 'raging')) return refuse('err.notFrenzied');
      if (s.combat && r._rageAt === stamp(s)) return refuse('err.frenzyFirstTurn');
      const w = weaponsOf(c).find(x => weaponInfo(x).reach > 0);
      if (!w) return refuse('err.noMeleeWeapon');
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      return weaponAttack(ctx, c, me, w, t.t);
    }
    case 'intimidating-presence': {
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      const tc = t.c, key = `_ipBy:${c.id}`;
      if (tc.id === c.id) return refuse('err.pickTarget');
      if (key in res(tc) && has(tc, 'frightened')) {
        res(tc)[key] = s.combat?.round ?? 0; // kept frightened until the end of your next turn
        ctx.log('act', msg('log.intimidateMore', { name: name(tc) }), { who });
        return { data: { done: f.id, frightened: true } };
      }
      if (r[`_ipx:${tc.id}`]) return refuse('err.intimidateImmune', { name: name(tc) });
      const dc = 8 + statsOf(c).prof + mod(c.sheet.abilities.cha);
      const immune = !!(tc.libraryId && s.library[tc.libraryId]?.condImmune?.includes('frightened'));
      const sv = immune ? 99 : saveRoll(ctx, tc, 'wis', ['frightened'], dc);
      const ok = sv >= dc;
      ctx.log('roll', msg('log.intimidate', { name: name(tc), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who });
      const scared = !ok && addCond(tc, 'frightened', ctx); // an aura or Mindless Rage may stop it
      if (ok) r[`_ipx:${tc.id}`] = 1;
      else if (scared) res(tc)[key] = s.combat?.round ?? 0;
      return { data: { done: f.id, frightened: scared } };
    }
    case 'ritual-commune-nature':
    case 'ritual-beast-sense':
    case 'ritual-speak-animals':
      if (s.combat) return refuse('err.ritualFight');
      ctx.log('act', msg('log.ritual', { _sp: `hb.${f.id}` }), { who });
      return done(f);
    case 'eagle-dash':
      if (totemOf(c) !== 'eagle') return refuse('err.needsEagle');
      if (!has(c, 'raging')) return refuse('err.notRaging');
      if (wearsHeavy(c)) return refuse('err.rageHeavy');
      addCond(c, 'dashing');
      ctx.log('act', msg('log.eagleDash'), { who });
      return done(f);
    case 'retaliation': {
      const t = targets[0], tc = t && charOfToken(s, t.id);
      if (!t || !tc || r._retaliate !== stamp(s)) return refuse('err.noRetaliation');
      const w = meleeWeapon(c, gap(s, me, t));
      if (!w) return refuse('err.noMeleeWeapon');
      delete r._retaliate;
      ctx.log('act', msg('log.retaliation', { name: name(tc) }), { who });
      return weaponAttack(ctx, c, me, w, t);
    }
    case 'wolf-knockdown': {
      if (!has(c, 'raging')) return refuse('err.notRaging');
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      if (r[`_wolf:${t.c.id}`] !== stamp(s)) return refuse('err.wolfNoHit');
      if (sizeSq(s, t.t) > 2) return refuse('err.wolfTooBig', { name: name(t.c) });
      delete r[`_wolf:${t.c.id}`];
      const down = addCond(t.c, 'prone', ctx);
      if (down) ctx.log('act', msg('log.wolfKnockdown', { name: name(t.c) }), { who });
      return { data: { done: f.id, prone: down } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Ends a rage (time up, faded, knocked out, or by choice); a frenzy then costs a level of exhaustion. */
function endRage(ctx: Ctx, c: Character, faded = false) {
  dropConds(c, x => x === 'raging');
  ctx.log('act', msg(faded ? 'log.rageFizzles' : 'log.rageEnds', { name: name(c) }));
  settleFrenzy(ctx, c);
}

/** A frenzy whose rage is over (also when a fight's end cleared 'raging') leaves one level of exhaustion. */
function settleFrenzy(ctx: Ctx, c: Character) {
  if (!has(c, 'frenzied') || has(c, 'raging')) return;
  dropConds(c, x => x === 'frenzied');
  setExhaustion(ctx, c, exhaustionOf(c) + 1);
}

function setExhaustion(ctx: Ctx, c: Character, n: number) {
  n = Math.max(0, Math.min(6, n));
  dropConds(c, x => x.startsWith('exhaustion:'));
  if (!n) return;
  addCond(c, `exhaustion:${n}`);
  ctx.log('act', msg('log.exhaustion', { name: name(c), n }));
  if (n >= 6) setDead(ctx, c);
}

/** Rage: no casting spells (racial or feat spells); a magic item's spell (a potion, a wand) still works.
 *  shortcut: spell scrolls count as items too (by the PHB they are cast). */
export function casting(x: CastingInfo) {
  if (has(x.c, 'raging') && !x.fromItem) return refuse('err.rageNoSpells');
}

/** Mindless Rage: a raging berserker can't be charmed or frightened (core addCond asks `immune`). */
const MINDLESS = ['charmed', 'frightened'];
export function immune(c: Character, cond: string) {
  return MINDLESS.includes(cond) && has(c, 'raging') && hasFeature(c, 'mindless-rage');
}

/** Mindless Rage: charmed or frightened when the rage starts is shed (PHB: suspended for the rage). */
function calm(ctx: Ctx, c: Character) {
  if (!has(c, 'raging') || !hasFeature(c, 'mindless-rage')) return;
  for (const k of MINDLESS) {
    if (!has(c, k)) continue;
    dropConds(c, x => x === k);
    ctx.log('act', msg('log.mindless', { name: name(c), _cond: `cond.${k}` }));
  }
}

/** Intimidating Presence ends: creature `tc` is no longer frightened of barbarian `byId`. */
function endFright(ctx: Ctx, tc: Character, byId: string) {
  delete res(tc)[`_ipBy:${byId}`];
  if (!has(tc, 'frightened')) return;
  dropConds(tc, x => x === 'frightened');
  const by = ctx.state.characters[byId];
  ctx.log('act', msg('log.intimidateEnds', { name: name(tc), by: by ? name(by) : '?' }));
}

/** At the end of creature `c`'s turn: frights `c` caused that are over (set before this round), and frights on
 *  `c` whose barbarian is gone or more than 60 ft away. shortcut: line of sight isn't checked. */
function fears(ctx: Ctx, c: Character) {
  const s = ctx.state, round = s.combat?.round ?? 0, me = tokenOfChar(s, c.id);
  for (const o of Object.values(s.characters)) {
    const v = o.resources?.[`_ipBy:${c.id}`];
    if (v !== undefined && v !== round) endFright(ctx, o, c.id); // older: over; newer: left over from another fight
  }
  for (const k of Object.keys(c.resources || {}).filter(x => x.startsWith('_ipBy:'))) {
    const bt = tokenOfChar(s, k.slice(6));
    if (!bt || !me || gap(s, bt, me) > 60) endFright(ctx, c, k.slice(6));
  }
}

/** Extra Attack (5th level): two weapon attacks per Attack action (hooks.attacks in classes.ts). */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-barbarian') ? 2 : 1;
}

/** Rage stays only while you attack foes or get hurt: remember that it happened since the last turn end. */
const feed = (c: Character) => void (hasFeature(c, 'rage') && (res(c)._fed = 1));

/** Reckless Attack, Rage upkeep, Wolf totem, exhaustion 3+. */
export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  if (hostile(att, tgt)) feed(att);
  const mine = !s.combat || turnInfo(s).charId === att.id;
  if (mine && hasFeature(att, 'reckless-attack')) res(att)._atk = stamp(s);
  if (has(tgt, 'reckless')) x.adv(1, 'reckless target');
  if (has(att, 'reckless') && mine && strMelee(att, a)) x.adv(1, 'reckless');
  // Wolf: friends of a raging wolf-totem barbarian have advantage on melee attacks against foes next to them
  if (a.melee && !a.spell) {
    const wolf = bodies(s).find(b => b.c.id !== att.id && b.c.side === att.side && has(b.c, 'raging') && totemOf(b.c) === 'wolf' && hasFeature(b.c, 'totem-spirit') && hostile(b.c, tgt) && gap(s, b.t, x.ttok) <= adjFt(s));
    if (wolf) x.adv(1, 'wolf totem');
  }
  // Totemic Attunement (bear): a raging bear-attuned barbarian next to the attacker draws its attacks; attacks on anyone
  // else (but another bear-attuned barbarian) have disadvantage. Creatures that can't be frightened ignore it.
  // shortcut: "can see or hear you" isn't checked
  const bear = (b: Character) => has(b, 'raging') && attunementOf(b) === 'bear' && hasFeature(b, 'totemic-attunement');
  if (!bear(tgt) && !(att.libraryId && s.library[att.libraryId]?.condImmune?.includes('frightened'))) {
    const near = bodies(s).find(b => b.c.id !== att.id && bear(b.c) && hostile(b.c, att) && !isOut(b.c) && gap(s, b.t, x.atok) <= adjFt(s));
    if (near && !classHooks.immune(att, 'frightened')) x.adv(-1, 'bear attunement');
  }
  // shortcut: exhaustion effects live here because Frenzy is its only source; move them to core when another one appears
  if (exhaustionOf(att) >= 3) x.adv(-1, 'exhausted');
}

/** Rage: extra damage on Strength melee weapon hits. Brutal Critical: extra weapon dice on a melee crit, rolled
 *  apart and added as a number (the crit would double them otherwise). */
export function hit(x: HitInfo) {
  if (has(x.att, 'raging') && strMelee(x.att, x.a)) x.extra(`+${rageBonus(clsLevel(x.att, 'barbarian'))}`, 'rage');
  const die = /d(\d+)/.exec(x.a.dmg)?.[1];
  if (x.crit && x.a.melee && !x.a.spell && die && hasFeature(x.att, 'brutal-critical')) {
    const n = brutalDice(clsLevel(x.att, 'barbarian'));
    const r = rollEv(x.ctx, name(x.att), 'Brutal Critical', `${n}d${die}`);
    x.extra(`+${r.total}`, 'brutal');
  }
}

/** Wolf attunement: a raging melee weapon hit opens Wolf Knockdown on that creature this turn. Retaliation: a creature
 *  within 5 ft damaged the berserker with an attack (a player is asked; NPCs and AI-played berserkers strike at once,
 *  unless the hit drops them). */
export function attacked(x: AttackedInfo) {
  const { ctx, att, tgt, a, out } = x, s = ctx.state;
  if (x.hit && a.melee && !a.spell && has(att, 'raging') && attunementOf(att) === 'wolf' && hasFeature(att, 'totemic-attunement')) res(att)[`_wolf:${tgt.id}`] = stamp(s);
  if (!x.hit || out.held || out.damage <= 0 || att.id === tgt.id || !hostile(tgt, att) || !hasFeature(tgt, 'retaliation') || !canReact(ctx, tgt)) return;
  if (gap(s, x.ttok, x.atok) > adjFt(s) || isOut(att)) return;
  const w = meleeWeapon(tgt, gap(s, x.ttok, x.atok));
  if (!w) return;
  res(tgt)._retaliate = stamp(s);
  if (humanPlays(s, tgt)) return void offerReaction(ctx, tgt, 'retaliation', att);
  if (out.damage >= tgt.sheet.hp.cur + tgt.sheet.hp.temp && !has(tgt, 'raging')) return; // falls before it can strike back
  delete res(tgt)._retaliate;
  const eco = s.combat?.economy[tgt.id];
  if (eco) eco.reaction = false;
  ctx.log('act', msg('log.retaliation', { name: name(att) }), { who: name(tgt) });
  weaponAttack(ctx, tgt, x.ttok, w, x.atok);
}

/** Rage: resistance to bludgeoning, piercing and slashing (Bear totem: everything but psychic). */
export function damaged(x: DamageInfo) {
  const c = x.c;
  if (x.amount > 0) feed(c);
  if (!has(c, 'raging')) return x.amount;
  if (isOut(c)) {
    endRage(x.ctx, c); // knocked out
    return x.amount;
  }
  const bear = totemOf(c) === 'bear' && hasFeature(c, 'totem-spirit');
  const resists = bear ? !/psychic/.test(x.type || '') : !x.type || /bludg|pierc|slash/.test(x.type);
  const n = resists ? resist(x) : x.amount;
  return relentless({ ...x, amount: n });
}

/** Relentless Rage: a raging barbarian dropped to 0 HP (not killed outright) makes a CON save, DC 10 and 5 more
 *  for each try since the last rest, and stays at 1 HP on a success. Returns the damage to take. */
function relentless(x: DamageInfo) {
  const { ctx, c } = x, n = x.amount, hp = c.sheet.hp, cost = sheetCost(x), left = cost.taken(n) - hp.temp; // the sheet's resistances come later (core.ts)
  if (!hasFeature(c, 'relentless-rage') || hp.cur <= 0 || left < hp.cur || left - hp.cur >= hp.max) return n;
  const r = res(c), dc = 10 + 5 * (r._relentless || 0);
  r._relentless = (r._relentless || 0) + 1;
  const sv = saveRoll(ctx, c, 'con', undefined, dc);
  ctx.log('roll', msg(sv >= dc ? 'log.relentless' : 'log.relentlessFail', { sv, dc }), { who: name(c) });
  return sv >= dc ? cost.leaving(hp.temp + hp.cur - 1) : n;
}

/** Rage: advantage on STR checks and saves. Danger Sense: advantage on DEX saves. Exhaustion. */
export function roll(x: RollInfo) {
  const c = x.c;
  settleFrenzy(x.ctx, c);
  if (has(c, 'raging') && x.ability === 'str') x.adv(1, 'rage');
  if (x.kind === 'init' && hasFeature(c, 'feral-instinct')) x.adv(1, 'feral instinct');
  // Aspect of the Bear: plain STR checks (push, pull, lift, break), not Athletics
  if (x.kind === 'check' && x.key === 'str' && aspectOf(c) === 'bear' && hasFeature(c, 'aspect-of-the-beast')) x.adv(1, 'bear aspect');
  if (x.kind === 'save' && x.ability === 'dex' && hasFeature(c, 'danger-sense') && !NO_SENSE.some(k => has(c, k))) x.adv(1, 'danger sense');
  const e = exhaustionOf(c);
  if ((e >= 1 && x.kind === 'check') || (e >= 3 && x.kind === 'save')) x.adv(-1, 'exhausted');
  // Indomitable Might: a STR check totals at least the STR score (as the lowest natural die that gets there)
  if (x.kind === 'check' && x.ability === 'str' && hasFeature(c, 'indomitable-might')) {
    const need = c.sheet.abilities.str - checkBonus(c.sheet, x.key);
    if (need > 1) x.min = Math.max(x.min || 0, need);
  }
}

/** Reckless Attack ends; a rage counts down its minute and ends when you are knocked out. */
export function turnStart(ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'reckless');
  settleFrenzy(ctx, c);
  if (!has(c, 'raging')) return;
  const r = res(c);
  r._rageLeft = (r._rageLeft ?? RAGE_ROUNDS) - 1;
  if (isOut(c) || r._rageLeft <= 0) endRage(ctx, c);
}

/** A rage fades when your turn ends without an attack on a foe or damage taken since your last turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  fears(ctx, c);
  for (const k of Object.keys(c.resources || {})) if (k.startsWith('_wolf:')) delete c.resources![k];
  if (!hasFeature(c, 'rage')) return;
  const r = res(c);
  if (has(c, 'raging') && !r._fed && !hasFeature(c, 'persistent-rage')) endRage(ctx, c, true); // Persistent Rage: no fading
  delete r._fed;
}

/** A frenzy that outlasted the fight costs its exhaustion now; a long rest removes one level. A rest ends
 *  Intimidating Presence (yours and on you) and resets Relentless Rage's DC. */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  settleFrenzy(ctx, c);
  delete res(c)._relentless;
  delete res(c)._retaliate;
  for (const o of Object.values(ctx.state.characters)) if (o.resources && `_ipBy:${c.id}` in o.resources) endFright(ctx, o, c.id);
  for (const k of Object.keys(c.resources || {}).filter(x => x.startsWith('_ipBy:'))) endFright(ctx, c, k.slice(6));
  if (kind === 'long' && exhaustionOf(c)) setExhaustion(ctx, c, exhaustionOf(c) - 1);
}
