// Paladin behaviour (data: shared/classes/paladin.ts). Hooks: server/rules/classes.ts.
//
// Timed effects (Sacred Weapon, Turn, Abjure Enemy, Nature's Wrath, Vow of Enmity) are a condition on the
// creature plus `resources['_pal:<cond>']` = the round it ends (checked at that creature's turn start). Used
// outside a fight it is stored negative and counts from the next fight's first round; leftovers of an
// earlier fight are swept when a new one starts. Damage ends Turn and Abjure Enemy.
//
// Levels 4-12: Extra Attack (`attacks`), auras around a paladin's token (10 ft, friendly = same side):
// Protection (+CHA to saves), Courage / Devotion (frightened / charmed can't land, see `immune`), Warding
// (spell damage halved), Improved Divine Smite (`hit`), Relentless Avenger (logged for the DM).
import { CHANNEL, auraFt, paladinStyle } from '../../../shared/classes/paladin.ts';
import { CHANNEL_IDS } from '../../../shared/classes/cleric.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { clsLevel, entrySpell, featuresOf, hasFeature, humanPlays, slotFor, used, usesLeft, levelOf, weaponsOf } from '../../../shared/hotbar.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS, mod, saveBonus, speedOf, statsOf, weaponInfo } from '../../../shared/spells.ts';
import { classSpells } from '../../../shared/spells/index.ts';
import type { Ability, Character, GameState, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { offerReaction, resist, sheetCost, spendUse, type AttackedInfo, type AttackInfo, type DamageInfo, type HitInfo, type RollInfo, type UseOpts } from '../classes.ts';
import { isRefusal, target, tooFar, weaponAttack } from '../combat.ts';
import { acting, addCond, bodies, damage, dropConds, adjFt, gap, has, heal, hostile, isOut, name, saveRoll, stamp } from '../core.ts';
import { typeOf } from '../spell-conds.ts';
import { endEffect } from '../spells.ts';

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
  if (!addCond(c, cond, ctx)) return;
  const cb = ctx.state.combat;
  res(c)[KEY + cond] = cb ? cb.round + 10 : -10; // 1 minute = 10 rounds
}

function untime(ctx: Ctx, c: Character, cond: string, quiet = false) {
  const r = res(c);
  if (!(KEY + cond in r)) return;
  delete r[KEY + cond];
  delete r[DC + cond];
  if (cond === 'frightened') delete r._palMenace;
  dropConds(c, x => x === cond);
  if (!quiet && !cond.startsWith('mark:')) ctx.log('act', msg('log.palEnds', { name: name(c), _cond: `cond.${cond}` }));
}

const timedConds = (c: Character) => Object.keys(c.resources || {}).filter(k => k.startsWith(KEY) && !k.startsWith(DC)).map(k => k.slice(KEY.length));

