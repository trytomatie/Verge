// Bard behaviour (data: shared/classes/bard.ts). Hooks: server/rules/classes.ts.
//
// Bardic Inspiration: the inspired creature carries the condition 'inspired' and the die size in
// resources._inspire (_inspireValor = 1 when a College of Valor bard gave it). Like BG3 it is used by
// itself: on an attack roll that misses by no more than the die, else on the next save or ability check
// (before the roll: the engine doesn't tell those hooks the DC). A Valor die also goes onto the next
// weapon hit's damage, or (reaction) onto AC against a hit it can turn into a miss.
// Cutting Words: a bard at the table readies it from the bar on a creature (resources._cut = die, taken
// off its next attack roll or ability check, gone at the end of its turn); NPC and AI-played bards use it
// by themselves when it can turn an enemy's hit on them or an ally into a miss.
// Countercharm (6): condition 'countercharm' on the bard until the end of its next turn (resources._cc counts
// the turn ends); friendly creatures within 30 ft get advantage on saves whose failure charms or frightens
// (RollInfo.against). Valor Extra Attack (6): hooks.attacks. Magical Secrets: level-up picks only.
import { COUNTERCHARM_FT, inspirationDie, songDie } from '../../../shared/classes/bard.ts';
import { mod } from '../../../shared/classes/common.ts';
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { msg, nest } from '../../../shared/i18n/index.ts';
import { hasFeature, usesLeft } from '../../../shared/hotbar.ts';
import { checkBonus, SKILLS, statsOf } from '../../../shared/spells.ts';
import type { Ability, Character, Token } from '../../../shared/types.ts';
import { refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { spendUse, type HitInfo, type RolledInfo, type RollInfo } from '../classes.ts';
import { isRefusal, target, tooFar } from '../combat.ts';
import { addCond, bodies, dropConds, gap, has, heal, hostile, isOut, name, rollEv } from '../core.ts';

const BI = () => FEATURES.find(f => f.id === 'bardic-inspiration')!;
const STUCK = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'];
const canAct = (c: Character) => !isOut(c) && !STUCK.some(x => has(c, x));
const hasReaction = (ctx: Ctx, c: Character) => ctx.state.combat?.economy[c.id]?.reaction !== false;
const spendReaction = (ctx: Ctx, c: Character) => {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
};
/** A player at the table decides for their own bard; everyone else (AI, NPCs) decides at once. */
const atTable = (ctx: Ctx, c: Character) => c.kind === 'pc' && !!c.player && !!ctx.state.players[c.player]?.online;
const picks = (c: Character, id: string): string[] => {
  const v = c.sheet.choices?.[id];
  return v && hasFeature(c, id) ? (Array.isArray(v) ? v : [v]) : [];
};

/** The inspiration die a creature carries (0 = none). */
const dieOf = (c: Character) => (has(c, 'inspired') ? c.resources?._inspire || 0 : 0);
function spendInspiration(c: Character) {
  dropConds(c, x => x === 'inspired');
  if (c.resources) {
    delete c.resources._inspire;
    delete c.resources._inspireValor;
  }
}

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  const level = statsOf(c).level, die = inspirationDie(level);
  switch (f.id) {
    case 'bardic-inspiration': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.inspireSelf');
      if (dieOf(r.c)) return refuse('err.alreadyInspired', { name: name(r.c) });
      const far = tooFar(ctx, me, r.t, 60, f.name);
      if (far) return far;
      addCond(r.c, 'inspired'); // a fight condition: a fight's start and end and rests clear it (shortcut: no 10-minute clock)
      const res = (r.c.resources ??= {});
      res._inspire = die;
      if (hasFeature(c, 'combat-inspiration')) res._inspireValor = 1;
      else delete res._inspireValor;
      spendUse(c, f);
      ctx.log('act', msg('log.inspires', { target: name(r.c), ...nest(f.text!(level), '_text') }), { who: name(c) });
      return { data: { inspired: name(r.c), die: `d${die}` } };
    }
    case 'cutting-words': {
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.cutSelf');
      if (!usesLeft(c, BI())) return refuse('err.noInspiration');
      const far = tooFar(ctx, me, r.t, 60, f.name);
      if (far) return far;
      (r.c.resources ??= {})._cut = die;
      spendUse(c, BI());
      ctx.log('act', msg('log.cuttingReady', { target: name(r.c), die }), { who: name(c) });
      return { data: { cut: name(r.c), die: `d${die}` } };
    }
    case 'countercharm': {
      addCond(c, 'countercharm');
      (c.resources ??= {})._cc = 1;
      ctx.log('act', msg('log.countercharm'), { who: name(c) });
      return { data: { countercharm: true, ft: COUNTERCHARM_FT } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** After an attack roll: Bardic Inspiration on a miss, Cutting Words and Combat Inspiration on a hit. */
export function rolled(x: RolledInfo) {
  const { ctx, att, tgt } = x;
  if (x.nat === 1 || x.nat >= x.critOn) return; // decided by the d20 alone
  // the attacker's own inspiration, when it can turn the miss into a hit
  const mine = dieOf(att);
  if (mine && x.total < x.ac && x.total + mine >= x.ac) {
    const n = rollEv(ctx, name(att), 'Bardic Inspiration', `1d${mine}`).total;
    x.total += n;
    spendInspiration(att);
    ctx.log('act', msg('log.inspireUsed', { n }), { who: name(att) });
  }
  // a readied Cutting Words comes off whatever the roll is
  const cut = att.resources?._cut;
  if (cut) {
    delete att.resources!._cut;
    const n = rollEv(ctx, name(att), 'Cutting Words', `1d${cut}`).total;
    x.total -= n;
    ctx.log('act', msg('log.cuttingWords', { target: name(att), n }));
  }
  if (x.total < x.ac) return;
  // an NPC or AI-played Lore bard nearby turns an enemy's hit into a miss when the die can do it
  for (const b of bodies(ctx.state)) {
    const bard = b.c;
    if (!hasFeature(bard, 'cutting-words') || atTable(ctx, bard) || !canAct(bard) || !hasReaction(ctx, bard)) continue;
    if (!hostile(bard, att) || hostile(bard, tgt) || !usesLeft(bard, BI()) || gap(ctx.state, b.t, x.atok) > 60) continue;
    const die = inspirationDie(statsOf(bard).level);
    if (x.total - die >= x.ac) continue;
    const n = rollEv(ctx, name(bard), 'Cutting Words', `1d${die}`).total;
    x.total -= n;
    spendUse(bard, BI());
    spendReaction(ctx, bard);
    ctx.log('act', msg('log.cuttingWords', { target: name(att), n }), { who: name(bard) });
    break;
  }
  // Combat Inspiration: the target's Valor die onto its AC (its reaction)
  const own = dieOf(tgt);
  if (own && tgt.resources?._inspireValor && x.total >= x.ac && x.total < x.ac + own && canAct(tgt) && hasReaction(ctx, tgt)) {
    const n = rollEv(ctx, name(tgt), 'Combat Inspiration', `1d${own}`).total;
    x.ac += n;
    spendInspiration(tgt);
    spendReaction(ctx, tgt);
    ctx.log('act', msg('log.inspireAc', { n, ac: x.ac }), { who: name(tgt) });
  }
}

/** Combat Inspiration: a Valor die onto the damage of a weapon hit. */
export function hit(x: HitInfo) {
  const die = dieOf(x.att);
  if (!die || !x.att.resources?._inspireValor || x.a.spell) return;
  x.extra(`+1d${die}`, 'combat-inspiration');
  spendInspiration(x.att);
}

/** What a bard's check is missing on the sheet's number: Jack of All Trades (half proficiency where not
 *  proficient, initiative too), Lore's bonus skills and Expertise (stored totals may already have them). */
function bardCheckBonus(c: Character, key: string, init: boolean) {
  const jack = hasFeature(c, 'jack-of-all-trades');
  const lore = picks(c, 'lore-proficiencies'), expert = [...picks(c, 'expertise-bard'), ...picks(c, 'expertise-bard-10')];
  if (!jack && !lore.length && !expert.length) return 0;
  const sh = c.sheet, p = statsOf(c).prof;
  const ab = (init ? 'dex' : SKILLS[key] || key) as Ability;
  const m = mod(sh.abilities[ab]);
  const stored = init ? sh.initBonus : checkBonus(sh, key);
  const skill = !init && key in SKILLS;
  const prof = skill && ((sh.profs ? sh.profs.skills.includes(key) : stored - m >= p) || lore.includes(key));
  const exp = prof && (expert.includes(key) || !!sh.profs?.expertise?.includes(key));
  const want = m + (exp ? 2 * p : prof ? p : jack ? Math.floor(p / 2) : 0);
  return Math.max(0, want - stored);
}

/** Checks and saves: the bard's skill bonuses, a carried inspiration die, a readied Cutting Words. */
export function roll(x: RollInfo) {
  const { c } = x;
  if (x.kind !== 'save') {
    const n = bardCheckBonus(c, x.key, x.kind === 'init');
    if (n) x.bonus += `+${n}`;
  }
  if (x.kind === 'init') return;
  if (x.kind === 'save' && x.against?.some(k => k === 'charmed' || k === 'frightened') && countercharmed(x.ctx, c)) x.adv(1, 'countercharm');
  const die = dieOf(c);
  if (die) {
    x.bonus += `+1d${die}`;
    spendInspiration(c);
    x.ctx.log('act', msg('log.inspireUsed', { n: `d${die}` }), { who: name(c) });
  }
  const cut = c.resources?._cut;
  if (cut && x.kind === 'check') {
    x.bonus += `-1d${cut}`;
    delete c.resources!._cut;
    x.ctx.log('act', msg('log.cuttingWords', { target: name(c), n: `d${cut}` }));
  }
}

/** Is a friendly Countercharm performance (its bard able to act) within 30 ft of c? */
function countercharmed(ctx: Ctx, c: Character) {
  const me = tokenOfChar(ctx.state, c.id);
  return !!me && bodies(ctx.state).some(b => has(b.c, 'countercharm') && canAct(b.c) && !hostile(b.c, c) && gap(ctx.state, b.t, me) <= COUNTERCHARM_FT);
}
function endCountercharm(c: Character) {
  dropConds(c, x => x === 'countercharm');
  if (c.resources) delete c.resources._cc;
}

/** A readied Cutting Words lasts until the end of the creature's turn; Countercharm until the end of the bard's next one. */
export function turnEnd(_ctx: Ctx, c: Character) {
  if (c.resources?._cut) delete c.resources._cut;
  if (c.resources?._cc) {
    if (c.resources._cc >= 2) endCountercharm(c);
    else c.resources._cc = 2;
  }
}

/** Valor bards attack twice with the Attack action from level 6. */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-valor') ? 2 : 1;
}

/** Song of Rest on a short rest; Font of Inspiration (level 5): inspiration back on a short rest. */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  if (c.resources) delete c.resources._cut;
  endCountercharm(c);
  if (kind !== 'short') return;
  if (hasFeature(c, 'font-of-inspiration') && c.resources) delete c.resources['bardic-inspiration'];
  // shortcut: the engine spends no hit dice yet, so everyone resting below full HP counts as healing with them;
  // a conscious friendly PC bard counts as singing (the rest list isn't passed to the hook)
  const hp = c.sheet.hp;
  if (hp.cur >= hp.max) return;
  const singers = Object.values(ctx.state.characters).filter(b => b.kind === 'pc' && !hostile(b, c) && !isOut(b) && hasFeature(b, 'song-of-rest'));
  const die = Math.max(0, ...singers.map(b => songDie(statsOf(b).level)));
  if (die) heal(ctx, c, rollEv(ctx, name(c), 'Song of Rest', `1d${die}`).total, 'Song of Rest');
}
