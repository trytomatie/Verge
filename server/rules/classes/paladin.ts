// Paladin behaviour (data: shared/classes/paladin.ts). Hooks: server/rules/classes.ts.
//
// Timed effects (Sacred Weapon, Turn, Abjure Enemy, Nature's Wrath, Vow of Enmity) are a condition on the
// creature plus `resources['_pal:<cond>']` = the round it ends (checked at that creature's turn start). Used
// outside a fight it is stored negative and counts from the next fight's first round; leftovers of an
// earlier fight are swept when a new one starts. Damage ends Turn and Abjure Enemy.
//
// Levels 4-12: Extra Attack (`attacks`), auras around a paladin's token (10 ft, friendly = same side):
// Protection (+CHA to saves), Courage / Devotion (frightened / charmed swept off, see `ward`), Warding
// (spell damage halved), Improved Divine Smite (`hit`), Relentless Avenger (logged for the DM).
import { CHANNEL, paladinStyle } from '../../../shared/classes/paladin.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { featuresOf, hasFeature, slotFor, used, usesLeft } from '../../../shared/hotbar.ts';
import { mod, saveBonus, speedOf, statsOf } from '../../../shared/spells.ts';
import type { Ability, Character, GameState, Token } from '../../../shared/types.ts';
import { refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { spendUse, type AttackedInfo, type AttackInfo, type CastingInfo, type DamageInfo, type HitInfo, type RollInfo, type UseOpts } from '../classes.ts';
import { isRefusal, target, tooFar } from '../combat.ts';
import { addCond, bodies, dropConds, ftPer, gap, has, heal, hostile, isOut, name, saveRoll } from '../core.ts';

/* ------------------------------------------------------------ creature kinds */

const KINDS: Record<string, RegExp> = {
  undead: /undead|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|\blich\b|mummy|spect(er|re)|banshee|revenant/,
  fiend: /fiend|devil|demon|\bimps?\b|quasit|hell ?hound|succubus|incubus|rakshasa|yugoloth|lemure|dretch|\bmanes\b/,
  celestial: /celestial|angel|\bdeva\b|planetar|\bsolar\b|couatl|unicorn|pegasus/,
  fey: /\bfey\b|pixie|sprite|dryad|satyr|nymph|\bhag\b|blink dog|eladrin/,
  construct: /construct|golem|animated armou?r|homunculus|modron|shield guardian/,
};

/** Is the creature of this kind (undead, fiend, celestial, fey, construct)? From its stat block type
 *  (library), race, name and notes. */
export function isKind(s: GameState, c: Character, kind: string) {
  const tpl = c.libraryId ? (s.library[c.libraryId] as { type?: string } | undefined) : undefined;
  return !!KINDS[kind]?.test(`${tpl?.type || ''} ${c.sheet.race || ''} ${c.sheet.name} ${c.sheet.notes || ''}`.toLowerCase());
}

/* ------------------------------------------------------------ timed effects */

const res = (c: Character) => (c.resources ??= {});
const KEY = '_pal:';
const DC = `${KEY}dc:`; // Nature's Wrath: the DC of the repeated save

function timed(ctx: Ctx, c: Character, cond: string) {
  addCond(c, cond);
  const cb = ctx.state.combat;
  res(c)[KEY + cond] = cb ? cb.round + 10 : -10; // 1 minute = 10 rounds
}

function untime(ctx: Ctx, c: Character, cond: string, quiet = false) {
  const r = res(c);
  if (!(KEY + cond in r)) return;
  delete r[KEY + cond];
  delete r[DC + cond];
  dropConds(c, x => x === cond);
  if (!quiet && !cond.startsWith('mark:')) ctx.log('act', msg('log.palEnds', { name: name(c), _cond: `cond.${cond}` }));
}

const timedConds = (c: Character) => Object.keys(c.resources || {}).filter(k => k.startsWith(KEY) && !k.startsWith(DC)).map(k => k.slice(KEY.length));

/** Channel Divinity: the pool and every option of the oath count as used. */
function spendChannel(c: Character) {
  for (const f of featuresOf(c)) if (f.id === CHANNEL || (f.cls === 'paladin' && f.sub && f.rest === 'short')) res(c)[f.id] = used(c, f.id) + 1;
}

/* ------------------------------------------------------------ weapons */

const TWO_HANDED = /great ?(sword|axe|club)|\bmaul\b|glaive|halberd|\bpike\b|lance|heavy crossbow/i;
const VERSATILE: [RegExp, string][] = [[/longsword|battleaxe|warhammer/i, 'd10'], [/quarterstaff|\bstaff\b|\bspear\b|trident/i, 'd8']];
/** Held in two hands: a two-handed weapon, or a versatile one rolling its two-handed die. */
const twoHands = (a: { name: string; dmg: string }) => TWO_HANDED.test(a.name) || VERSATILE.some(([re, die]) => re.test(a.name) && a.dmg.includes(die));
const weaponHit = (a: HitInfo['a']) => a.melee && !a.spell && !/unarmed/i.test(a.name);

/* ------------------------------------------------------------ features */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts = {}): Result {
  const s = ctx.state, who = name(c);
  switch (f.id) {
    case 'divine-sense': {
      const found = bodies(s).filter(b => b.c.id !== c.id && !has(b.c, 'dead') && gap(s, me, b.t) <= 60);
      const of = (k: string) => found.filter(b => isKind(s, b.c, k));
      const cel = of('celestial'), fie = of('fiend'), und = of('undead');
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      // shortcut: the table hears counts only (hidden tokens stay hidden), the DM gets names; upgrade with log lines for one player
      ctx.log('act', msg('log.palSense', { name: who, cel: cel.length, fie: fie.length, und: und.length }), { who });
      const list = [...cel.map(b => `${name(b.c)} (celestial)`), ...fie.map(b => `${name(b.c)} (fiend)`), ...und.map(b => `${name(b.c)} (undead)`)];
      if (list.length) ctx.log('act', msg('log.palSenseDm', { name: who, list: list.join(', ') }), { secret: true });
      return { data: { celestial: cel.length, fiend: fie.length, undead: und.length } };
    }
    case 'lay-on-hands': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (has(r.c, 'dead')) return refuse('err.isDead', { name: name(r.c) });
      if (isKind(s, r.c, 'undead') || isKind(s, r.c, 'construct')) return refuse('err.palNotLiving');
      const far = tooFar(ctx, me, r.t, ftPer(s), f.name);
      if (far) return far;
      const left = usesLeft(c, f), need = r.c.sheet.hp.max - r.c.sheet.hp.cur;
      const ill = ['poisoned', 'diseased'].find(x => has(r.c, x));
      // `item`: 'cure' = spend 5 to end a poison or disease (also what happens on a target at full HP), a number = HP to spend
      if (opts.item === 'cure' || (!need && ill && !opts.item)) {
        if (!ill) return refuse('err.palNothingToCure', { name: name(r.c) });
        if (left < 5) return refuse('err.palPoolLow');
        spendUse(c, f, 5);
        dropConds(r.c, x => x === ill);
        ctx.log('act', msg('log.palCure', { name: who, target: name(r.c), _cond: `cond.${ill}` }), { who });
        return { data: { target: name(r.c), cured: ill } };
      }
      if (!need) return refuse('err.fullHp', { name: name(r.c) });
      const want = Math.floor(Number(opts.item));
      const amt = Math.min(left, need, want > 0 ? want : Infinity);
      spendUse(c, f, amt);
      heal(ctx, r.c, amt, f.name);
      return { data: { target: name(r.c), healed: amt } };
    }
    case 'divine-smite': {
      // a toggle: `item` = the slot level to smite with ('1', '2'...; default the lowest), 'off' or none while ready = stand down
      const armed = has(c, 'smiting');
      if (opts.item === 'off' || (armed && !opts.item)) {
        dropConds(c, x => x === 'smiting');
        delete res(c)._smite;
        ctx.log('act', msg('log.palSmiteOff', { name: who }), { who });
        return { data: { smite: 0 } };
      }
      const lvl = Math.max(1, Math.floor(Number(opts.item)) || 1);
      const slot = slotFor(c, lvl);
      if (!slot) return refuse('err.palNoSlot', { slot: lvl });
      addCond(c, 'smiting');
      res(c)._smite = lvl;
      ctx.log('act', msg('log.palSmiteOn', { name: who, slot }), { who });
      return { data: { smite: slot } };
    }
    case 'sacred-weapon':
    case 'turn-the-unholy':
    case 'turn-the-faithless':
    case 'natures-wrath':
    case 'abjure-enemy':
    case 'vow-of-enmity':
      return channel(ctx, c, me, f, targets);
  }
  return refuse('err.featPassive', { name: f.name });
}