/** Channel Divinity: the pool and every option of the oath count as used. */
function spendChannel(c: Character) {
  for (const f of featuresOf(c)) if (f.id === CHANNEL || (f.cls === 'paladin' && f.sub && f.rest === 'short')) res(c)[f.id] = used(c, f.id) + 1;
  // a cleric multiclass: one pool for both classes (the cleric's options count it too)
  if (levelOf(c, 'cleric') >= 2) for (const id of CHANNEL_IDS) res(c)[id] = used(c, id) + 1;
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
      const far = tooFar(ctx, me, r.t, adjFt(s), f.name);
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
    case 'cleansing-touch':
      return cleanse(ctx, c, me, f, targets, opts.item);
    case 'holy-nimbus':
    case 'elder-champion':
    case 'avenging-angel': {
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      timed(ctx, c, f.id);
      if (f.id === 'avenging-angel') {
        if (!has(c, 'flying')) timed(ctx, c, 'flying'); // speed 60 (shared/spells.ts speedOf)
        res(c)._angelN = (c.resources?._angelN || 0) + 1; // each foe saves once per use
      }
      ctx.log('act', msg(f.id === 'holy-nimbus' ? 'log.palNimbus' : f.id === 'elder-champion' ? 'log.palElder' : 'log.palAngel', { name: who }), { who });
      return { data: { done: f.id } };
    }
    case 'soul-of-vengeance': {
      const vow = c.conditions.find(x => x.startsWith('mark:vow-of-enmity:'))?.split(':')[2];
      const t = targets[0] || (vow ? s.scenes[s.activeScene]?.tokens[vow] : undefined);
      const r = c.resources || {};
      if (!t || t.id !== vow || r['_soul:' + t.id] !== stamp(s)) return refuse('err.palNoVowAttack');
      delete r['_soul:' + t.id];
      return soulStrike(ctx, c, me, t);
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Cleansing Touch: end one spell on the paladin or a willing creature (same side). `item` = the spell key; else a
 *  foe's spell first, then any other one not its own. shortcut: ends the whole spell (as Dispel Magic does here). */
function cleanse(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], item?: string): Result {
  const s = ctx.state;
  const r = target(ctx, targets.length ? targets : [me]);
  if (isRefusal(r)) return r;
  if (r.c.id !== c.id && r.c.side !== c.side) return refuse('err.palUnwilling');
  const far = tooFar(ctx, me, r.t, adjFt(s), f.name);
  if (far) return far;
  const on = Object.values(s.characters).flatMap(x => (x.effects || []).filter(e => SPELLS[e.spell] && (e.targets.includes(r.c.id) || (x.id === r.c.id && !!e.self?.length))).map(e => ({ x, e })));
  const want = String(item || '').trim().toLowerCase();
  const pick = want ? on.find(o => o.e.spell === want) : on.find(o => hostile(o.x, r.c)) || on.find(o => o.x.id !== r.c.id) || on[0];
  if (!pick) return refuse('err.palNoSpell', { name: name(r.c) });
  spendUse(c, f);
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
  endEffect(ctx, pick.x, pick.e, true);
  ctx.log('act', msg('log.palCleanse', { name: name(c), _sp: `sp.${pick.e.spell}`, target: name(r.c) }), { who: name(c) });
  return { data: { ended: pick.e.spell, target: name(r.c) } };
}

/** Soul of Vengeance: a melee weapon attack at the vowed creature, with a weapon that reaches it. */
function soulStrike(ctx: Ctx, c: Character, me: Token, t: Token): Result {
  const tc = charOfToken(ctx.state, t.id);
  const d = gap(ctx.state, me, t);
  const w = weaponsOf(c).find(x => weaponInfo(x).reach > 0 && weaponInfo(x).reach >= d);
  if (!tc || !w) return refuse('err.palVowFar', { name: tc ? name(tc) : '?' });
  ctx.log('act', msg('log.palSoul', { name: name(c), target: name(tc) }), { who: name(c) });
  return weaponAttack(ctx, c, me, w, t);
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
  const fails = (t: Character, ab: Ability) => saveRoll(ctx, t, ab, undefined, dc, 0, { by: c.id }) < dc; // by: Elder Champion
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

/** Conscious: Auras of Protection, Courage and Devotion need it (Warding doesn't). */
const awake = (c: Character) => !isOut(c) && !has(c, 'unconscious') && !has(c, 'asleep');

/** The paladins whose aura `featureId` covers `c` (themselves included): on the scene, within 10 ft (30 ft from
 *  paladin level 18), same side, conscious unless `asleepToo` (Aura of Warding names no such limit). */
function aurasOn(s: GameState, c: Character, featureId: string, asleepToo = false) {
  const me = tokenOfChar(s, c.id);
  if (!me) return [];
  return bodies(s).filter(b => b.c.side === c.side && hasFeature(b.c, featureId) && (asleepToo ? !has(b.c, 'dead') : awake(b.c)) && gap(s, b.t, me) <= auraFt(clsLevel(b.c, 'paladin'))).map(b => b.c);
}

/* ------------------------------------------------------------ levels 13-20 */

// Purity of Spirit: the creature kinds Protection from Evil and Good wards against (as in spell-conds.ts)
const WARDED = /aberration|celestial|elemental|fey|fiend|undead/;
const warded = (s: GameState, by: Character | undefined) => !!by && (WARDED.test(typeOf(s, by)) || ['fiend', 'undead', 'celestial', 'fey'].some(k => isKind(s, by, k)));

/** Paladins of `c`'s foes with a capstone condition on, within `ft` of it. */
function capstonesNear(s: GameState, c: Character, cond: string, ft: number) {
  const me = tokenOfChar(s, c.id);
  if (!me) return [];
  return bodies(s).filter(b => b.c.id !== c.id && has(b.c, cond) && !isOut(b.c) && hostile(b.c, c) && gap(s, b.t, me) <= ft);
}

/** Elder Champion: a paladin spell with a casting time of 1 action takes a bonus action.
 *  shortcut: an entry greyed because the action is spent stays greyed (like Quickened Spell). */
export function entry(_ctx: Ctx, c: Character, e: HotbarEntry) {
  if (e.kind === 'spell' && e.cost === 'action' && has(c, 'elder-champion') && classSpells('paladin').includes(entrySpell(e.id))) e.cost = 'bonus';
}

const AURA_CONDS = [['frightened', 'aura-of-courage'], ['charmed', 'aura-of-devotion']] as const;

/** Aura of Courage / Devotion: frightened / charmed can't land on a creature inside one (core addCond asks).
 *  Without a ctx (a caller that has none) only the paladin's own aura is seen; `ward` catches the rest. Divine
 *  Health: can't be diseased. */
export function immune(c: Character, cond: string, ctx?: Ctx) {
  if (cond === 'diseased') return hasFeature(c, 'divine-health');
  // Purity of Spirit: always under Protection from Evil and Good (those creatures can't charm or frighten it)
  if ((cond === 'charmed' || cond === 'frightened') && ctx && hasFeature(c, 'purity-of-spirit') && warded(ctx.state, acting.by)) return true;
  const fid = AURA_CONDS.find(([k]) => k === cond)?.[1];
  if (!fid) return false;
  return (hasFeature(c, fid) && awake(c)) || (!!ctx && aurasOn(ctx.state, c, fid).length > 0);
}

/** A creature that walked into an aura already frightened / charmed loses it (each turn start and end). */
function ward(ctx: Ctx, c: Character) {
  for (const [cond, fid] of AURA_CONDS) {
    if (!has(c, cond) || !aurasOn(ctx.state, c, fid).length) continue;
    if (KEY + cond in res(c)) untime(ctx, c, cond, true);
    dropConds(c, x => x === cond);
    ctx.log('act', msg('log.palAura', { name: name(c), _feat: `hb.${fid}`, _cond: `cond.${cond}` }));
  }
}

/** Extra Attack: two weapon attacks per Attack action. */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-paladin') ? 2 : 1;
}

/** Relentless Avenger: an opportunity attack that hits lets the paladin move half its speed (the DM moves it).
 *  Soul of Vengeance: the vowed creature attacked; a paladin in reach strikes back with its reaction (a player is
 *  asked, the AI and NPCs strike at once). */
export function attacked(x: AttackedInfo) {
  soul(x);
  if (!x.opportunity || !x.hit || !hasFeature(x.att, 'relentless-avenger') || isOut(x.att)) return;
  const ft = Math.floor(speedOf(x.att) / 2);
  x.ctx.log('act', msg('log.palAvenger', { name: name(x.att), ft }), { who: name(x.att) });
}

const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];
function soul(x: AttackedInfo) {
  const { ctx, att, atok } = x, s = ctx.state;
  if (isOut(att)) return;
  for (const b of bodies(s)) {
    const p = b.c;
    if (p.id === att.id || !p.conditions.includes(`mark:vow-of-enmity:${atok.id}`) || !hasFeature(p, 'soul-of-vengeance') || isOut(p) || INCAP.some(k => has(p, k)) || p.ask) continue;
    const eco = s.combat?.economy[p.id];
    if (eco && !eco.reaction) continue;
    const d = gap(s, b.t, atok);
    if (!weaponsOf(p).some(w => weaponInfo(w).reach > 0 && weaponInfo(w).reach >= d)) continue;
    if (humanPlays(s, p)) {
      res(p)['_soul:' + atok.id] = stamp(s); // the vowed creature attacked this turn
      offerReaction(ctx, p, 'soul-of-vengeance', att);
      continue;
    }
    const r = soulStrike(ctx, p, b.t, atok);
    if (!isRefusal(r) && eco) eco.reaction = false;
  }
}

