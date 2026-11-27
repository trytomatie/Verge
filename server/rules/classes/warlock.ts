// Warlock behaviour (data: shared/classes/warlock.ts). Hooks: server/rules/classes.ts.
// shortcut: the familiar's Pact of the Chain extras (forgoing an attack to let it attack) are the DM's; the narrated invocations (Beast Speech,
// Eldritch Sight, Mask of Many Faces, Misty Visions, Gaze of Two Minds, Voice of the Chain Master, Devil's Sight,
// Eyes of the Rune Keeper) are logged for the DM; give them mechanics when the table has vision, illusions and summons.
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import type { Recovery } from '../../../shared/classes/types.ts';
import { isMulti, levelIn, slotsFor } from '../../../shared/classes/common.ts';
import { DAMAGE_TYPES, FAMILIARS, PACT_WEAPONS, SLOT_INVOCATIONS, familiarSummon, picks } from '../../../shared/classes/warlock.ts';
import { hasFeature, turnInfo, usesLeft, humanPlays, clsLevel, levelOf } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { SPELLS, acOf, mod, statsOf, title } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { charOfToken, newId, refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { offerReaction, spendUse, type AttackInfo, type AttackedInfo, type CastingInfo, type DamageInfo, type HitInfo, type RollInfo, type SpareInfo } from '../classes.ts';
import { addCond, bodies, damage, dropConds, freeAt, ftPer, sizeSq, pointFt, has, hostile, inArea, isOut, name, rollEv, saveRoll, signed, stamp, walk } from '../core.ts';
import { activeOf, aimPoint, castSpell, endEffect } from '../spells.ts';

const isRefusal = (x: unknown): x is string => typeof x === 'string';
const FEY = 'fey presence'; // the SpellEffect that holds Fey Presence's condition on the failed creatures
const BEGUILED = 'beguiling defenses'; // the SpellEffect that holds the charm Beguiling Defenses turned back
const FINESSE = ['rapier', 'scimitar', 'shortsword', 'dagger'];
const FEAT = new Map(FEATURES.filter(f => f.cls === 'warlock').map(f => [f.id, f]));
const WARD = 'mark:entropic-ward:'; // + the token id of the creature whose attack missed (a fight condition)

/** Can this creature still react (in a fight: the reaction is unspent)? */
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
/** An online player is asked; NPCs and AI-played PCs decide in the hook. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
const spendReaction = (ctx: Ctx, c: Character) => {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
};
const res = (c: Character) => (c.resources ??= {});
/** The creature whose turn it is (in a fight). */
const turnChar = (ctx: Ctx) => {
  const id = ctx.state.combat ? turnInfo(ctx.state).charId : undefined;
  return id ? ctx.state.characters[id] : undefined;
};

/** The pick for a feature: the `item` the caller passed (the AI may name it), else the level-up pick. */
const formOf = (c: Character, featureId: string, item: string | undefined, options: string[]) => {
  const want = String(item ?? '').trim().toLowerCase().replace(/\s+/g, '-');
  return options.includes(want) ? want : picks(c, featureId)[0];
};

/** Misty Escape: the chosen square (within 60 ft, free), else the farthest free square up to 60 ft straight
 *  away from `from` (or in any direction). */
function escapeTo(ctx: Ctx, me: Token, from: Token | undefined, at: [number, number] | undefined): [number, number] | undefined {
  const s = ctx.state, n = Math.floor(60 / ftPer(s));
  if (at && Math.max(Math.abs(at[0] - me.x), Math.abs(at[1] - me.y)) <= n && freeAt(s, at[0], at[1], me.size, me.id)) return at;
  const dirs: [number, number][] = from ? [[Math.sign(me.x - from.x), Math.sign(me.y - from.y)]] : [];
  dirs.push([1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]);
  for (const [dx, dy] of dirs) {
    if (!dx && !dy) continue;
    for (let i = n; i > 0; i--) if (freeAt(s, me.x + dx * i, me.y + dy * i, me.size, me.id)) return [me.x + dx * i, me.y + dy * i];
  }
}

function mistyEscape(ctx: Ctx, c: Character, me: Token, from: Token | undefined, at?: [number, number]) {
  spendUse(c, FEAT.get('misty-escape')!);
  addCond(c, 'invisible');
  res(c)['misty-escape-on'] = 1; // ends at the start of the warlock's next turn (turnStart)
  const to = escapeTo(ctx, me, from, at);
  const ft = to ? pointFt(ctx.state, me, to) : 0;
  ctx.emit({ type: 'fx', fx: 'misty step', from: me.id, at: to || [me.x, me.y] });
  if (to) Object.assign(me, { x: to[0], y: to[1] }); // a teleport: no walk, no movement used
  ctx.log('act', msg('log.wl.misty', { ft }), { who: name(c) });
  return { data: { at: to, ft } };
}

/** Invisibility from One with Shadows or Misty Escape ends (they attack, cast, move or the time is up). */
function unveil(c: Character) {
  const r = c.resources;
  if (!r || (!r['one-with-shadows-at'] && !r['misty-escape-on'])) return;
  delete r['one-with-shadows-at'];
  delete r['misty-escape-on'];
  dropConds(c, x => x === 'invisible');
}

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: { at?: [number, number]; dir?: string; item?: string }): Result {
  const s = ctx.state, who = name(c), st = statsOf(c);
  const narrate = () => {
    ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
    ctx.log('act', msg('log.wl.narrate', { _f: `hb.${f.id}`, _text: `hb.${f.id}.text` }), { who });
    return { data: { done: f.id, narrate: true } };
  };
  // Thief of Five Fates, Mire the Mind, Sign of Ill Omen...: the spell with a warlock slot (castSpell spends
  // the pact slot, cast at its level), once per long rest
  const slotSpell = f.id.startsWith('inv-') ? SLOT_INVOCATIONS[f.id.slice(4)] : undefined;
  if (slotSpell) {
    const r = castSpell(ctx, c, me, slotSpell, targets, opts);
    if (isRefusal(r)) return r;
    spendUse(c, f);
    return r;
  }
  switch (f.id) {
    case 'fey-presence': {
      const at = aimPoint(me, opts);
      if (!at) return refuse('err.aim');
      const cond = /charm/i.test(String(opts.item ?? '')) ? 'charmed' : 'frightened';
      const inside = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && inArea(s, 'cube', 10, 'self', me, at, b.t));
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast', at });
      ctx.log('act', msg('log.wl.fey', { _cond: `cond.${cond}` }), { who });
      const failed: string[] = [];
      for (const b of inside) {
        const sv = saveRoll(ctx, b.c, 'wis', [cond], st.spellDc);
        const ok = sv >= st.spellDc;
        ctx.log('roll', msg('log.wl.feySave', { target: name(b.c), sv, dc: st.spellDc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who });
        if (ok || !addCond(b.c, cond, ctx)) continue;
        failed.push(b.c.id);
      }
      const old = activeOf(c, FEY);
      if (old) endEffect(ctx, c, old, true);
      // held until the end of the warlock's next turn (turnEnd); left 2 keeps the turn-start countdown off it
      if (failed.length) (c.effects ??= []).push({ id: newId('e'), spell: FEY, slot: 0, left: 2, targets: failed, conds: [cond] });
      res(c)['fey-presence-at'] = stamp(s);
      return { data: { condition: cond, failed: failed.map(id => name(s.characters[id])), saved: inside.filter(b => !failed.includes(b.c.id)).map(b => name(b.c)) } };
    }
    case 'misty-escape': {
      // the reaction prompt (damaged) or the bar right after taking damage this turn
      if (!s.combat || c.resources?._mistyHurt !== stamp(s)) return refuse('err.wl.notHurt');
      const from = targets[0] || (turnChar(ctx) && tokenOfChar(s, turnChar(ctx)!.id));
      return mistyEscape(ctx, c, me, from && from.id !== me.id ? from : undefined, aimPoint(me, opts));
    }
    case 'dark-ones-own-luck': {
      spendUse(c, f);
      res(c)._ownLuck = 1; // the next check or save (roll)
      ctx.log('act', msg('log.wl.luck'), { who });
      return { data: { primed: true } };
    }
    case 'fiendish-resilience': {
      if (s.combat) return refuse('err.wl.restFight');
      const type = String(opts.item ?? '').trim().toLowerCase();
      if (!DAMAGE_TYPES.includes(type)) return refuse('err.wl.pickType');
      c.sheet.choices = { ...(c.sheet.choices || {}), 'fiendish-resilience': type }; // kept until another pick
      ctx.log('act', msg('log.wl.resilience', { _dmg: `dmg.${type}` }), { who });
      return { data: { resist: type } };
    }
    case 'awakened-mind': {
      const t = targets[0];
      const tc = t && charOfToken(s, t.id);
      if (!t || !tc || t.id === me.id) return refuse('err.pickTarget');
      ctx.log('act', msg('log.wl.telepathy', { target: name(tc) }), { who });
      return { data: { talkTo: t.id, name: name(tc) } }; // the client opens the say box, like Talk
    }
    case 'inv-armor-of-shadows': {
      // Mage Armor without a slot: an 8-hour effect on yourself (a long rest or Dispel Magic ends it)
      const old = activeOf(c, 'mage armor');
      if (old) endEffect(ctx, c, old, true);
      (c.effects ??= []).push({ id: newId('e'), spell: 'mage armor', slot: 0, left: 4800, targets: [c.id], conds: ['mage armor'] });
      addCond(c, 'mage armor');
      ctx.emit({ type: 'fx', fx: 'mage armor', from: me.id, to: me.id });
      ctx.log('act', msg('log.wl.armor', { ac: acOf(c) }), { who });
      return { data: { ac: acOf(c) } };
    }
    case 'inv-fiendish-vigor': {
      // False Life as a 1st-level spell; temporary HP don't stack, the higher number stays
      const n = rollEv(ctx, who, 'Fiendish Vigor (temp HP)', '1d4+4').total;
      c.sheet.hp.temp = Math.max(c.sheet.hp.temp, n);
      ctx.emit({ type: 'fx', fx: 'false life', from: me.id, to: me.id });
      ctx.log('act', msg('log.wl.vigor', { n }), { who });
      return { data: { temp: c.sheet.hp.temp } };
    }
    case 'inv-one-with-shadows': {
      // shortcut: the light isn't checked (the DM judges it); ends on an attack (core), a spell (casting) or
      // when the warlock moves or acts on a later turn (turnEnd)
      addCond(c, 'invisible');
      res(c)['one-with-shadows-at'] = stamp(s) || 1;
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.wl.shadows'), { who });
      return { data: { invisible: true } };
    }
    case 'inv-beast-speech':
    case 'inv-eldritch-sight':
    case 'inv-mask-of-many-faces':
    case 'inv-misty-visions':
    case 'inv-voice-of-the-chain-master':
      return narrate();
    case 'inv-gaze-of-two-minds': {
      const t = targets[0];
      const tc = t && charOfToken(s, t.id);
      if (!t || !tc || tc.id === c.id || hostile(c, tc) || isOut(tc)) return refuse('err.wl.ally');
      ctx.log('act', msg('log.wl.gaze', { target: name(tc) }), { who });
      return { data: { through: name(tc) } };
    }
    case 'pact-chain': {
      if (s.combat) return refuse('err.wl.ritualFight');
      const form = formOf(c, f.id, opts.item, FAMILIARS);
      if (!form) return refuse('err.wl.pickForm');
      // Find Familiar as a ritual (no slot, the spell need not be known): the familiar is a real creature on the
      // map (familiarSummon lets it be an imp, pseudodragon, quasit or sprite), a new one replaces the old
      ctx.log('act', msg('log.wl.familiar', { _form: `familiar.${form}` }), { who });
      return castSpell(ctx, c, me, 'find familiar', [], { ritual: true, pick: form, at: opts.at });
    }
    case 'pact-blade': {
      const w = formOf(c, f.id, opts.item, Object.keys(PACT_WEAPONS));
      if (!w) return refuse('err.wl.pickForm');
      const [dice, type] = PACT_WEAPONS[w];
      const ab = c.sheet.abilities;
      const m = mod(FINESSE.includes(w) ? Math.max(ab.str, ab.dex) : ab.str);
      const weapon = `Pact ${title(w)}`;
      // one pact weapon at a time: a new call replaces the old one (proficient, magical)
      c.sheet.attacks = c.sheet.attacks.filter(a => !a.name.startsWith('Pact '));
      c.sheet.attacks.push({ name: weapon, bonus: st.prof + m, damage: `${dice}${m ? signed(m) : ''} ${type}` });
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.wl.pactWeapon', { weapon }), { who });
      return { data: { weapon } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Entropic Ward (disadvantage on an attack against the Great Old One's warlock, used by itself) and the
 *  advantage it leaves after a miss. */
export function attack(x: AttackInfo) {
  const s = x.ctx.state, att = x.att, t = x.tgt;
  const mark = `${WARD}${x.ttok.id}`;
  if (has(att, mark) && !isOut(t)) {
    x.adv(1, 'entropic-ward');
    dropConds(att, k => k === mark);
  }
  // shortcut: goes off by itself (the roll can't wait for an answer), like Warding Flare
  const f = FEAT.get('entropic-ward')!;
  if (t.id === att.id || !s.combat || !hasFeature(t, f.id) || !canReact(x.ctx, t) || !usesLeft(t, f)) return;
  spendUse(t, f);
  spendReaction(x.ctx, t);
  res(t)._ward = 1; // attacked: a miss leaves the mark
  x.adv(-1, 'entropic-ward');
  x.ctx.log('act', msg('log.wl.ward', { target: name(att) }), { who: name(t) });
}

/** Entropic Ward: a warded attack that missed gives the warlock advantage on its next attack against the
 *  attacker, until the end of the warlock's next turn (turnEnd). */
export function attacked(x: AttackedInfo) {
  const t = x.tgt;
  if (!t.resources?._ward) return;
  delete t.resources._ward;
  if (!x.hit) addCond(t, `${WARD}${x.atok.id}`);
}

/** Agonizing Blast (+CHA per beam) and Repelling Blast (10 ft push per beam) on Eldritch Blast hits;
 *  Lifedrinker (+CHA on pact weapon hits). */
export function hit(x: HitInfo) {
  const att = x.att;
  // shortcut: Lifedrinker's damage goes into the weapon's type, not necrotic (hit extras have no type)
  if (!x.a.spell && x.a.name.startsWith('Pact ') && hasFeature(att, 'inv-lifedrinker')) x.extra(`+${Math.max(1, statsOf(att).castMod)}`, 'lifedrinker');
  if (!x.a.spell || x.a.name !== 'Eldritch Blast') return;
  if (hasFeature(att, 'inv-agonizing-blast')) {
    const m = statsOf(att).castMod;
    if (m) x.extra(signed(m), 'agonizing');
  }
  // a hit waiting for the target's Shield answer doesn't push yet (shortcut: and won't after a "no" either)
  if (hasFeature(att, 'inv-repelling-blast') && sizeSq(x.ctx.state, x.ttok) <= 2 && !x.tgt.ask?.hit) {
    const s = x.ctx.state, t = x.ttok;
    const dx = Math.sign(t.x - x.atok.x), dy = Math.sign(t.y - x.atok.y);
    let moved = 0;
    for (let i = 0; i < Math.round(10 / ftPer(s)) && (dx || dy); i++) {
      if (!freeAt(s, t.x + dx, t.y + dy, t.size, t.id)) break;
      walk(x.ctx, t, t.x + dx, t.y + dy, false);
      moved += ftPer(s);
    }
    if (moved) x.ctx.log('act', msg('log.wl.repel', { target: name(x.tgt), ft: moved }), { who: name(att) });
  }
}

/** Beguiling Influence: proficiency in Deception and Persuasion (unless the sheet already has it).
 *  Dark One's Own Luck: +1d10 on the next check or save once primed. */
export function roll(x: RollInfo) {
  if (x.c.resources?._ownLuck && (x.kind === 'save' || x.kind === 'check')) {
    delete x.c.resources._ownLuck;
    x.bonus += '+1d10';
  }
  if (x.kind !== 'check' || (x.key !== 'deception' && x.key !== 'persuasion') || !hasFeature(x.c, 'inv-beguiling-influence')) return;
  const sh = x.c.sheet, prof = statsOf(x.c).prof;
  const total = sh.skills[x.key];
  const proficient = sh.profs?.skills.includes(x.key) || (total !== undefined && total - mod(sh.abilities.cha) >= prof);
  if (!proficient) x.bonus += `+${prof}`;
}

/** Thirsting Blade: two weapon attacks per Attack action.
 *  shortcut: with any weapon, not only the pact weapon (the hook doesn't see which weapon). */
export function attacks(c: Character) {
  return hasFeature(c, 'inv-thirsting-blade') ? 2 : 1;
}

/** Damage to a warlock: Fiendish Resilience and Thought Shield (resistance, psychic damage dealt back), Misty
 *  Escape (offered after the damage). Dark One's Blessing: the warlock whose turn it is drops a hostile creature
 *  to 0 HP -> CHA + level temp HP.
 *  shortcut: the Blessing is judged before stat-block resistances and only on the warlock's own turn (not a
 *  reaction's kill); psychic damage goes back to the creature whose turn it is. */
export function damaged(x: DamageInfo) {
  const ctx = x.ctx, s = ctx.state, c = x.c, hp = c.sheet.hp;
  let n = x.amount;
  const resists = (type: string) => x.type === type && !c.sheet.resist?.includes(type) && !c.sheet.immune?.includes(type);
  const pick = c.sheet.choices?.['fiendish-resilience'];
  if (n > 0 && typeof pick === 'string' && resists(pick) && hasFeature(c, 'fiendish-resilience')) n = Math.floor(n / 2);
  const w = turnChar(ctx);
  if (n > 0 && x.type === 'psychic' && hasFeature(c, 'thought-shield')) {
    if (resists('psychic')) n = Math.floor(n / 2);
    if (n > 0 && w && w.id !== c.id && !isOut(w)) {
      ctx.log('act', msg('log.wl.thought', { target: name(w), n }), { who: name(c) });
      damage(ctx, w, n, { type: 'psychic' });
    }
  }
  // Misty Escape: an online player is asked; NPCs and the AI vanish when it leaves them at half HP or less
  const me = s.combat && n > 0 && hasFeature(c, 'misty-escape') ? tokenOfChar(s, c.id) : undefined;
  if (me && n < hp.cur + hp.temp && canReact(ctx, c) && usesLeft(c, FEAT.get('misty-escape')!)) {
    res(c)._mistyHurt = stamp(s);
    const by = w && w.id !== c.id ? w : undefined;
    if (asks(ctx, c)) offerReaction(ctx, c, 'misty-escape', by || c);
    else if (hp.cur + hp.temp - n <= hp.max / 2) {
      spendReaction(ctx, c);
      mistyEscape(ctx, c, me, by && tokenOfChar(s, by.id));
    }
  }
  if (w && w.id !== c.id && hp.cur > 0 && n >= hp.cur + hp.temp && hostile(w, c) && hasFeature(w, 'dark-ones-blessing')) {
    const st = statsOf(w);
    const t = Math.max(1, st.castMod + clsLevel(w, 'warlock'));
    w.sheet.hp.temp = Math.max(w.sheet.hp.temp, t);
    ctx.log('act', msg('log.wl.blessing', { name: name(w), n: t }), { who: name(w) });
  }
  return n;
}

/** Beguiling Defenses: spells can't charm the Archfey's warlock (its save succeeds); with its reaction the
 *  caster saves (WIS) or is charmed by the warlock for a minute. shortcut: the reaction is taken by itself. */
export function spare(x: SpareInfo) {
  if (!SPELLS[x.key]?.cond?.split(',').includes('charmed')) return;
  for (const w of x.chars) {
    if (w.id === x.c.id || !hasFeature(w, 'beguiling-defenses')) continue;
    x.spare(w.id, false);
    if (!canReact(x.ctx, w) || isOut(x.c) || !hostile(w, x.c)) continue;
    spendReaction(x.ctx, w);
    const dc = statsOf(w).spellDc, sv = saveRoll(x.ctx, x.c, 'wis', ['charmed'], dc);
    const ok = sv >= dc;
    x.ctx.log('roll', msg('log.wl.beguile', { target: name(x.c), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(w) });
    if (ok || !addCond(x.c, 'charmed', x.ctx)) continue;
    const old = activeOf(w, BEGUILED);
    if (old) endEffect(x.ctx, w, old, true);
    (w.effects ??= []).push({ id: newId('e'), spell: BEGUILED, slot: 0, left: 10, targets: [x.c.id], conds: ['charmed'] });
  }
}

/** Casting a spell ends One with Shadows and Misty Escape's invisibility. With the Pact of the Chain, Find Familiar
 *  may call the special forms (an imp, pseudodragon, quasit or sprite). */
export function casting(x: CastingInfo) {
  unveil(x.c);
  if (x.sp.summon) x.sp = { ...x.sp, summon: familiarSummon(x.c, x.sp.summon) };
}

/** Misty Escape's invisibility lasts until the start of the warlock's next turn. */
export function turnStart(_ctx: Ctx, c: Character) {
  if (!c.resources?.['misty-escape-on']) return;
  delete c.resources['misty-escape-on'];
  if (!c.resources['one-with-shadows-at']) dropConds(c, x => x === 'invisible');
}

/** Fey Presence lasts until the end of the warlock's next turn, Entropic Ward's advantage too; One with
 *  Shadows ends once the warlock moved or acted on a later turn (or an attack already ended it). */
export function turnEnd(ctx: Ctx, c: Character) {
  const now = stamp(ctx.state);
  const e = activeOf(c, FEY);
  if (e && c.resources?.['fey-presence-at'] !== now) endEffect(ctx, c, e, true);
  dropConds(c, k => k.startsWith(WARD));
  const at = c.resources?.['one-with-shadows-at'];
  if (!at) return;
  const eco = ctx.state.combat?.economy[c.id];
  if (!has(c, 'invisible')) delete c.resources!['one-with-shadows-at'];
  else if (at !== now && eco && (eco.moved > 0 || !eco.action)) unveil(c);
}

/** Pact Magic: the slots come back on a short rest too. One with Shadows / Misty Escape don't outlast a rest. */
export function rest(_ctx: Ctx, c: Character, kind: Recovery) {
  unveil(c);
  const wl = levelOf(c, 'warlock');
  if (kind !== 'short' || !wl || !c.resources) return;
  if (!isMulti(c.sheet)) {
    for (const k of Object.keys(c.resources)) if (k.startsWith('slot')) delete c.resources[k];
    return;
  }
  // multiclassed: only the Pact Magic slots come back (common.ts multiSlots: they share the pool at their level)
  const ps = slotsFor('pact', wl), k = `slot${ps.length}`, left = (c.resources[k] || 0) - ps[ps.length - 1];
  if (left > 0) c.resources[k] = left;
  else delete c.resources[k];
}
