// Wizard behaviour (data: shared/classes/wizard.ts). Hooks: server/rules/classes.ts.
// shortcut: no line-of-sight or "can hear you" checks (Portent, Hypnotic Gaze, Instinctive Charm treat every
// creature on the map as seen), and the gaze only ends by distance at the wizard's turn end; add them with
// vision on the map.
// Reactions to a hit (Projected Ward, Illusory Self, Instinctive Charm) work like the fighter's Parry: NPCs and
// AI-played wizards decide at once; an online player is asked after the hit landed, and a yes gives it back.
// Levels 14-20: Spell Mastery / Signature Spells (bar picks; the class innate casts them), Spell Resistance, Durable Summons,
// Overchannel (a dice wrapper like the sorcerer's), Command Undead (side change kept on an effect), Master Transmuter.
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { MASTER, SHAPES, STONE, THIRD_EYE, masteryOf, portentDice, recoveryBudget, signatureOf, signatureSpent, spellbookOf, wardMax } from '../../../shared/classes/wizard.ts';
import { hasFeature, slotFor, used, usesLeft, humanPlays, clsLevel, levelOf } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { SPELLS, dayKey, spellCount, statsOf, type SpellDef } from '../../../shared/spells.ts';
import type { Character, Id, Token } from '../../../shared/types.ts';
import { darkvisionOf } from '../../../shared/vision.ts';
import { charOfToken, newId, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { perSquare } from '../../../shared/grid.ts';
import { offerReaction, resist, spendUse, type AttackedInfo, type AttackInfo, type CastInfo, type CastingInfo, type DamageInfo, type RollInfo, type SpareInfo } from '../classes.ts';
import { isRefusal, target } from '../combat.ts';
import { addCond, attackRoll, bodies, damage, dropConds, freeAt, adjFt, sizeSq, pointFt, gap, has, heal, hostile, isOut, name, rollEv, saveRoll, settle, spellHooks, stamp, type AttackSpec, type Hit } from '../core.ts';
import { castSpell } from '../spells.ts';
import { typeOf } from '../spell-conds.ts';
import { revert, shapeInto } from './druid.ts';

const res = (c: Character) => (c.resources ??= {});
const feature = (id: string) => FEATURES.find(f => f.id === id)!;
const online = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'];
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !INCAP.some(x => has(c, x)) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
const spendReaction = (ctx: Ctx, c: Character) => {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
};
/** A hit that waits for the player's answer: its damage, this turn only. */
const stash = (ctx: Ctx, c: Character, id: string, n: number, on: Id) => {
  Object.assign(res(c), { [`_${id}`]: n, [`_${id}At`]: stamp(ctx.state) });
  dropConds(c, x => x.startsWith(`${id}:`));
  c.conditions.push(`${id}:${on}`);
};
/** Takes the waiting hit's damage back out (undefined: nothing waits from / for this creature this turn). */
const unstash = (ctx: Ctx, c: Character, id: string, on: Id | undefined) => {
  const n = c.resources?.[`_${id}`] || 0, ok = c.resources?.[`_${id}At`] === stamp(ctx.state) && c.conditions.includes(`${id}:${on}`);
  delete res(c)[`_${id}`];
  delete res(c)[`_${id}At`];
  dropConds(c, x => x.startsWith(`${id}:`));
  return ok ? n : undefined;
};
const charOf = (ctx: Ctx, t?: Token) => (t ? charOfToken(ctx.state, t.id) : undefined);
const EYE_LINE = 'Darkvision 60 ft (The Third Eye)';
const STONE_LINE = "Darkvision 60 ft (Transmuter's Stone)";

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: { at?: [number, number]; dir?: string; item?: string }): Result {
  const who = name(c), s = ctx.state;
  switch (f.id) {
    case 'projected-ward': {
      const tc = charOf(ctx, targets[0]);
      const n = unstash(ctx, c, 'pward', tc?.id);
      if (!tc || !n) return refuse('err.wiz.noTrigger');
      const took = soak(ctx, c, tc, n);
      if (!took) return refuse('err.wiz.noWard');
      heal(ctx, tc, took, 'Projected Ward'); // the player was asked after the hit landed: the ward's part comes back
      return { data: { absorbed: took } };
    }
    case 'illusory-self': {
      const n = unstash(ctx, c, 'illusory', charOf(ctx, targets[0])?.id);
      if (n === undefined) return refuse('err.wiz.noTrigger');
      spendUse(c, f);
      ctx.log('act', msg('log.wiz.illusorySelf', { name: who }));
      if (n) heal(ctx, c, n, 'Illusory Self');
      return { data: { missed: true } };
    }
    case 'instinctive-charm': {
      const att = charOf(ctx, targets[0]);
      const n = unstash(ctx, c, 'icharm', att?.id), spec = SPECS.get(c.id);
      SPECS.delete(c.id);
      if (!att || n === undefined) return refuse('err.wiz.noTrigger');
      return { data: { diverted: divert(ctx, c, att, spec, undefined, n) } };
    }
    case 'benign-transposition':
      return transpose(ctx, c, me, f, opts.at);
    case 'third-eye': {
      const opt = opts.item || 'darkvision';
      if (!THIRD_EYE.includes(opt)) return refuse('err.wiz.badPick', { list: THIRD_EYE.join(', ') });
      closeEye(c);
      c.conditions.push(`third-eye:${opt}`);
      if (opt === 'darkvision' && darkvisionOf(s, c) < 60) c.sheet.features.push(EYE_LINE);
      spendUse(c, f);
      ctx.log('act', msg('log.wiz.eye', { _eye: `wiz.eye.${opt}` }), { who });
      return { data: { sight: opt } };
    }
    case 'malleable-illusions': {
      const item = String(opts.item || '').trim().slice(0, 80) || 'the illusion changes';
      ctx.log('act', msg('log.wiz.malleable', { item }), { who });
      return { data: { item } };
    }
    case 'spell-mastery':
    case 'signature-spells': {
      if (s.combat) return refuse('err.wiz.notInFight');
      const k = String(opts.item || '').trim().toLowerCase(), sp = SPELLS[k];
      const mastery = f.id === 'spell-mastery';
      if (!sp || !spellbookOf(c.sheet).book.includes(k) || (mastery ? sp.lvl > 2 : sp.lvl !== 3)) return refuse('err.wiz.pickBook');
      // Spell Mastery: one per level (a new pick replaces it); Signature Spells: two, a third replaces the older one
      const now = mastery ? masteryOf(c.sheet).filter(x => SPELLS[x].lvl !== sp.lvl) : signatureOf(c.sheet).filter(x => x !== k).slice(-1);
      c.sheet.choices = { ...(c.sheet.choices || {}), [f.id]: [...now, k] };
      ctx.log('act', msg(mastery ? 'log.wiz.mastery' : 'log.wiz.signature', { _sp: `sp.${k}` }), { who });
      return { data: { [f.id]: [...now, k] } };
    }
    case 'overchannel':
      addCond(c, 'overchannel');
      ctx.log('act', msg('log.wiz.overchannelReady'), { who });
      return { data: { ready: true } };
    case 'command-undead':
      return command(ctx, c, me, targets);
    case 'master-transmuter': {
      if (!c.conditions.some(x => x.startsWith('stone:'))) return refuse('err.wiz.noStone');
      const opt = MASTER.includes(String(opts.item)) ? String(opts.item) : 'panacea';
      const r = targets.length ? target(ctx, targets) : { t: me, c };
      if (isRefusal(r)) return r;
      if (opt === 'panacea' && r.c.id !== c.id && gap(s, me, r.t) > adjFt(s)) return refuse('err.pickTarget');
      dropStone(ctx, c);
      res(c)._stoneGone = 1; // a long rest clears it
      ctx.log('act', msg('log.wiz.master', { _pick: `wiz.master.${opt}` }), { who });
      if (opt === 'panacea') {
        // shortcut: curses are the DM's (no curse condition); poison and disease end, HP to full
        dropConds(r.c, x => x === 'poisoned' || x === 'diseased');
        heal(ctx, r.c, r.c.sheet.hp.max - r.c.sheet.hp.cur, 'Panacea');
        ctx.log('act', msg('log.wiz.panacea', { target: name(r.c) }), { who });
      }
      return { data: { spent: opt } };
    }
    case 'transmuters-stone': {
      if (s.combat) return refuse('err.wiz.notInFight');
      if (c.resources?._stoneGone) return refuse('err.wiz.stoneGone');
      const opt = opts.item || 'con';
      if (!STONE.includes(opt)) return refuse('err.wiz.badPick', { list: STONE.join(', ') });
      const r = targets.length ? target(ctx, targets) : { t: me, c };
      if (isRefusal(r)) return r;
      if (r.c.id !== c.id && (hostile(c, r.c) || gap(s, me, r.t) > adjFt(s))) return refuse('err.pickTarget');
      dropStone(ctx, c);
      c.conditions.push(`stone:${r.c.id}:${opt}`);
      if (opt === 'speed') r.c.sheet.speed += 10;
      if (opt === 'darkvision' && darkvisionOf(s, r.c) < 60) r.c.sheet.features.push(STONE_LINE);
      ctx.log('act', msg('log.wiz.stone', { target: name(r.c), _stone: `wiz.stone.${opt}` }), { who });
      return { data: { holder: name(r.c), benefit: opt } };
    }
    case 'shapechanger': {
      if (c.form) return refuse('err.wiz.shaped', { name: who });
      const said = String(opts.item || '').toLowerCase().trim();
      const b = said ? SHAPES().find(x => x.id === said.replace(/[\s_]+/g, '-') || x.name.toLowerCase() === said) : SHAPES().reduce((a, x) => (x.cr > a.cr || (x.cr === a.cr && x.hp > a.hp) ? x : a));
      if (!b) return refuse('err.wiz.badPick', { list: SHAPES().map(x => x.id).join(', ') });
      shapeInto(c, me, b, perSquare(scene(ctx.state)?.grid));
      res(c)._shape = 1;
      spendUse(c, f);
      ctx.log('act', msg('log.wiz.shape', { _beast: `beast.${b.id}` }), { who });
      return { data: { form: b.id } };
    }
    case 'end-shapechange':
      if (!c.form || !c.resources?._shape) return refuse('err.wiz.notShaped');
      unshape(ctx, c);
      return { data: { done: f.id } };
    case 'arcane-recovery': {
      if (!c.resources?._arRest) return refuse('err.wiz.noShortRest');
      const picks = opts.item ? String(opts.item).split(/[^0-9]+/).filter(Boolean).map(Number) : autoPicks(c);
      const err = checkPicks(c, picks);
      if (err) return err;
      recover(ctx, c, f, picks);
      return { data: { recovered: picks } };
    }
    case 'portent': {
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      const dice = portentDice(c);
      if (!dice.length) return refuse('err.wiz.noPortent');
      const want = Number(opts.item);
      const die = dice.find(x => x.value === want) || [...dice].sort((a, b) => (hostile(c, r.c) ? a.value - b.value : b.value - a.value))[0];
      dropConds(c, x => x.startsWith(`portent:${r.c.id}:`) || x.endsWith(`:${die.key}`)); // one die per creature, one creature per die
      c.conditions.push(`portent:${r.c.id}:${die.key}`);
      ctx.log('act', msg('log.wiz.portentSet', { target: name(r.c), n: die.value }), { who });
      return { data: { target: name(r.c), value: die.value } };
    }
    case 'hypnotic-gaze':
      return gaze(ctx, c, me, targets);
    case 'minor-conjuration': {
      const item = String(opts.item || '').trim().slice(0, 60) || 'a small object';
      vanish(ctx, c);
      c.sheet.inventory.push(`${item} (conjured)`);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.wiz.conjures', { item }), { who });
      return { data: { item } };
    }
    case 'improved-minor-illusion': {
      const r = castSpell(ctx, c, me, 'minor illusion', targets, { at: opts.at, dir: opts.dir });
      if (isRefusal(r)) return r;
      ctx.log('act', msg('log.wiz.illusion'), { who });
      return r;
    }
    case 'minor-alchemy': {
      if (ctx.state.combat) return refuse('err.wiz.notInFight');
      const item = String(opts.item || '').trim().slice(0, 80) || 'an object changes its material';
      ctx.log('act', msg('log.wiz.alchemy', { item }), { who });
      return { data: { item } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/* ------------------------------------------------------ Arcane Recovery */

const spentSlots = (c: Character) => statsOf(c).slotsMax.slice(0, 5).map((_m, i) => used(c, `slot${i + 1}`));

/** The best recovery: the highest spent slots first, within the budget. */
function autoPicks(c: Character) {
  const spent = spentSlots(c), out: number[] = [];
  let left = recoveryBudget(clsLevel(c, 'wizard'));
  for (let l = spent.length; l >= 1; l--) {
    while (spent[l - 1] > 0 && l <= left) {
      out.push(l);
      spent[l - 1]--;
      left -= l;
    }
  }
  return out;
}

function checkPicks(c: Character, picks: number[]) {
  if (!picks.length) return refuse('err.wiz.nothingSpent');
  const spent = spentSlots(c), budget = recoveryBudget(clsLevel(c, 'wizard'));
  for (const l of picks) if (!(l >= 1 && l <= 5) || !(spent[l - 1]-- > 0)) return refuse('err.wiz.badSlots', { n: budget });
  if (picks.reduce((a, b) => a + b, 0) > budget) return refuse('err.wiz.badSlots', { n: budget });
}

function recover(ctx: Ctx, c: Character, f: Feature, picks: number[]) {
  for (const l of picks) res(c)[`slot${l}`] = used(c, `slot${l}`) - 1;
  spendUse(c, f);
  delete res(c)._arRest;
  ctx.log('act', msg('log.wiz.recovered', { slots: [...picks].sort((a, b) => b - a).join(', ') }), { who: name(c) });
}

/* ------------------------------------------------------------- Portent */

/** A creature is about to roll a d20 with a Portent die set on it: the die rolls the foretold number. The
 *  table's dice come from ctx.rng, so it answers that number for the d20s of this one roll (both on
 *  advantage) and goes back to the real dice as soon as the roll is shown. */
function portent(ctx: Ctx, roller: Character) {
  for (const w of Object.values(ctx.state.characters)) {
    const cond = w.conditions.find(x => x.startsWith(`portent:${roller.id}:`));
    if (!cond) continue;
    dropConds(w, x => x === cond);
    const k = cond.split(':')[2], n = w.resources?.[k];
    if (n === undefined) continue; // a long rest took the die
    delete res(w)[k];
    res(w).portent = used(w, 'portent') + 1;
    const rng0 = ctx.rng, emit0 = ctx.emit;
    ctx.rng = sides => (sides === 20 ? n : rng0(sides));
    ctx.emit = e => {
      if (e.type === 'roll') Object.assign(ctx, { rng: rng0, emit: emit0 });
      emit0(e);
    };
    ctx.log('act', msg('log.wiz.portentUsed', { target: name(roller), n }), { who: name(w) });
    return;
  }
}

/** Portent on attack rolls; The Third Eye sees invisible creatures within 10 ft. */
export function attack(x: AttackInfo) {
  portent(x.ctx, x.att);
  const sees = (c: Character) => c.conditions.includes('third-eye:see-invisibility') && x.dist <= 10;
  if (has(x.tgt, 'invisible') && sees(x.att)) x.cancel('hidden target');
  if (has(x.att, 'invisible') && sees(x.tgt)) x.cancel('unseen');
}

/** Portent on saves and checks (initiative too); Transmuter's Stone (CON saves); Improved Abjuration (the
 *  ability check of the abjuration spell being cast: Dispel Magic). */
export function roll(x: RollInfo) {
  const { ctx, c } = x;
  portent(ctx, c);
  if (x.kind === 'save' && commanding === c.id) x.adv(1, 'command-undead');
  // Spell Resistance: advantage on saves against spells (not a magic item's)
  if (x.kind === 'save' && x.spell && !x.spell.startsWith('item:') && hasFeature(c, 'spell-resistance')) x.adv(1, 'spell-resistance');
  if (x.kind === 'save' && x.ability === 'con' && !c.sheet.saveProf?.includes('con') && holdsStone(ctx, c, 'con')) x.bonus += `+${statsOf(c).prof}`;
  const now = CASTING.get(ctx);
  if (x.kind === 'check' && now?.id === c.id && SPELLS[now.key]?.school === 'abj' && hasFeature(c, 'improved-abjuration')) x.bonus += `+${statsOf(c).prof}`;
}

/* ------------------------------------------------------- Hypnotic Gaze */

const gazeOf = (w: Character) => w.conditions.find(x => x.startsWith('gaze:'))?.slice(5);

function gaze(ctx: Ctx, c: Character, me: Token, targets: Token[]): Result {
  const r = target(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.c.id === c.id) return refuse('err.pickTarget');
  if (isOut(r.c)) return refuse('err.pickLiving');
  const d = gap(ctx.state, me, r.t);
  if (d > adjFt(ctx.state)) return refuse('err.tooFarTo', { name: name(r.c), d, what: 'Hypnotic Gaze', ft: adjFt(ctx.state) });
  const who = name(c);
  if (gazeOf(c) === r.c.id) {
    res(c)._gazeLeft = 2; // until the end of your next turn again
    ctx.log('act', msg('log.wiz.gazeKeep', { target: name(r.c) }), { who });
    return { data: { target: name(r.c), kept: true } };
  }
  if (c.resources?.[`gaze:${r.c.id}`]) return refuse('err.wiz.gazeImmune', { name: name(r.c) });
  const old = gazeOf(c);
  if (old) endGaze(ctx, c, old);
  const dc = statsOf(c).spellDc, sv = saveRoll(ctx, r.c, 'wis', ['charmed'], dc);
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
  if (sv >= dc) {
    res(c)[`gaze:${r.c.id}`] = 1;
    ctx.log('roll', msg('log.wiz.gazeSave', { target: name(r.c), sv, dc }), { who });
    return { data: { target: name(r.c), saved: true } };
  }
  ctx.log('roll', msg('log.wiz.gazeFail', { target: name(r.c), sv, dc }), { who });
  if (!addCond(r.c, 'charmed', ctx)) return { data: { target: name(r.c), saved: false } }; // immune to charm (Aura of Devotion)
  spellHooks.cond?.(ctx, r.c, 'charmed');
  addCond(r.c, 'incapacitated', ctx);
  spellHooks.cond?.(ctx, r.c, 'incapacitated'); // its concentration ends
  c.conditions.push(`gaze:${r.c.id}`);
  res(c)._gazeLeft = 2;
  return { data: { target: name(r.c), saved: false } };
}

function endGaze(ctx: Ctx, w: Character, id: Id, immune = true) {
  dropConds(w, x => x === `gaze:${id}`);
  delete res(w)._gazeLeft;
  if (immune) res(w)[`gaze:${id}`] = 1; // until the wizard's long rest
  const t = ctx.state.characters[id];
  if (!t) return;
  dropConds(t, x => x === 'charmed' || x === 'incapacitated');
  ctx.log('act', msg('log.wiz.gazeEnds', { target: name(t) }));
}

/* ------------------------------------------------- levels 6 and 10 */

/** Projected Ward / Arcane Ward: the ward of `w` takes up to `n` damage meant for `tc`; returns what it took. */
function soak(ctx: Ctx, w: Character, tc: Character, n: number) {
  const f = feature('arcane-ward'), left = usesLeft(w, f), took = Math.min(left, n);
  if (took <= 0) return 0;
  spendUse(w, f, took);
  ctx.log('act', msg('log.wiz.pward', { target: name(tc), n: took, cur: left - took, max: wardMax(clsLevel(w, 'wizard'), w) }), { who: name(w) });
  return took;
}

/** Instinctive Charm: the attack spec waiting for an online player's answer (by wizard id). */
const SPECS = new Map<Id, AttackSpec>();

/** The creature an attack can be diverted to: the closest one to the attacker in its reach (not the wizard
 *  or the attacker). shortcut: a ranged attack reaches 60 ft or as far as it went, weapon ranges aren't here. */
function divertTo(ctx: Ctx, w: Character, att: Character, a: AttackSpec | undefined) {
  const s = ctx.state, atok = tokenOfChar(s, att.id), wtok = tokenOfChar(s, w.id);
  if (!atok || !wtok) return;
  const reach = Math.max(a?.melee ? adjFt(s) : 60, gap(s, atok, wtok));
  return bodies(s)
    .filter(b => b.c.id !== w.id && b.c.id !== att.id && !has(b.c, 'dead') && gap(s, atok, b.t) <= reach)
    .sort((x, y) => gap(s, atok, x.t) - gap(s, atok, y.t))[0];
}

/** Instinctive Charm: the attacker saves (WIS); a failure sends the attack at the closest other creature.
 *  `out` is the hit still to be applied (decided at once), `back` the damage to give back (asked later). */
function divert(ctx: Ctx, w: Character, att: Character, a: AttackSpec | undefined, out?: Hit, back = 0) {
  const dc = statsOf(w).spellDc, sv = saveRoll(ctx, att, 'wis', ['charmed'], dc);
  if (sv >= dc) {
    res(w)[`charm:${att.id}`] = 1; // immune until the wizard's long rest
    ctx.log('roll', msg('log.wiz.charmSave', { target: name(att), sv, dc }), { who: name(w) });
    return false;
  }
  const other = divertTo(ctx, w, att, a), atok = tokenOfChar(ctx.state, att.id);
  if (out) Object.assign(out, { miss: true, damage: 0, cond: undefined, crit: undefined });
  else if (back) heal(ctx, w, back, 'Instinctive Charm');
  ctx.log('roll', msg('log.wiz.charmFail', { target: name(att), sv, dc, other: other ? name(other.c) : '-' }), { who: name(w) });
  if (!other || !atok || !a || isOut(att)) return true;
  const h = attackRoll(ctx, att, atok, other.c, other.t, a);
  settle(ctx, `${name(att)}: ${a.name} -> ${name(other.c)}`, [h]);
  return true;
}

let commanding: Id | undefined; // Command Undead: the undead whose CHA save gets advantage (INT 8 or more)

/** Command Undead (Necromancy 14): an undead within 60 ft saves (CHA) or turns to the wizard's side and obeys it. One that
 *  saves can't be commanded again (kept in resources: shortcut, a long rest forgets it). */
function command(ctx: Ctx, c: Character, me: Token, targets: Token[]): Result {
  const r = target(ctx, targets);
  if (isRefusal(r)) return r;
  if (!/undead/.test(typeOf(ctx.state, r.c)) && !SOULLESS_UNDEAD.test(`${r.c.sheet.race || ''} ${r.c.sheet.name}`)) return refuse('err.wiz.notUndead');
  if (c.resources?.[`cmd:${r.c.id}`]) return refuse('err.wiz.commandAgain', { name: name(r.c) });
  const d = gap(ctx.state, me, r.t);
  if (d > 60) return refuse('err.tooFarFor', { d, what: 'Command Undead', ft: 60 });
  const dc = statsOf(c).spellDc;
  commanding = r.c.sheet.abilities.int >= 8 ? r.c.id : undefined;
  const sv = saveRoll(ctx, r.c, 'cha', ['charmed'], dc);
  commanding = undefined;
  const ok = sv >= dc;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
  ctx.log('roll', msg('log.wiz.command', { target: name(r.c), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  if (ok) {
    res(c)[`cmd:${r.c.id}`] = 1;
    return { data: { target: name(r.c), saved: true } };
  }
  // it fights for the wizard from now on (the effect keeps its old side, like Dominate)
  // shortcut: the hourly save of an undead with INT 12+ is the DM's
  (c.effects ??= []).push({ id: newId('e'), spell: 'command undead', slot: 0, left: 1e6, targets: [r.c.id], sides: { [r.c.id]: r.c.side } });
  r.c.side = c.side;
  return { data: { target: name(r.c), saved: false } };
}
const SOULLESS_UNDEAD = /zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|spect|undead/i;

/** Benign Transposition: teleport up to 30 ft, or swap with a willing Small or Medium ally on that square. */
function transpose(ctx: Ctx, c: Character, me: Token, f: Feature, at?: [number, number]): Result {
  const s = ctx.state;
  if (!Array.isArray(at) || at.length !== 2) return refuse('err.pickSquare');
  const x = Math.round(Number(at[0])), y = Math.round(Number(at[1]));
  const d = pointFt(s, me, [x, y]);
  if (d > 30) return refuse('err.tooFarFor', { d, what: f.name, ft: 30 });
  const there = bodies(s).find(b => b.t.id !== me.id && !has(b.c, 'dead') && x >= b.t.x && x < b.t.x + b.t.size && y >= b.t.y && y < b.t.y + b.t.size);
  ctx.emit({ type: 'fx', fx: 'misty step', from: me.id, at: [x, y] });
  if (there) {
    if (hostile(c, there.c) || there.c.side !== c.side || sizeSq(s, there.t) > 1 || sizeSq(s, me) > 1) return refuse('err.wiz.swap');
    const [ox, oy] = [me.x, me.y];
    Object.assign(me, { x: there.t.x, y: there.t.y });
    Object.assign(there.t, { x: ox, y: oy });
    ctx.log('act', msg('log.wiz.transposeSwap', { target: name(there.c) }), { who: name(c) });
  } else {
    if (!freeAt(s, x, y, me.size, me.id)) return refuse('err.squareTaken');
    Object.assign(me, { x, y }); // a teleport: no walk, no movement used
    ctx.log('act', msg('log.wiz.transpose'), { who: name(c) });
  }
  spendUse(c, f);
  return { data: { at: [me.x, me.y] } };
}

/** The Third Eye closes (a rest, or a new sight). */
function closeEye(c: Character) {
  dropConds(c, x => x.startsWith('third-eye:'));
  c.sheet.features = c.sheet.features.filter(x => x !== EYE_LINE);
}

/** A stone held by `c` with this benefit (from any transmuter). */
const holdsStone = (ctx: Ctx, c: Character, opt: string) => Object.values(ctx.state.characters).some(w => w.conditions.includes(`stone:${c.id}:${opt}`));

/** The wizard's old Transmuter's Stone stops working (a new one is made). */
function dropStone(ctx: Ctx, w: Character) {
  for (const cond of w.conditions.filter(x => x.startsWith('stone:'))) {
    const [, id, opt] = cond.split(':'), h = ctx.state.characters[id];
    if (h && opt === 'speed') h.sheet.speed -= 10;
    if (h && opt === 'darkvision') h.sheet.features = h.sheet.features.filter(x => x !== STONE_LINE);
  }
  dropConds(w, x => x.startsWith('stone:'));
}

/** Shapechanger ends: back to the wizard's own body and hit points. */
function unshape(ctx: Ctx, c: Character) {
  delete res(c)._shape;
  if (!c.form) return;
  revert(ctx, c);
  ctx.log('act', msg('log.wiz.shapeEnd'), { who: name(c) });
}

/** Spell slots spent so far (slot1..slot9), to tell a cast with a slot from a ritual. */
const spent = (c: Character) => Array.from({ length: 9 }, (_, i) => used(c, `slot${i + 1}`));
/** The cast running now (per action): who, which spell, the slots before it. */
const CASTING = new WeakMap<Ctx, { id: Id; key: string; before: number[]; over?: () => void; chars?: Set<Id> }>();

/** Overchannel: a readied evoker's wizard spell of 1st-5th level that deals damage rolls its damage dice at their maximum
 *  (only the sizes of its damage dice: the attack's d20 stays). Returns the way back to the real dice. */
function overchannel(ctx: Ctx, c: Character, sp: SpellDef) {
  const faces = new Set([sp.dmg, sp.split?.dice, sp.up?.dmg, sp.hurt].flatMap(d => [...String(d || '').matchAll(/d(\d+)/g)].map(m => Number(m[1]))));
  const base = ctx.rng, mine = (sides: number) => (faces.has(sides) ? sides : base(sides));
  ctx.rng = mine;
  return () => void (ctx.rng === mine && (ctx.rng = base));
}

/** Before a cast: Potent Cantrip (half on a save), Empowered Evocation (+INT to one damage roll), Split
 *  Enchantment (a second target); the slots are noted for Expert Divination. */
export function casting(x: CastingInfo) {
  const { c, sp } = x;
  CASTING.set(x.ctx, { id: c.id, key: x.key, before: spent(c), chars: sp?.summon && hasFeature(c, 'durable-summons') ? new Set(Object.keys(x.ctx.state.characters)) : undefined });
  if (!sp || !levelOf(c, 'wizard')) return;
  if (has(c, 'overchannel') && sp.dmg && sp.kind !== 'heal' && sp.lvl >= 1 && sp.lvl <= 5 && sp.classes.includes('wizard') && !x.fromItem && hasFeature(c, 'overchannel')) {
    CASTING.get(x.ctx)!.over = overchannel(x.ctx, c, sp);
    x.ctx.log('act', msg('log.wiz.overchannel', { _sp: `sp.${x.key}` }), { who: name(c) });
  }
  const slot = x.slot ?? (sp.lvl ? slotFor(c, sp.lvl) || sp.lvl : 0), n = spellCount(sp, slot, statsOf(c).castLevel);
  let copy: SpellDef | undefined;
  const edit = () => (copy ??= { ...x.sp });
  if (!sp.lvl && sp.save && sp.dmg && !sp.half && hasFeature(c, 'potent-cantrip')) edit().half = true;
  if (sp.school === 'evo' && sp.dmg && ['atk', 'save', 'area'].includes(sp.kind) && !sp.mod && n === 1 && hasFeature(c, 'empowered-evocation')) edit().mod = true;
  const two = x.targets.length === 2 && x.targets[0].id !== x.targets[1].id;
  if (sp.school === 'enc' && sp.lvl >= 1 && ['save', 'buff'].includes(sp.kind) && n === 1 && two && hasFeature(c, 'split-enchantment')) Object.assign(edit(), { count: 2, up: sp.up && { ...sp.up, count: 0 } });
  if (copy) x.sp = copy;
}

/** Focused Conjuration: damage doesn't break concentration on a conjuration spell. */
export function keepFocus(ctx: Ctx, c: Character, key: string) {
  if (SPELLS[key]?.school !== 'con' || !hasFeature(c, 'focused-conjuration')) return false;
  ctx.log('act', msg('log.wiz.focus', { name: name(c), _sp: `sp.${key}` }));
  return true;
}

/** A hit on the wizard: Illusory Self makes it miss; Instinctive Charm sends it at someone else. */
export function attacked(x: AttackedInfo) {
  const { ctx, att, tgt, out } = x;
  if (out.miss || out.held || att.id === tgt.id || isOut(tgt) || !canReact(ctx, tgt)) return;
  const self = feature('illusory-self');
  if (hasFeature(tgt, self.id) && usesLeft(tgt, self) > 0) {
    if (online(ctx, tgt)) {
      stash(ctx, tgt, 'illusory', out.damage, att.id);
      return void offerReaction(ctx, tgt, self.id, att);
    }
    spendUse(tgt, self);
    spendReaction(ctx, tgt);
    Object.assign(out, { miss: true, damage: 0, cond: undefined, crit: undefined });
    ctx.log('act', msg('log.wiz.illusorySelf', { name: name(tgt) }));
    return;
  }
  if (!hasFeature(tgt, 'instinctive-charm') || tgt.resources?.[`charm:${att.id}`] || x.dist > 30 || !divertTo(ctx, tgt, att, x.a)) return;
  if (online(ctx, tgt)) {
    stash(ctx, tgt, 'icharm', out.damage, att.id);
    SPECS.set(tgt.id, { ...x.a });
    return void offerReaction(ctx, tgt, 'instinctive-charm', att);
  }
  spendReaction(ctx, tgt);
  divert(ctx, tgt, att, { ...x.a }, out);
}

/* ------------------------------------------------- damage, casts, turns */

/** Resistances (Inured to Undeath, Transmuter's Stone); Arcane Ward takes the damage first, a nearby
 *  abjurer's Projected Ward for an ally; damage breaks a Hypnotic Gaze on the creature. */
export function damaged(x: DamageInfo) {
  const { ctx, c } = x;
  let n = x.amount;
  const type = (x.type || '').toLowerCase();
  if (n > 0 && type.includes('necrotic') && hasFeature(c, 'inured-to-undeath')) n = resist(x, n);
  if (n > 0 && x.spell && hasFeature(c, 'spell-resistance')) n = resist(x, n);
  if (n > 0 && STONE.slice(3).some(t => type.includes(t) && holdsStone(ctx, c, t))) n = resist(x, n);
  if (n > 0) for (const w of Object.values(ctx.state.characters)) if (gazeOf(w) === c.id) endGaze(ctx, w, c.id);
  if (n > 0 && c.sheet.hp.cur > 0) n -= projectWard(ctx, c, n);
  if (n > 0 && c.resources?._arcaneWard && hasFeature(c, 'arcane-ward')) {
    const f = feature('arcane-ward'), max = wardMax(clsLevel(c, 'wizard'), c), left = usesLeft(c, f);
    const took = Math.min(left, n);
    if (took > 0) {
      spendUse(c, f, took);
      n -= took;
      ctx.log('act', msg('log.wiz.wardTakes', { name: name(c), n: took, cur: left - took, max }));
    }
  }
  return n;
}

/** Projected Ward: an abjurer within 30 ft lets the ward take damage meant for an ally (its reaction).
 *  Returns what the ward took now (an online player is asked instead: 0 now, given back on a yes). */
function projectWard(ctx: Ctx, c: Character, n: number) {
  const s = ctx.state, me = tokenOfChar(s, c.id);
  if (!me) return 0;
  for (const w of Object.values(s.characters)) {
    if (w.id === c.id || hostile(w, c) || !w.resources?._arcaneWard || !hasFeature(w, 'projected-ward') || !canReact(ctx, w)) continue;
    const wt = tokenOfChar(s, w.id);
    if (!wt || gap(s, wt, me) > 30 || usesLeft(w, feature('arcane-ward')) <= 0) continue;
    if (online(ctx, w)) {
      stash(ctx, w, 'pward', n, c.id);
      offerReaction(ctx, w, 'projected-ward', c);
      return 0;
    }
    spendReaction(ctx, w);
    return soak(ctx, w, c, n);
  }
  return 0;
}

const SOULLESS =/undead|construct|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|spect|golem|animated|homunculus/i;

/** Arcane Ward comes up with (and is fed by) abjuration spells; Grim Harvest heals on a kill; conjuration
 *  spells bring Benign Transposition back; Expert Divination returns a lower slot; Undead Thralls. */
export function cast(x: CastInfo) {
  const { ctx, c, key, slot } = x;
  const sp = SPELLS[key], who = name(c);
  const was = CASTING.get(ctx);
  CASTING.delete(ctx);
  if (was?.over && was.id === c.id) {
    // Overchannel: the first use after a long rest is free, then 2d12 necrotic per spell level, +1d12 per level each time
    // (no damage type: it ignores resistance and immunity)
    was.over();
    dropConds(c, y => y === 'overchannel');
    const n = used(c, '_overchannel');
    res(c)._overchannel = n + 1;
    if (n && sp) {
      const hurt = rollEv(ctx, name(c), 'Overchannel', `${(n + 1) * sp.lvl}d12`).total;
      ctx.log('act', msg('log.wiz.overchannelHurt', { name: name(c), n: hurt }));
      damage(ctx, c, hurt, {});
    }
  }
  if (!sp || slot < 1) return;
  // Signature Spells: the free cast is used; until a rest the spell takes a slot (the class innate drops it)
  if (signatureOf(c.sheet).includes(key) && used(c, dayKey(key)) && hasFeature(c, 'signature-spells')) {
    delete res(c)[dayKey(key)];
    c.sheet.choices = { ...(c.sheet.choices || {}), 'signature-spent': [...signatureSpent(c.sheet), key] };
  }
  // Durable Summons: what a conjuration spell brought has 30 temporary hit points
  if (sp.school === 'con' && hasFeature(c, 'durable-summons')) {
    // the creatures this cast brought (its effect is made after this hook): the ones that weren't there before it
    const got = was?.chars ? Object.values(ctx.state.characters).filter(b => !was.chars!.has(b.id) && b.owner === c.id) : [];
    for (const b of got) b.sheet.hp.temp = Math.max(b.sheet.hp.temp, 30);
    if (got.length) ctx.log('act', msg('log.wiz.durable', { names: got.map(name).join(', ') }), { who });
  }
  const bt = feature('benign-transposition');
  if (sp.school === 'con' && used(c, bt.id) && hasFeature(c, bt.id)) {
    res(c)[bt.id] = 0;
    ctx.log('act', msg('log.wiz.transposeBack', { name: who }));
  }
  if (sp.school === 'div' && was?.id === c.id && hasFeature(c, 'expert-divination')) {
    const now = spent(c), lvl = now.findIndex((n, i) => n > was.before[i]) + 1; // the slot this cast spent (0: none, a ritual)
    for (let l = Math.min(lvl - 1, 5); lvl >= 2 && l >= 1; l--) {
      if (!used(c, `slot${l}`)) continue;
      res(c)[`slot${l}`] = used(c, `slot${l}`) - 1;
      ctx.log('act', msg('log.wiz.expertDiv', { n: l }), { who });
      break;
    }
  }
  if (key === 'animate dead' && hasFeature(c, 'undead-thralls')) ctx.log('act', msg('log.wiz.thralls', { hp: clsLevel(c, 'wizard'), prof: statsOf(c).prof }), { who });
  if (sp.school === 'abj' && hasFeature(c, 'arcane-ward')) {
    const f = feature('arcane-ward'), L = clsLevel(c, 'wizard');
    if (!c.resources?._arcaneWard) {
      res(c)._arcaneWard = 1;
      res(c)[f.id] = 0;
      ctx.log('act', msg('log.wiz.wardUp', { n: wardMax(L, c) }), { who });
    } else {
      const back = Math.min(used(c, f.id), 2 * slot);
      res(c)[f.id] = used(c, f.id) - back;
      if (back) ctx.log('act', msg('log.wiz.wardCharged', { n: back, cur: usesLeft(c, f), max: wardMax(L, c) }), { who });
    }
  }
  if (hasFeature(c, 'grim-harvest') && c.resources?._harvest !== stamp(ctx.state)) {
    const fed = x.killed.some(id => {
      const k = ctx.state.characters[id];
      return k && k.id !== c.id && !SOULLESS.test(`${k.sheet.race || ''} ${k.sheet.name} ${k.sheet.notes || ''}`);
    });
    if (!fed) return;
    heal(ctx, c, (sp.school === 'nec' ? 3 : 2) * slot, 'Grim Harvest');
    if (ctx.state.combat) res(c)._harvest = stamp(ctx.state);
  }
}

/** Sculpt Spells: allies in the wizard's evocation spell pass the save untouched (1 + the spell's level). */
export function spare(x: SpareInfo) {
  const { ctx, c } = x;
  if (SPELLS[x.key]?.school !== 'evo' || !hasFeature(c, 'sculpt-spells')) return;
  const friends = x.chars.filter(y => y.id !== c.id && !hostile(c, y)).sort((a, b) => Number(b.side === c.side) - Number(a.side === c.side));
  const picked = friends.slice(0, 1 + x.slot);
  if (!picked.length) return;
  for (const y of picked) x.spare(y.id, true);
  ctx.log('act', msg('log.wiz.sculpt', { names: picked.map(name).join(', ') }), { who: name(c) });
}

/** A creature's turn begins: an online diviner is asked whether to set a Portent die on it. Arcane
 *  Recovery's moment (right after a short rest) is over once a fight runs. */
export function turnStart(ctx: Ctx, c: Character) {
  if (c.resources?._arRest) delete c.resources._arRest;
  if (isOut(c) || has(c, 'hidden') || has(c, 'invisible')) return;
  for (const w of Object.values(ctx.state.characters)) {
    if (!portentDice(w).length || !online(ctx, w) || isOut(w) || w.conditions.some(x => x.startsWith('portent:'))) continue;
    if (!hasFeature(w, 'portent') || !tokenOfChar(ctx.state, w.id)) continue;
    offerReaction(ctx, w, 'portent', c);
  }
}

/** A creature's turn ends: an unused Portent on it lapses (the die stays); the wizard's gaze runs down. */
export function turnEnd(ctx: Ctx, c: Character) {
  for (const w of Object.values(ctx.state.characters)) dropConds(w, x => x.startsWith(`portent:${c.id}:`));
  const id = gazeOf(c);
  if (!id) return;
  const me = tokenOfChar(ctx.state, c.id), them = tokenOfChar(ctx.state, id);
  res(c)._gazeLeft = (c.resources?._gazeLeft || 1) - 1;
  if (!c.resources!._gazeLeft || !me || !them || gap(ctx.state, me, them) > adjFt(ctx.state)) endGaze(ctx, c, id);
}

/* ---------------------------------------------------------------- rests */

/** The conjured object of Minor Conjuration is gone (an hour passed, or a new one). */
function vanish(ctx: Ctx, c: Character) {
  const inv = c.sheet.inventory;
  for (let i = inv.length - 1; i >= 0; i--) {
    if (!inv[i].endsWith(' (conjured)')) continue;
    ctx.log('act', msg('log.wiz.vanishes', { item: inv[i].slice(0, -11), name: name(c) }));
    inv.splice(i, 1);
  }
}

export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  vanish(ctx, c);
  dropConds(c, y => y === 'overchannel');
  if (c.sheet.choices?.['signature-spent']) delete c.sheet.choices['signature-spent']; // the free casts come back
  closeEye(c);
  if (c.resources?._shape) unshape(ctx, c); // Polymorph lasts an hour at most (a long rest: the druid module reverts any form)
  const gazing = gazeOf(c);
  if (gazing) endGaze(ctx, c, gazing, kind === 'short');
  if (kind === 'long') {
    dropConds(c, x => x.startsWith('portent:'));
    if (hasFeature(c, 'portent')) {
      const dice = Array.from({ length: clsLevel(c, 'wizard') >= 14 ? 3 : 2 }, (_, i) => {
        const n = rollEv(ctx, name(c), 'Portent', '1d20').total;
        res(c)[`portent.${i}`] = n;
        return n;
      });
      ctx.log('act', msg('log.wiz.portentRolled', { dice: dice.join(', ') }), { who: name(c) });
    }
    return;
  }
  // short rest: Arcane Recovery's moment. Unclaimed PCs and NPCs (the AI plays them) take the best slots at
  // once; a player's wizard gets the button and a line in the log.
  const f = feature('arcane-recovery');
  if (!hasFeature(c, f.id) || !usesLeft(c, f)) return;
  res(c)._arRest = 1;
  const picks = autoPicks(c);
  if (!picks.length) return;
  if (c.player) ctx.log('sys', msg('log.wiz.recoveryReady', { name: name(c) }));
  else recover(ctx, c, f, picks);
}