/* ------------------------------------------------------------ hooks */

/** Sacred Weapon (+CHA to weapon attacks), Vow of Enmity (advantage), Protection (an ally's attacker gets
 *  disadvantage). */
export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  if (has(att, 'sacred-weapon') && !a.spell && !isOut(att)) x.bonus += `+${Math.max(1, mod(att.sheet.abilities.cha))}`;
  if (att.conditions.includes(`mark:vow-of-enmity:${x.ttok.id}`) && !isOut(tgt)) x.adv(1, 'vow-of-enmity');
  if (hasFeature(tgt, 'purity-of-spirit') && warded(s, att)) x.adv(-1, 'purity-of-spirit');
  if (has(tgt, 'frightened') && tgt.resources?._palMenace) x.adv(1, 'avenging-angel'); // Avenging Angel's aura of menace
  // Protection: a paladin next to the target, with a shield and a reaction left. shortcut: used whenever it
  // can (no "Use it?" prompt, the roll can't wait); upgrade with a held attack like Shield.
  const guard = bodies(s).find(b => b.c.id !== att.id && b.c.id !== tgt.id && paladinStyle(b.c) === 'protection' && !isOut(b.c)
    && !hostile(b.c, tgt) && hostile(b.c, att) && gap(s, b.t, x.ttok) <= adjFt(s) && s.combat?.economy[b.c.id]?.reaction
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
  if (!weaponHit(a) || !levelOf(att, 'paladin')) return;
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
  if (style === 'dueling' && !twoHands(a) && !att.sheet.attacks.some(w => w.hand === 'off')) x.extra('+2', 'paladin-dueling'); // no weapon in the other hand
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
  const aura = aurasOn(x.ctx.state, x.c, 'aura-of-protection');
  if (aura.length) x.bonus += `+${Math.max(1, ...aura.map(p => mod(p.sheet.abilities.cha)))}`;
  if (x.kind === 'save' && x.ability === 'wis' && x.c.resources?._palAbjure) x.adv(-1, 'abjure-enemy');
  const s = x.ctx.state, by = x.by ? s.characters[x.by] : undefined;
  // Purity of Spirit: already charmed / frightened by one of the warded kinds, the save to end it has advantage
  if (hasFeature(x.c, 'purity-of-spirit') && x.against?.some(k => k === 'charmed' || k === 'frightened') && warded(s, by || acting.by)) x.adv(1, 'purity-of-spirit');
  // Holy Nimbus: advantage on saves against spells cast by fiends and undead
  if (has(x.c, 'holy-nimbus') && x.spell && by && (isKind(s, by, 'fiend') || isKind(s, by, 'undead'))) x.adv(1, 'holy-nimbus');
  // Elder Champion: a foe within 10 ft saves at disadvantage against the paladin's spells and Channel Divinity
  if (by && x.by !== x.c.id && capstonesNear(s, x.c, 'elder-champion', 10).some(b => b.c.id === by.id)) x.adv(-1, 'elder-champion');
}

