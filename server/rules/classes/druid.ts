// Druid behaviour (data: shared/classes/druid.ts). Hooks: server/rules/classes.ts.
// Wild Shape: the sheet takes the beast's body (STR/DEX/CON, AC, speed, HP, attacks, physical skills and
// saves) and Character.form keeps what it replaced; spells are put away (no casting in beast shape).
// The form ends by Revert Form, a long rest, or at 0 beast HP (the rest of the damage carries over).
import { BEASTS, beastOf, crText, formRefusal, naturalRecovery, wildShapeCr, type Beast } from '../../../shared/classes/druid.ts';
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { SKILLS, mod } from '../../../shared/classes/common.ts';
import type { Recovery } from '../../../shared/classes/types.ts';
import { hasFeature, slotFor, used } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Ability, Character, Sheet, Token } from '../../../shared/types.ts';
import { refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { spendUse, type AttackInfo, type DamageInfo, type HitInfo, type UseOpts } from '../classes.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, allyNextTo, has, heal, name, rollEv, saveRoll } from '../core.ts';

const PHYSICAL: Ability[] = ['str', 'dex', 'con'];
const isMoon = (c: Character) => hasFeature(c, 'circle-forms');

/** The beast `item` names (id or name, loosely), else the favourite pick, else the strongest allowed form. */
function pickBeast(c: Character, item?: string): Beast | string {
  const level = statsOf(c).level, moon = isMoon(c);
  if (item) {
    const said = String(item).toLowerCase().trim();
    const b = BEASTS.find(x => x.id === said.replace(/[\s_]+/g, '-') || x.name.toLowerCase() === said);
    if (!b) return refuse('err.druid.noBeast', { beast: String(item) });
    const why = formRefusal(b, level, moon);
    return why ? refuse(`err.druid.${why}`, { cr: crText(wildShapeCr(level, moon)) }) : b;
  }
  const fav = beastOf(c.sheet.choices?.['wild-shape'] as string | undefined);
  if (fav && !formRefusal(fav, level, moon)) return fav;
  const ok = BEASTS.filter(b => !formRefusal(b, level, moon));
  return ok.reduce((a, b) => (b.cr > a.cr || (b.cr === a.cr && b.hp > a.hp) ? b : a));
}

/** Puts the creature into a beast's body (Wild Shape). */
export function shapeInto(c: Character, me: Token | undefined, b: Beast) {
  const sh = c.sheet, old = sh.abilities;
  const saved: Partial<Sheet> = {
    abilities: { ...old }, ac: sh.ac, speed: sh.speed, initBonus: sh.initBonus, hp: { ...sh.hp },
    saves: { ...sh.saves }, skills: { ...sh.skills }, attacks: sh.attacks, spells: sh.spells, sprite: sh.sprite,
  };
  sh.abilities = { ...old, str: b.str, dex: b.dex, con: b.con };
  sh.ac = b.ac;
  sh.speed = b.speed; // shortcut: climb/burrow speeds aren't tracked (no climbing on the map yet)
  sh.initBonus = sh.initBonus - mod(old.dex) + mod(b.dex);
  // physical saves follow the new scores (the druid's own proficiencies still count)
  sh.saves = Object.fromEntries(Object.entries(sh.saves).filter(([ab]) => !PHYSICAL.includes(ab as Ability)));
  // skills: keep the proficiency part on the new scores; the beast's own bonus when it's better
  const skills: Record<string, number> = {};
  for (const k of new Set([...Object.keys(sh.skills), ...Object.keys(b.skills || {})])) {
    const ab = SKILLS[k];
    const own = k in sh.skills ? sh.skills[k] - (ab ? mod(old[ab]) : 0) : 0;
    const mine = ab ? mod(sh.abilities[ab]) + own : sh.skills[k] ?? 0;
    skills[k] = Math.max(mine, b.skills?.[k] ?? -99);
  }
  sh.skills = skills;
  sh.attacks = b.attacks.map(a => ({ ...a }));
  sh.spells = []; // no spellcasting in beast shape (concentration goes on)
  if (b.sprite) sh.sprite = b.sprite;
  sh.hp = { cur: b.hp, max: b.hp, temp: sh.hp.temp };
  c.form = { id: b.id, name: b.name, saved, size: me?.size };
  // shortcut: a Large form grows the token in place without checking the room around it
  if (me) me.size = b.size;
}

/** Ends a temporary form: the saved sheet fields come back (HP changed in place: damage() holds the object). */
export function revert(ctx: Ctx, c: Character) {
  const f = c.form;
  if (!f) return;
  const sh = c.sheet, s = f.saved;
  for (const ab of PHYSICAL) sh.abilities[ab] = s.abilities![ab];
  for (const k of ['ac', 'speed', 'initBonus', 'saves', 'skills', 'attacks', 'spells', 'sprite'] as const) {
    if (s[k] === undefined) delete sh[k];
    else (sh as unknown as Record<string, unknown>)[k] = s[k];
  }
  Object.assign(sh.hp, { cur: s.hp!.cur, max: s.hp!.max });
  const me = tokenOfChar(ctx.state, c.id);
  if (me && f.size) me.size = f.size;
  delete c.form;
}

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const who = name(c);
  switch (f.id) {
    case 'wild-shape':
    case 'combat-wild-shape': {
      if (c.form) return refuse('err.druid.already', { name: who });
      const b = pickBeast(c, opts.item);
      if (typeof b === 'string') return b;
      shapeInto(c, me, b);
      spendUse(c, FEATURES.find(x => x.id === 'wild-shape')!); // Combat Wild Shape spends the same uses
      ctx.log('act', msg('log.druid.shape', { _beast: `beast.${b.id}` }), { who });
      return { data: { form: b.id } };
    }
    case 'revert-form':
      if (!c.form) return refuse('err.druid.notBeast', { name: who });
      revert(ctx, c);
      ctx.log('act', msg('log.druid.revert'), { who });
      return { data: { done: f.id } };
    case 'beast-multiattack': {
      if (!c.form) return refuse('err.druid.notBeast', { name: who });
      if (!beastOf(c.form.id)?.multi) return refuse('err.druid.noMulti');
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      const hits: unknown[] = [];
      for (const a of c.sheet.attacks) {
        if (has(r.c, 'dead') || !c.form) break; // the target died, or the druid dropped out of the shape
        const h = weaponAttack(ctx, c, me, a, r.t);
        if (isRefusal(h)) {
          if (!hits.length) return h;
          break;
        }
        hits.push(h?.data);
      }
      return { data: { attacks: hits } };
    }
    case 'moon-mending': {
      if (!c.form) return refuse('err.druid.notBeast', { name: who });
      const lvl = slotFor(c, Math.max(1, Number(opts.item) || 1)); // the lowest free slot (item: the lowest level wanted)
      if (!lvl) return refuse('err.druid.noSlot');
      (c.resources ??= {})[`slot${lvl}`] = used(c, `slot${lvl}`) + 1;
      const r = rollEv(ctx, who, f.name, `${lvl}d8`);
      heal(ctx, c, r.total, f.name);
      return { data: { healed: r.total, slot: lvl } };
    }
    case 'natural-recovery': {
      if (ctx.state.combat) return refuse('err.druid.inFight');
      let budget = naturalRecovery(statsOf(c).level);
      const got: number[] = [];
      for (let l = Math.min(5, statsOf(c).slotsMax.length); l >= 1; l--) {
        while (l <= budget && used(c, `slot${l}`) > 0) {
          c.resources![`slot${l}`]--;
          budget -= l;
          got.push(l);
        }
      }
      if (!got.length) return refuse('err.druid.noneSpent');
      spendUse(c, f);
      ctx.log('act', msg('log.druid.recovery', { slots: got.join(', ') }), { who });
      return { data: { slots: got } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Beast shape at 0 HP: back to the druid's body, the rest of the damage goes on (PHB p. 67). */
export function damaged(x: DamageInfo) {
  const c = x.c, hp = c.sheet.hp;
  if (!c.form || x.amount < hp.cur + hp.temp) return x.amount;
  const over = x.amount - hp.cur - hp.temp;
  hp.temp = 0;
  revert(x.ctx, c);
  x.ctx.log('act', msg('log.druid.dropped', { n: over }), { who: name(c) });
  return over;
}

/** Pack Tactics (wolf, dire wolf): advantage when an ally stands next to the target. */
export function attack(x: AttackInfo) {
  if (x.att.form && beastOf(x.att.form.id)?.pack && allyNextTo(x.ctx.state, x.att, x.tgt, x.ttok)) x.adv(1, 'pack tactics');
}

/** Bite riders: knocked prone (wolf, dire wolf), poison (giant spider). */
export function hit(x: HitInfo) {
  const b = x.att.form && !x.a.spell && x.a.name === 'Bite' ? beastOf(x.att.form.id) : undefined;
  if (!b) return;
  if (b.prone && !has(x.tgt, 'prone') && saveRoll(x.ctx, x.tgt, 'str') < b.prone) addCond(x.tgt, 'prone');
  if (b.poison) {
    const ok = saveRoll(x.ctx, x.tgt, 'con') >= b.poison;
    const n = rollEv(x.ctx, name(x.att), 'Poison', '2d8').total;
    const dmg = ok ? Math.floor(n / 2) : n;
    if (dmg) x.extra(`+${dmg}`, 'poison'); // shortcut: added to the bite as its type, not as poison damage
  }
}

/** A long rest ends the shape (the engine already filled the beast's HP: fill the druid's instead). */
export function rest(ctx: Ctx, c: Character, kind: Recovery) {
  if (kind !== 'long' || !c.form) return;
  revert(ctx, c);
  c.sheet.hp.cur = c.sheet.hp.max;
}