/** The oath's Channel Divinity options (one use per short rest between them). */
function channel(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  const s = ctx.state, who = name(c), dc = statsOf(c).spellDc;
  let r: { t: Token; c: Character } | undefined;
  if (f.target === 'token') {
    const x = target(ctx, targets);
    if (isRefusal(x)) return x;
    if (isOut(x.c)) return refuse('err.alreadyDead', { name: name(x.c) });
    const far = tooFar(ctx, me, x.t, f.rangeFt || 5, f.name);
    if (far) return far;
    r = x;
  }
  spendChannel(c);
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', ...(r ? { target: r.t.id } : {}) });
  ctx.log('act', msg('log.palChannel', { name: who, _feat: `hb.${f.id}` }), { who });
  const fails = (t: Character, ab: Ability) => saveRoll(ctx, t, ab) < dc;
  const isCond = (t: Character, conds: string[]) => ctx.log('act', msg('log.isCond', { name: name(t), _cond: conds.map(x => `cond.${x}`).join(',') }));
  const better = (t: Character): Ability => (saveBonus(t, 'str') >= saveBonus(t, 'dex') ? 'str' : 'dex'); // Nature's Wrath: it picks
  switch (f.id) {
    case 'sacred-weapon':
      timed(ctx, c, 'sacred-weapon');
      ctx.log('act', msg('log.palSacred', { name: who, n: Math.max(1, mod(c.sheet.abilities.cha)) }), { who });
      return { data: { done: f.id } };
    case 'turn-the-unholy':
    case 'turn-the-faithless': {
      // shortcut: a turned creature's fleeing is up to the monster AI / DM; the engine only marks it
      const kinds = f.id === 'turn-the-unholy' ? ['fiend', 'undead'] : ['fey', 'fiend'];
      const hit = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && gap(s, me, b.t) <= 30 && kinds.some(k => isKind(s, b.c, k)));
      const turned: string[] = [];
      for (const b of hit) {
        if (fails(b.c, 'wis')) {
          timed(ctx, b.c, 'turned');
          isCond(b.c, ['turned']);
          turned.push(name(b.c));
        } else ctx.log('act', msg('log.palShrugs', { name: name(b.c) }));
      }
      return { data: { turned } };
    }
    case 'natures-wrath': {
      const t = r!.c;
      if (!fails(t, better(t))) {
        ctx.log('act', msg('log.palShrugs', { name: name(t) }));
        return { data: { restrained: false } };
      }
      timed(ctx, t, 'restrained');
      res(t)[DC + 'restrained'] = dc;
      isCond(t, ['restrained']);
      return { data: { restrained: true } };
    }
    case 'abjure-enemy': {
      const t = r!.c;
      if (isKind(s, t, 'fiend') || isKind(s, t, 'undead')) res(t)._palAbjure = 1; // disadvantage (roll hook)
      const failed = fails(t, 'wis');
      delete res(t)._palAbjure;
      if (!failed) {
        ctx.log('act', msg('log.palSlowed', { name: name(t) })); // shortcut: creature speed isn't enforced yet, the DM moves it
        return { data: { frightened: false } };
      }
      timed(ctx, t, 'frightened');
      timed(ctx, t, 'abjured');
      isCond(t, ['frightened', 'abjured']);
      return { data: { frightened: true } };
    }
    case 'vow-of-enmity': {
      for (const x of c.conditions.filter(x => x.startsWith('mark:vow-of-enmity:'))) untime(ctx, c, x, true);
      timed(ctx, c, `mark:vow-of-enmity:${r!.t.id}`);
      ctx.log('act', msg('log.palVow', { name: who, target: name(r!.c) }), { who });
      return { data: { vow: name(r!.c) } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/* ------------------------------------------------------------ auras (6+) */

const AURA_FT = 10; // shortcut: 30 ft from level 18 is past the level-12 cap; scale here when levels go higher

/** The paladins whose aura `featureId` covers `c` (themselves included): on the scene, within 10 ft, same
 *  side, conscious unless `asleepToo` (Aura of Warding names no such limit). */
function aurasOn(s: GameState, c: Character, featureId: string, asleepToo = false) {
  const me = tokenOfChar(s, c.id);
  if (!me) return [];
  return bodies(s).filter(b => b.c.side === c.side && hasFeature(b.c, featureId) && (asleepToo ? !has(b.c, 'dead') : !isOut(b.c)) && gap(s, b.t, me) <= AURA_FT).map(b => b.c);
}

/** Aura of Courage / Devotion: frightened / charmed don't stick on a creature inside one. shortcut: the
 *  conditions are swept off (at every turn start and end, before its saves and attacks) rather than never
 *  put on, since many places add conditions; upgrade with a condition-immunity hook in core.addCond. */
function ward(ctx: Ctx, c: Character) {
  for (const [cond, fid] of [['frightened', 'aura-of-courage'], ['charmed', 'aura-of-devotion']] as const) {
    if (!has(c, cond) || !aurasOn(ctx.state, c, fid).length) continue;
    if (KEY + cond in res(c)) untime(ctx, c, cond, true);
    dropConds(c, x => x === cond);
    ctx.log('act', msg('log.palAura', { name: name(c), _feat: `hb.${fid}`, _cond: `cond.${cond}` }));
  }
}

// Aura of Warding: damage taken while a spell resolves (between the `casting` and `cast` hooks of one
// action) counts as spell damage. shortcut: damage of lasting spell effects at turn starts (Moonbeam, Spirit
// Guardians) and hits held for a reaction aren't seen as spell damage; upgrade with a `spell` flag on Hit.
let spellCtx: Ctx | undefined;

/** Extra Attack: two weapon attacks per Attack action. */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-paladin') ? 2 : 1;
}

export function casting(x: CastingInfo) {
  spellCtx = x.ctx;
}

export function cast() {
  spellCtx = undefined;
}

/** Relentless Avenger: an opportunity attack that hits lets the paladin move half its speed (the DM moves it). */
export function attacked(x: AttackedInfo) {
  if (!x.opportunity || !x.hit || !hasFeature(x.att, 'relentless-avenger') || isOut(x.att)) return;
  const ft = Math.floor(speedOf(x.att) / 2);
  x.ctx.log('act', msg('log.palAvenger', { name: name(x.att), ft }), { who: name(x.att) });
}

/* ------------------------------------------------------------ hooks */

/** Sacred Weapon (+CHA to weapon attacks), Vow of Enmity (advantage), Protection (an ally's attacker gets
 *  disadvantage). */
export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  if (!a.spell) spellCtx = undefined; // a weapon attack is no spell damage, even after a failed cast in the same action
  ward(ctx, att);
  if (has(att, 'sacred-weapon') && !a.spell && !isOut(att)) x.bonus += `+${Math.max(1, mod(att.sheet.abilities.cha))}`;
  if (att.conditions.includes(`mark:vow-of-enmity:${x.ttok.id}`) && !isOut(tgt)) x.adv(1, 'vow-of-enmity');
  // Protection: a paladin next to the target, with a shield and a reaction left. shortcut: used whenever it
  // can (no "Use it?" prompt, the roll can't wait); upgrade with a held attack like Shield.
  const guard = bodies(s).find(b => b.c.id !== att.id && b.c.id !== tgt.id && paladinStyle(b.c) === 'protection' && !isOut(b.c)
    && !hostile(b.c, tgt) && hostile(b.c, att) && gap(s, b.t, x.ttok) <= ftPer(s) && s.combat?.economy[b.c.id]?.reaction
    && /shield/i.test([...b.c.sheet.inventory, ...b.c.sheet.features].join(' ')));
  if (guard) {
    s.combat!.economy[guard.c.id].reaction = false;
    x.adv(-1, 'paladin-protection');
    ctx.log('act', msg('log.palProtect', { name: name(guard.c), target: name(tgt) }), { who: name(guard.c) });
  }
}

/** Divine Smite (when readied), Improved Divine Smite, Dueling, Great Weapon Fighting. */
export function hit(x: HitInfo) {
  const { att, a, ctx } = x;
  if (!weaponHit(a) || statsOf(att).cls !== 'paladin') return;
  if (has(att, 'smiting')) {
    const slot = slotFor(att, res(att)._smite || 1);
    if (slot) {
      res(att)[`slot${slot}`] = used(att, `slot${slot}`) + 1;
      const n = Math.min(5, 1 + slot) + (isKind(ctx.state, x.tgt, 'undead') || isKind(ctx.state, x.tgt, 'fiend') ? 1 : 0);
      // shortcut: the radiant dice take the weapon's damage type (one type per hit); upgrade with typed extras
      x.extra(`+${n}d8`, 'divine-smite');
      dropConds(att, c => c === 'smiting');
      delete res(att)._smite;
    }
  }
  // shortcut: radiant in the weapon's damage type (one type per hit), like the smite
  if (hasFeature(att, 'improved-divine-smite')) x.extra('+1d8', 'improved-divine-smite');
  const style = paladinStyle(att);
  if (style === 'dueling' && !twoHands(a)) x.extra('+2', 'paladin-dueling'); // shortcut: an off-hand weapon isn't tracked
  if (style === 'great-weapon' && twoHands(a)) {
    // shortcut: the dice roller can't reroll, so the average gain of rerolling 1s and 2s is added; upgrade with a reroll option
    const m = /(\d*)d(\d+)/.exec(a.dmg);
    if (m) {
      const n = (Number(m[1]) || 1) * (x.crit ? 2 : 1), sides = Number(m[2]);
      const gain = Math.round(n * (2 / sides) * ((sides + 1) / 2 - 1.5));
      if (gain > 0) x.extra(`+${gain}`, 'paladin-gwf');
    }
  }
}

/** Abjure Enemy: fiends and undead save at disadvantage. Aura of Protection: + the best CHA modifier of the
 *  paladins around (at least +1) on every save. */
export function roll(x: RollInfo) {
  if (x.kind !== 'save') return;
  ward(x.ctx, x.c);
  const aura = aurasOn(x.ctx.state, x.c, 'aura-of-protection');
  if (aura.length) x.bonus += `+${Math.max(1, ...aura.map(p => mod(p.sheet.abilities.cha)))}`;
  if (x.kind === 'save' && x.ability === 'wis' && x.c.resources?._palAbjure) x.adv(-1, 'abjure-enemy');
}

/** Turn and Abjure Enemy end when the creature takes damage. Aura of Warding: spell damage is halved. */
export function damaged(x: DamageInfo) {
  if (x.amount > 0) for (const cond of ['turned', 'frightened', 'abjured']) untime(x.ctx, x.c, cond);
  if (x.amount > 0 && spellCtx === x.ctx && aurasOn(x.ctx.state, x.c, 'aura-of-warding', true).length) {
    x.ctx.log('act', msg('log.palWarding', { name: name(x.c), _feat: 'hb.aura-of-warding' }));
    return Math.floor(x.amount / 2);
  }
  return x.amount;
}

export function turnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, cb = s.combat;
  if (cb && cb.round === 1 && cb.turn === 0) {
    // a new fight: drop what an earlier fight left, start the clock on what was used before it
    for (const x of Object.values(s.characters)) for (const cond of timedConds(x)) {
      const v = x.resources![KEY + cond];
      if (v > 0) untime(ctx, x, cond, true);
      else x.resources![KEY + cond] = -v;
    }
  }
  if (cb) for (const cond of timedConds(c)) if (cb.round >= c.resources![KEY + cond]) untime(ctx, c, cond);
  // Vow of Enmity ends when its target drops
  for (const m of c.conditions.filter(x => x.startsWith('mark:vow-of-enmity:'))) {
    const t = s.scenes[s.activeScene]?.tokens[m.split(':')[2]];
    const tc = t?.charId ? s.characters[t.charId] : undefined;
    if (!tc || isOut(tc)) untime(ctx, c, m, true);
  }
  if (hasFeature(c, 'divine-health')) dropConds(c, x => x === 'diseased');
  for (const b of bodies(s)) ward(ctx, b.c);
}

/** Nature's Wrath: the restrained creature tries again at the end of each of its turns. */
export function turnEnd(ctx: Ctx, c: Character) {
  ward(ctx, c);
  const dc = c.resources?.[DC + 'restrained'];
  if (!dc || !has(c, 'restrained')) return;
  if (saveRoll(ctx, c, saveBonus(c, 'str') >= saveBonus(c, 'dex') ? 'str' : 'dex') >= dc) untime(ctx, c, 'restrained');
}

/** A rest outlasts every minute-long effect; Divine Health keeps disease away. */
export function rest(ctx: Ctx, c: Character) {
  for (const cond of timedConds(c)) untime(ctx, c, cond, true);
  dropConds(c, x => x === 'sacred-weapon' || x === 'abjured');
  if (hasFeature(c, 'divine-health')) dropConds(c, x => x === 'diseased');
}
