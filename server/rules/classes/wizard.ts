// Wizard behaviour (data: shared/classes/wizard.ts). Hooks: server/rules/classes.ts.
// shortcut: no line-of-sight or "can hear you" checks (Portent, Hypnotic Gaze treat every creature on the map as
// seen), and the gaze only ends by distance at the wizard's turn end; add them with vision on the map.
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { portentDice, recoveryBudget, wardMax } from '../../../shared/classes/wizard.ts';
import { hasFeature, used, usesLeft } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { SPELLS, statsOf } from '../../../shared/spells.ts';
import type { Character, Id, Token } from '../../../shared/types.ts';
import { refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { offerReaction, spendUse, type AttackInfo, type CastInfo, type DamageInfo, type RollInfo, type SpareInfo } from '../classes.ts';
import { isRefusal, target } from '../combat.ts';
import { addCond, dropConds, ftPer, gap, has, heal, hostile, isOut, name, rollEv, saveRoll, spellHooks, stamp } from '../core.ts';
import { castSpell } from '../spells.ts';

const res = (c: Character) => (c.resources ??= {});
const feature = (id: string) => FEATURES.find(f => f.id === id)!;
const online = (ctx: Ctx, c: Character) => c.kind === 'pc' && !!c.player && !!ctx.state.players[c.player]?.online;

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: { at?: [number, number]; dir?: string; item?: string }): Result {
  const who = name(c);
  switch (f.id) {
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
  let left = recoveryBudget(statsOf(c).level);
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
  const spent = spentSlots(c), budget = recoveryBudget(statsOf(c).level);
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

/** Portent on attack rolls. */
export function attack(x: AttackInfo) {
  portent(x.ctx, x.att);
}

/** Portent on saves and checks (initiative too). */
export function roll(x: RollInfo) {
  portent(x.ctx, x.c);
}

/* ------------------------------------------------------- Hypnotic Gaze */

const gazeOf = (w: Character) => w.conditions.find(x => x.startsWith('gaze:'))?.slice(5);

function gaze(ctx: Ctx, c: Character, me: Token, targets: Token[]): Result {
  const r = target(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.c.id === c.id) return refuse('err.pickTarget');
  if (isOut(r.c)) return refuse('err.pickLiving');
  const d = gap(ctx.state, me, r.t);
  if (d > ftPer(ctx.state)) return refuse('err.tooFarTo', { name: name(r.c), d, what: 'Hypnotic Gaze', ft: ftPer(ctx.state) });
  const who = name(c);
  if (gazeOf(c) === r.c.id) {
    res(c)._gazeLeft = 2; // until the end of your next turn again
    ctx.log('act', msg('log.wiz.gazeKeep', { target: name(r.c) }), { who });
    return { data: { target: name(r.c), kept: true } };
  }
  if (c.resources?.[`gaze:${r.c.id}`]) return refuse('err.wiz.gazeImmune', { name: name(r.c) });
  const old = gazeOf(c);
  if (old) endGaze(ctx, c, old);
  const dc = statsOf(c).spellDc, sv = saveRoll(ctx, r.c, 'wis');
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
  if (sv >= dc) {
    res(c)[`gaze:${r.c.id}`] = 1;
    ctx.log('roll', msg('log.wiz.gazeSave', { target: name(r.c), sv, dc }), { who });
    return { data: { target: name(r.c), saved: true } };
  }
  for (const x of ['charmed', 'incapacitated']) {
    addCond(r.c, x);
    spellHooks.cond?.(ctx, r.c, x); // incapacitated: its concentration ends
  }
  c.conditions.push(`gaze:${r.c.id}`);
  res(c)._gazeLeft = 2;
  ctx.log('roll', msg('log.wiz.gazeFail', { target: name(r.c), sv, dc }), { who });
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

/* ------------------------------------------------- damage, casts, turns */

/** Arcane Ward takes the damage first; damage breaks a Hypnotic Gaze on the creature. */
export function damaged(x: DamageInfo) {
  const { ctx, c } = x;
  let n = x.amount;
  if (n > 0) for (const w of Object.values(ctx.state.characters)) if (gazeOf(w) === c.id) endGaze(ctx, w, c.id);
  if (n > 0 && c.resources?._ward && hasFeature(c, 'arcane-ward')) {
    const f = feature('arcane-ward'), max = wardMax(statsOf(c).level, c), left = usesLeft(c, f);
    const took = Math.min(left, n);
    if (took > 0) {
      spendUse(c, f, took);
      n -= took;
      ctx.log('act', msg('log.wiz.wardTakes', { name: name(c), n: took, cur: left - took, max }));
    }
  }
  return n;
}

const SOULLESS = /undead|construct|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|spect|golem|animated|homunculus/i;

/** Arcane Ward comes up with (and is fed by) abjuration spells; Grim Harvest heals on a kill. */
export function cast(x: CastInfo) {
  const { ctx, c, key, slot } = x;
  const sp = SPELLS[key], who = name(c);
  if (!sp || slot < 1) return;
  if (sp.school === 'abj' && hasFeature(c, 'arcane-ward')) {
    const f = feature('arcane-ward'), L = statsOf(c).level;
    if (!c.resources?._ward) {
      res(c)._ward = 1;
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
  if (!c.resources!._gazeLeft || !me || !them || gap(ctx.state, me, them) > ftPer(ctx.state)) endGaze(ctx, c, id);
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
  const gazing = gazeOf(c);
  if (gazing) endGaze(ctx, c, gazing, kind === 'short');
  if (kind === 'long') {
    dropConds(c, x => x.startsWith('portent:'));
    if (hasFeature(c, 'portent')) {
      const dice = Array.from({ length: statsOf(c).level >= 14 ? 3 : 2 }, (_, i) => {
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