/** Turn and Abjure Enemy end when the creature takes damage. Aura of Warding: spell damage (Hit.spell: a cast,
 *  a lasting effect's tick, a hit held for a reaction) is halved. */
export function damaged(x: DamageInfo) {
  if (x.amount > 0) for (const cond of ['turned', 'frightened', 'abjured']) untime(x.ctx, x.c, cond);
  let n = x.amount;
  if (n > 0 && x.spell && aurasOn(x.ctx.state, x.c, 'aura-of-warding', true).length) {
    n = resist(x);
    if (n < x.amount) x.ctx.log('act', msg('log.palWarding', { name: name(x.c), _feat: 'hb.aura-of-warding' }));
  }
  return sentinel(x, n);
}

/** Undying Sentinel (Ancients 15): dropped to 0 HP but not killed outright, once per long rest: 1 HP instead.
 *  Counted with sheetCost like Relentless Endurance (the sheet's resistances come after the hooks). */
function sentinel(x: DamageInfo, n: number) {
  const c = x.c, hp = c.sheet.hp;
  if (n <= 0 || hp.cur <= 0 || !hasFeature(c, 'undying-sentinel') || used(c, 'undying-sentinel') >= 1) return n;
  const cost = sheetCost(x), over = cost.taken(n) - hp.temp - hp.cur;
  if (over < 0 || over >= hp.max) return n; // still standing, or killed outright
  res(c)['undying-sentinel'] = used(c, 'undying-sentinel') + 1;
  x.ctx.log('act', msg('log.palSentinel', { name: name(c) }));
  return cost.leaving(hp.temp + hp.cur - 1);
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
  for (const b of bodies(s)) ward(ctx, b.c);
  capstoneTurn(ctx, c);
}

