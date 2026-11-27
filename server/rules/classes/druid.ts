// Druid behaviour (data: shared/classes/druid.ts). Hooks: server/rules/classes.ts.
// Wild Shape: the sheet takes the beast's body (STR/DEX/CON, AC, speed, HP, attacks, physical skills and
// saves) and Character.form keeps what it replaced; spells are put away (no casting in beast shape).
// The form ends by Revert Form, a long rest, or at 0 beast HP (the rest of the damage carries over).
// Levels 4-12: bigger forms (shared data), Elemental Wild Shape (Moon 10: two uses, the elemental's
// resistances on the sheet), Land's Stride (Land 6: advantage on saves against plant spells), Nature's Ward
// (Land 10: poison damage, poisoned and diseased; a fey's / elemental's charm or fear on the DM's word).
// Levels 13-20: Nature's Sanctuary (Land 14, `rolled`), Thousand Forms (Moon 14: ClassDef.innate), Beast Spells (18:
// spells kept in the form, no material components; `casting`), Archdruid (20: no Wild Shape uses spent, V/S dropped).
import { BEASTS, ELEMENTALS, PLANT_SPELLS, beastOf, crText, formRefusal, naturalRecovery, wildShapeCr, type Beast } from '../../../shared/classes/druid.ts';
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { SKILLS, mod } from '../../../shared/classes/common.ts';
import type { Recovery } from '../../../shared/classes/types.ts';
import { hasFeature, slotFor, used, clsLevel } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { resisted } from '../../../shared/statblock.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Ability, Character, Sheet, Token } from '../../../shared/types.ts';
import { refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { perSquare } from '../../../shared/grid.ts';
import { spendUse, type AttackInfo, type CastInfo, type CastingInfo, type DamageInfo, type HitInfo, type RolledInfo, type RollInfo, type UseOpts } from '../classes.ts';
import { isBeastOrPlant } from './cleric.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, allyNextTo, dropConds, has, heal, name, rollEv, saveRoll } from '../core.ts';

const PHYSICAL: Ability[] = ['str', 'dex', 'con'];
const isMoon = (c: Character) => hasFeature(c, 'circle-forms');
const WARD_CONDS = ['poisoned', 'diseased']; // Nature's Ward: immune
const WARD_LIFTS = ['charmed', 'frightened']; // Nature's Ward: not by fey or elementals (the DM checks)
const shapeUses = () => FEATURES.find(x => x.id === 'wild-shape')!;

/** The beast `item` names (id or name, loosely), else the favourite pick, else the strongest allowed form. */
function pickBeast(c: Character, item?: string): Beast | string {
  const level = clsLevel(c, 'druid'), moon = isMoon(c);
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
export function shapeInto(c: Character, me: Token | undefined, b: Beast, perSq = 1, full = false, keepSpells = false) { // perSq: cells per 5 ft square (shared/grid.ts); full: Polymorph (every score, its traits); keepSpells: Beast Spells (druid 18)
  const sh = c.sheet, old = sh.abilities;
  const saved: Partial<Sheet> = {
    abilities: { ...old }, ac: sh.ac, speed: sh.speed, initBonus: sh.initBonus, hp: { ...sh.hp },
    saves: { ...sh.saves }, skills: { ...sh.skills }, attacks: sh.attacks, spells: sh.spells, sprite: sh.sprite,
    resist: sh.resist, immune: sh.immune, vulnerable: sh.vulnerable, ...(full ? { features: sh.features, spellcasting: sh.spellcasting } : {}),
  };
  if (full) {
    // Polymorph: the beast's statistics replace all of its own, traits and spellcasting included
    sh.saves = {};
    sh.skills = {};
    sh.features = b.multi ? [`Multiattack. The ${b.name.toLowerCase()} makes ${b.attacks.length} attacks.`] : [];
    delete sh.spellcasting;
    for (const k of ['resist', 'immune', 'vulnerable'] as const) delete sh[k];
  }
  // an elemental's damage resistances, immunities and vulnerabilities (core.ts damage reads the sheet)
  for (const k of ['resist', 'immune', 'vulnerable'] as const) {
    const own = [...new Set([...(sh[k] || []), ...(b[k] || [])])];
    if (own.length) sh[k] = own;
  }
  sh.abilities = full ? { str: b.str, dex: b.dex, con: b.con, int: 3, wis: 12, cha: 6 } : { ...old, str: b.str, dex: b.dex, con: b.con }; // shortcut: beasts' mental scores aren't in the data; typical ones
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
  if (!keepSpells) sh.spells = []; // no spellcasting in beast shape (concentration goes on); Beast Spells keeps them
  if (b.sprite) sh.sprite = b.sprite;
  sh.hp = { cur: b.hp, max: b.hp, temp: sh.hp.temp };
  c.form = { id: b.id, name: b.name, saved, size: me?.size, ...(full ? { full: true } : {}) };
  // shortcut: a Large form grows the token in place without checking the room around it
  if (me) me.size = Math.max(1, Math.round(b.size * perSq));
}

/** Ends a temporary form: the saved sheet fields come back (HP changed in place: damage() holds the object). */
export function revert(ctx: Ctx, c: Character) {
  const f = c.form;
  if (!f) return;
  const sh = c.sheet, s = f.saved;
  if (f.full) sh.abilities = { ...s.abilities! };
  else for (const ab of PHYSICAL) sh.abilities[ab] = s.abilities![ab];
  const keys = ['ac', 'speed', 'initBonus', 'saves', 'skills', 'attacks', 'spells', 'sprite', 'resist', 'immune', 'vulnerable', ...(f.full ? ['features', 'spellcasting'] : [])] as const;
  for (const k of keys as readonly (keyof Sheet)[]) {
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
      shapeInto(c, me, b, perSquare(scene(ctx.state)?.grid), false, hasFeature(c, 'beast-spells'));
      if (!hasFeature(c, 'archdruid')) spendUse(c, shapeUses()); // Combat Wild Shape spends the same uses; Archdruid: unlimited
      ctx.log('act', msg('log.druid.shape', { _beast: `beast.${b.id}` }), { who });
      return { data: { form: b.id } };
    }
    case 'elemental-wild-shape': {
      if (c.form) return refuse('err.druid.already', { name: who });
      const ws = shapeUses();
      const arch = hasFeature(c, 'archdruid');
      if (!arch && ws.max!(clsLevel(c, 'druid'), c) - used(c, ws.id) < 2) return refuse('err.druid.twoUses');
      const said = String(opts.item || '').toLowerCase().trim().replace(/[\s_]+/g, '-');
      // no pick: the earth elemental (the most HP)
      const b = said ? ELEMENTALS.find(x => x.id === said || x.id === `${said}-elemental`) : ELEMENTALS[1];
      if (!b) return refuse('err.druid.notElemental', { beast: String(opts.item) });
      shapeInto(c, me, b, perSquare(scene(ctx.state)?.grid), false, hasFeature(c, 'beast-spells'));
      if (!arch) spendUse(c, ws, 2);
      ctx.log('act', msg('log.druid.shape', { _beast: `beast.${b.id}` }), { who });
      return { data: { form: b.id } };
    }
    case 'lands-stride-druid':
      // shortcut: no difficult terrain on the map yet; the log tells the DM (and the AI) to let the druid through
      ctx.log('act', msg('log.druid.stride'), { who });
      return { data: { done: f.id } };
    case 'natures-ward': {
      const conds = WARD_LIFTS.filter(x => has(c, x));
      if (!conds.length) return refuse('err.druid.notCharmed');
      dropConds(c, x => conds.includes(x));
      ctx.log('act', msg('log.druid.ward', { _conds: conds.map(x => `cond.${x}`).join(',') }), { who });
      return { data: { lifted: conds } };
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
      let budget = naturalRecovery(clsLevel(c, 'druid'));
      const got: number[] = [];
      if (opts.item) {
        // the player's pick from the menu ("2,1"): spent slots of levels 1-5 within the budget
        const picks = String(opts.item).split(/[^0-9]+/).filter(Boolean).map(Number);
        const left = Array.from({ length: 5 }, (_x, i) => used(c, `slot${i + 1}`));
        if (!picks.length || picks.some(l => !(l >= 1 && l <= 5) || !(left[l - 1]-- > 0)) || picks.reduce((a, b) => a + b, 0) > budget) return refuse('err.druid.badSlots', { n: budget });
        for (const l of picks) c.resources![`slot${l}`]--;
        got.push(...picks);
        budget = 0;
      }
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
  if (/poison/i.test(x.type || '') && hasFeature(c, 'natures-ward')) return 0;
  // the form's own resistances count first (core.ts applies them after the hooks, on the sheet it finds then)
  const taken = c.form ? resisted(c.sheet, x.amount, x.type) : x.amount;
  if (!c.form || taken < hp.cur + hp.temp) return x.amount;
  const over = taken - hp.cur - hp.temp;
  hp.temp = 0;
  revert(x.ctx, c);
  x.ctx.log('act', msg('log.druid.dropped', { n: over }), { who: name(c) });
  return over;
}

/** Nature's Sanctuary (Land 14): a beast or plant attacking the druid saves (WIS, the druid's spell DC) or misses;
 *  a success makes it immune until the next long rest (24 hours). shortcut: a natural 20 still hits, and the
 *  creature doesn't pick another target by itself (the DM may redo the attack). */
export function rolled(x: RolledInfo) {
  const { ctx, att, tgt } = x;
  if (x.nat === 1 || x.nat >= x.critOn || x.total < x.ac || att.id === tgt.id || !hasFeature(tgt, 'natures-sanctuary')) return;
  const key = `_sanctuary:${tgt.id}`;
  if (att.resources?.[key] || !isBeastOrPlant(ctx.state, att)) return;
  const dc = statsOf(tgt).spellDc;
  const sv = saveRoll(ctx, att, 'wis', undefined, dc), ok = sv >= dc;
  ctx.log('roll', msg('log.druid.sanctuary', { target: name(att), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(tgt) });
  if (ok) (att.resources ??= {})[key] = 1;
  else x.total = Math.min(x.total, x.ac - 1);
}

/** Pack Tactics (wolf, dire wolf): advantage when an ally stands next to the target. */
export function attack(x: AttackInfo) {
  if (x.att.form && beastOf(x.att.form.id)?.pack && allyNextTo(x.ctx.state, x.att, x.tgt, x.ttok)) x.adv(1, 'pack tactics');
}

/** Attack riders: knocked prone (wolf, dire wolf bite; ankylosaurus tail), poison (giant spider bite, giant scorpion sting). */
export function hit(x: HitInfo) {
  const f = x.att.form && !x.a.spell ? beastOf(x.att.form.id) : undefined;
  const b = f && x.a.name === (f.rider || 'Bite') ? f : undefined;
  if (!b) return;
  if (b.prone && !has(x.tgt, 'prone') && saveRoll(x.ctx, x.tgt, 'str', ['prone'], b.prone) < b.prone) addCond(x.tgt, 'prone', x.ctx);
  if (b.poison) {
    const ok = saveRoll(x.ctx, x.tgt, 'con', undefined, b.poison) >= b.poison;
    const n = rollEv(x.ctx, name(x.att), 'Poison', b.poisonDice || '2d8').total;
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

/** Nature's Ward: can't be poisoned or diseased (core addCond asks). */
export function immune(c: Character, cond: string) {
  return WARD_CONDS.includes(cond) && hasFeature(c, 'natures-ward');
}

// Land's Stride: the plant spell being cast in this action (its first saves), keyed by the action's ctx
const plantCast = new WeakMap<Ctx, string>();
export function casting(x: CastingInfo) {
  const c = x.c;
  // Wild Shape: no spells (innate ones such as Thousand Forms' Alter Self too); Beast Spells (18): no material
  // components; Archdruid (20): V and S needn't be given (Silence), material components work in beast shape
  // (shortcut: costly or used-up components aren't told apart)
  if (c.form && !c.form.full && !x.fromItem && hasFeature(c, 'revert-form')) { // revert-form: a druid in a shape
    if (!hasFeature(c, 'beast-spells')) return refuse('err.druid.beastCast');
    if (/M/.test(x.sp.comp) && !hasFeature(c, 'archdruid')) return refuse('err.druid.beastMaterial');
  }
  if (hasFeature(c, 'archdruid') && /[VS]/.test(x.sp.comp)) x.sp = { ...x.sp, comp: x.sp.comp.split(',').filter(k => k !== 'V' && k !== 'S').join(',') };
  if (PLANT_SPELLS.includes(x.key)) plantCast.set(x.ctx, x.key);
}
export function cast(x: CastInfo) {
  plantCast.delete(x.ctx);
}

/** Land's Stride: advantage on saves against plant spells, the first save (in the cast) and the repeats
 *  (the spell's lasting effect on someone holds this druid). */
export function roll(x: RollInfo) {
  if (x.kind !== 'save' || !hasFeature(x.c, 'lands-stride-druid')) return;
  const held = Object.values(x.ctx.state.characters).some(o => o.effects?.some(e => PLANT_SPELLS.includes(e.spell) && e.targets.includes(x.c.id) && e.save?.ab === x.ability));
  if (plantCast.has(x.ctx) || held) x.adv(1, 'lands stride');
}
