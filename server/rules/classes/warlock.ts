// Warlock behaviour (data: shared/classes/warlock.ts). Hooks: server/rules/classes.ts.
// shortcut: Pact of the Chain only narrates the familiar (no token), the narrated invocations (Beast Speech,
// Eldritch Sight, Mask of Many Faces, Misty Visions, Gaze of Two Minds, Devil's Sight, Eyes of the Rune Keeper)
// are logged for the DM; give them mechanics when the table has vision, illusions and summons.
import type { Feature } from '../../../shared/classes/index.ts';
import type { Recovery } from '../../../shared/classes/types.ts';
import { FAMILIARS, PACT_WEAPONS, picks } from '../../../shared/classes/warlock.ts';
import { hasFeature, turnInfo } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { acOf, mod, statsOf, title } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { charOfToken, newId, refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse, type DamageInfo, type HitInfo, type RollInfo } from '../classes.ts';
import { addCond, bodies, freeAt, ftPer, hostile, inArea, isOut, name, rollEv, saveRoll, signed, stamp, walk } from '../core.ts';
import { activeOf, aimPoint, castSpell, endEffect } from '../spells.ts';

const isRefusal = (x: unknown): x is string => typeof x === 'string';
const FEY = 'fey presence'; // the SpellEffect that holds Fey Presence's condition on the failed creatures
const FINESSE = ['rapier', 'scimitar', 'shortsword', 'dagger'];

/** The pick for a feature: the `item` the caller passed (the AI may name it), else the level-up pick. */
const formOf = (c: Character, featureId: string, item: string | undefined, options: string[]) => {
  const want = String(item ?? '').trim().toLowerCase().replace(/\s+/g, '-');
  return options.includes(want) ? want : picks(c, featureId)[0];
};

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: { at?: [number, number]; dir?: string; item?: string }): Result {
  const s = ctx.state, who = name(c), st = statsOf(c);
  const narrate = () => {
    ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
    ctx.log('act', msg('log.wl.narrate', { _f: `hb.${f.id}`, _text: `hb.${f.id}.text` }), { who });
    return { data: { done: f.id, narrate: true } };
  };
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
        const sv = saveRoll(ctx, b.c, 'wis');
        const ok = sv >= st.spellDc;
        ctx.log('roll', msg('log.wl.feySave', { target: name(b.c), sv, dc: st.spellDc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who });
        if (ok) continue;
        addCond(b.c, cond);
        failed.push(b.c.id);
      }
      const old = activeOf(c, FEY);
      if (old) endEffect(ctx, c, old, true);
      // held until the end of the warlock's next turn (turnEnd); left 2 keeps the turn-start countdown off it
      if (failed.length) (c.effects ??= []).push({ id: newId('e'), spell: FEY, slot: 0, left: 2, targets: failed, conds: [cond] });
      (c.resources ??= {})['fey-presence-at'] = stamp(s);
      return { data: { condition: cond, failed: failed.map(id => name(s.characters[id])), saved: inside.filter(b => !failed.includes(b.c.id)).map(b => name(b.c)) } };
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
    case 'inv-beast-speech':
    case 'inv-eldritch-sight':
    case 'inv-mask-of-many-faces':
    case 'inv-misty-visions':
      return narrate();
    case 'inv-gaze-of-two-minds': {
      const t = targets[0];
      const tc = t && charOfToken(s, t.id);
      if (!t || !tc || tc.id === c.id || hostile(c, tc) || isOut(tc)) return refuse('err.wl.ally');
      ctx.log('act', msg('log.wl.gaze', { target: name(tc) }), { who });
      return { data: { through: name(tc) } };
    }
    case 'inv-thief-of-five-fates': {
      // Bane with a warlock slot (castSpell spends it: the pact slot, cast at its level)
      const r = castSpell(ctx, c, me, 'bane', targets, opts);
      if (isRefusal(r)) return r;
      spendUse(c, f);
      return r;
    }
    case 'pact-chain': {
      if (s.combat) return refuse('err.wl.ritualFight');
      const form = formOf(c, f.id, opts.item, FAMILIARS);
      if (!form) return refuse('err.wl.pickForm');
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.wl.familiar', { _form: `familiar.${form}` }), { who });
      return { data: { familiar: form } };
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

/** Agonizing Blast (+CHA per beam) and Repelling Blast (10 ft push per beam) on Eldritch Blast hits. */
export function hit(x: HitInfo) {
  if (!x.a.spell || x.a.name !== 'Eldritch Blast') return;
  const att = x.att;
  if (hasFeature(att, 'inv-agonizing-blast')) {
    const m = statsOf(att).castMod;
    if (m) x.extra(signed(m), 'agonizing');
  }
  // a hit waiting for the target's Shield answer doesn't push yet (shortcut: and won't after a "no" either)
  if (hasFeature(att, 'inv-repelling-blast') && x.ttok.size <= 2 && !x.tgt.ask?.hit) {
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

/** Beguiling Influence: proficiency in Deception and Persuasion (unless the sheet already has it). */
export function roll(x: RollInfo) {
  if (x.kind !== 'check' || (x.key !== 'deception' && x.key !== 'persuasion') || !hasFeature(x.c, 'inv-beguiling-influence')) return;
  const sh = x.c.sheet, prof = statsOf(x.c).prof;
  const total = sh.skills[x.key];
  const proficient = sh.profs?.skills.includes(x.key) || (total !== undefined && total - mod(sh.abilities.cha) >= prof);
  if (!proficient) x.bonus += `+${prof}`;
}

/** Dark One's Blessing: the warlock whose turn it is drops a hostile creature to 0 HP -> CHA + level temp HP.
 *  shortcut: judged before stat-block resistances and only on the warlock's own turn (not a reaction's kill);
 *  move it to a "reduced to 0 by" engine hook when one exists. */
export function damaged(x: DamageInfo) {
  const s = x.ctx.state, hp = x.c.sheet.hp;
  const id = s.combat ? turnInfo(s).charId : undefined;
  const w = id ? s.characters[id] : undefined;
  if (!w || w.id === x.c.id || hp.cur <= 0 || x.amount < hp.cur + hp.temp || !hostile(w, x.c) || !hasFeature(w, 'dark-ones-blessing')) return x.amount;
  const st = statsOf(w);
  const n = Math.max(1, st.castMod + st.level);
  w.sheet.hp.temp = Math.max(w.sheet.hp.temp, n);
  x.ctx.log('act', msg('log.wl.blessing', { name: name(w), n }), { who: name(w) });
  return x.amount;
}

/** Fey Presence lasts until the end of the warlock's next turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  const e = activeOf(c, FEY);
  if (e && c.resources?.['fey-presence-at'] !== stamp(ctx.state)) endEffect(ctx, c, e, true);
}

/** Pact Magic: the slots come back on a short rest too. */
export function rest(_ctx: Ctx, c: Character, kind: Recovery) {
  if (kind !== 'short' || statsOf(c).cls !== 'warlock' || !c.resources) return;
  for (const k of Object.keys(c.resources)) if (k.startsWith('slot')) delete c.resources[k];
}