/** The capstones at a creature's turn start: Elder Champion heals its paladin 10; a foe of a Holy Nimbus within
 *  30 ft takes 10 radiant; a foe within 30 ft of an Avenging Angel saves (WIS, once per use) or is frightened. */
function capstoneTurn(ctx: Ctx, c: Character) {
  const s = ctx.state;
  if (has(c, 'elder-champion') && !isOut(c)) heal(ctx, c, 10, 'Elder Champion');
  if (isOut(c) || has(c, 'dead')) return;
  for (const p of capstonesNear(s, c, 'holy-nimbus', 30)) {
    ctx.log('act', msg('log.palNimbusBurn', { name: name(p.c), target: name(c) }));
    damage(ctx, c, 10, { type: 'radiant', by: p.c.id });
    if (isOut(c)) return;
  }
  for (const p of capstonesNear(s, c, 'avenging-angel', 30)) {
    const n = p.c.resources?._angelN || 1, key = `_menace:${p.c.id}`;
    if (c.resources?.[key] === n) continue;
    res(c)[key] = n;
    const dc = statsOf(p.c).spellDc;
    if (saveRoll(ctx, c, 'wis', ['frightened'], dc, 0, { by: p.c.id }) >= dc) {
      ctx.log('act', msg('log.palShrugs', { name: name(c) }));
      continue;
    }
    timed(ctx, c, 'frightened');
    if (!has(c, 'frightened')) continue; // immune
    res(c)._palMenace = 1;
    ctx.log('act', msg('log.isCond', { name: name(c), _cond: 'cond.frightened' }));
  }
}

/** Nature's Wrath: the restrained creature tries again at the end of each of its turns. */
export function turnEnd(ctx: Ctx, c: Character) {
  ward(ctx, c);
  const dc = c.resources?.[DC + 'restrained'];
  if (!dc || !has(c, 'restrained')) return;
  if (saveRoll(ctx, c, saveBonus(c, 'str') >= saveBonus(c, 'dex') ? 'str' : 'dex', undefined, dc) >= dc) untime(ctx, c, 'restrained');
}

/** A rest outlasts every minute-long effect. */
export function rest(ctx: Ctx, c: Character) {
  for (const cond of timedConds(c)) untime(ctx, c, cond, true);
  dropConds(c, x => x === 'sacred-weapon' || x === 'abjured' || x === 'holy-nimbus' || x === 'elder-champion' || x === 'avenging-angel');
}
