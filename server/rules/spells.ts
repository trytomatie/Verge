// Spellcasting: slots and upcasting, rituals, concentration, lasting effects with durations in rounds,
// end-of-turn saves, auras, marks and smites, repeatable spells (Spiritual Weapon), reactions (Shield,
// Hellish Rebuke) and Dispel Magic. Spell data: shared/spells/; combat.ts calls in through castSpell and
// the turn/rest hooks, core.ts through `spellHooks` (damage, conditions, attack rolls).
// Areas that stay (Moonbeam, Cloudkill, Spirit Guardians, the walls...) are zones: server/rules/zones.ts.
// shortcut: sheets' known/prepared limits aren't checked; upgrade with the class framework's spell lists.
import type { Character, Id, ReactionAsk, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, acOf, checkBonus, weaponInfo, dayKey, innateOf, rangeOf, spellCount, spellDice, statsOf, title, type SpellDef } from '../../shared/spells.ts';
import { holdingSpell, used, humanPlays, weaponsOf } from '../../shared/hotbar.ts';
import { weaponAttack } from './combat.ts';
import { answerFeature, hooks as classHooks, type CastingInfo } from './classes.ts';
import { msg } from '../../shared/i18n/index.ts';
import { answerOpportunity } from './opportunity.ts';
import { answerReady } from './bactions.ts';
import { giveAway } from '../sight.ts';
import { globeBlocks, inSilence, shellBlocks, zoneCast, zoneShift, zoneTurnEnd, zoneTurnStart } from './zones.ts';
import { maxDice, typeOf } from './spell-conds.ts';
import { ELEMENTS, bladeStrike, boomingMoved, lureAfter } from './spells-xge.ts';
import { surfaceCast, surfaceTurnStart } from './surfaces.ts';
import {
  afterCast, arrowAfter, banishToken, controlTurnEnd, controlTurnStart, effectGone, fleeWhispers, heatAfter, keepUp, landNear, metalOf, reachBlock, ridersTurnEnd, ridersTurnStart,
  roundsFor, sealed, sleepless, summon, targetFreed, unaffected, vineAt, weaponStrike,
} from './control.ts';
import { boxesSee, coverOf } from '../../shared/vision.ts';
import { doorGap } from '../../shared/doors.ts';
import { lineOf, parseLine } from '../../shared/items.ts';
import { charOfToken, controls, newId, refuse, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import {
  addCond, applyHit, attackRoll, bodies, checkRoll, dropConds, freeAt, ftPer, gap, pointFt, has, heal, hostile, inArea, isOut, name, rollEv,
  rollMods, saveRoll, settle, setDead, signed, spellHooks, stamp, forced, damage, adjFt, acting, unhide, type Hit,
} from './core.ts';
import { scene } from '../table.ts';

type Refusal = string;
const isRefusal = (x: unknown): x is Refusal => typeof x === 'string';
/** Conditions that end concentration (and stop a creature from acting). */
export const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'down', 'dead'];
const spKey = (key: string) => (key.startsWith('item:') ? `item.${key.slice(5)}` : `sp.${key}`); // potion effects: 'item:<key>'
const condsOf = (sp: SpellDef) => (sp.cond ? sp.cond.split(',') : []);
const up = (sp: SpellDef, slot: number): Record<string, string | number> => (slot > sp.lvl && sp.lvl > 0 ? { _up: 'frag.upcast', slot } : { _up: '' });

/* ------------------------------------------------------------------ slots */

const slotsMax = (c: Character) => statsOf(c).slotsMax;
const slotLeft = (c: Character, l: number) => (slotsMax(c)[l - 1] || 0) - used(c, `slot${l}`);

/** The slot to spend: the asked one (validated) or the lowest free one at or above the spell's level. */
function pickSlot(c: Character, lvl: number, want?: number): number | Refusal {
  if (want !== undefined && want !== null) {
    const w = Math.round(Number(want));
    if (!(w >= lvl)) return refuse('err.slotTooLow', { lvl });
    if (slotLeft(c, w) <= 0) return refuse('err.noSlotLevel', { slot: w });
    return w;
  }
  for (let l = lvl; l <= slotsMax(c).length; l++) if (slotLeft(c, l) > 0) return l;
  return refuse('err.noSlot');
}
const spendSlot = (c: Character, l: number) => void ((c.resources ??= {})[`slot${l}`] = used(c, `slot${l}`) + 1);

/* ---------------------------------------------------------------- effects */

const effectsOf = (c: Character) => (c.effects ??= []);
export const activeOf = (c: Character, key: string) => c.effects?.find(e => e.spell === key);
export const concOf = (c: Character) => c.effects?.find(e => e.conc);

/** Does another effect still put this condition on that creature? */
export function condHeld(ctx: Ctx, charId: Id, cond: string, except?: SpellEffect) {
  return Object.values(ctx.state.characters).some(x => x.effects?.some(e => e !== except && e.targets.includes(charId) && e.conds?.includes(cond)));
}

/** Ends an effect: its conditions come off, Aid's hit points go, the caster stops concentrating. */
export function endEffect(ctx: Ctx, caster: Character, e: SpellEffect, quiet = false) {
  const s = ctx.state;
  caster.effects = (caster.effects || []).filter(x => x !== e);
  for (const id of e.targets) {
    const t = s.characters[id];
    if (!t) continue;
    for (const cond of e.conds || []) if (!condHeld(ctx, id, cond, e)) dropConds(t, x => x === cond);
    targetFreed(ctx, caster, e, id);
    if (e.spell === 'heroism') t.sheet.hp.temp = 0; // its temporary HP go with it
    if (e.spell === 'haste' && !isOut(t) && s.combat && !t.conditions.includes('lethargic')) t.conditions.push('lethargic'); // a wave of lethargy
    if (e.hp) {
      t.sheet.hp.max = Math.max(1, t.sheet.hp.max - e.hp);
      t.sheet.hp.cur = Math.min(t.sheet.hp.cur, t.sheet.hp.max);
    }
  }
  if (e.self?.length) dropConds(caster, x => e.self!.includes(x));
  effectGone(ctx, caster, e); // its marker leaves the map, the creatures it brought go
  if (e.conc && !concOf(caster)) dropConds(caster, x => x === 'concentrating');
  if (!quiet) ctx.log('act', msg('log.spEnds', { _sp: spKey(e.spell), name: name(caster) }));
}

/** One target leaves an effect (saved, broke free, cured): its conditions come off, what the spell changed on it
 *  comes back, and an effect with nobody left ends. */
export function freeTarget(ctx: Ctx, x: Character, e: SpellEffect, id: Id) {
  const c = ctx.state.characters[id];
  e.targets = e.targets.filter(t => t !== id);
  if (c) for (const cond of e.conds || []) if (!condHeld(ctx, id, cond, e)) dropConds(c, y => y === cond);
  targetFreed(ctx, x, e, id);
  if (!e.targets.length && !e.zone) endEffect(ctx, x, e); // a zone stays for the next one to walk in
}

/** Drops the caster's concentration spell (a new one, damage, being knocked out). */
export function endConcentration(ctx: Ctx, c: Character, lost = false) {
  const e = concOf(c);
  if (!e) return;
  if (lost) ctx.log('act', msg('log.concLost', { name: name(c), _sp: spKey(e.spell) }));
  endEffect(ctx, c, e, lost);
}

/** Puts every remaining effect's conditions back (after a fight or a rest swept the fight conditions). */
export function reapply(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) {
    for (const e of c.effects || []) {
      for (const id of e.targets) for (const cond of e.conds || []) if (ctx.state.characters[id]) addCond(ctx.state.characters[id], cond);
      for (const cond of e.self || []) addCond(c, cond);
      if (e.conc) addCond(c, 'concentrating');
    }
  }
}

/* ------------------------------------------------------------ turn hooks */

/** The start of a creature's turn: its effects count down (Shield ends here), Heroism tops up, zones act. */
export function spellTurnStart(ctx: Ctx, c: Character) {
  const s = ctx.state;
  for (const e of [...(c.effects || [])]) if (!e.until && --e.left <= 0) endEffect(ctx, c, Object.assign(e, { full: true })); // full: it lasted (Banishment)
  expireTimed(ctx, c.id, 'start');
  zoneTurnStart(ctx, c);
  surfaceTurnStart(ctx, c, tokenOfChar(s, c.id)); // fire, acid, ice, grease under it (optional rule)
  smiteTurnStart(ctx, c);
  ridersTurnStart(ctx, c);
  boltCheck(ctx);
  if (isOut(c)) return;
  controlTurnStart(ctx, c); // Command, Confusion, Crown of Madness, Eyebite's panic
  for (const x of Object.values(s.characters)) {
    for (const e of x.effects || []) if (e.spell === 'heroism' && e.targets.includes(c.id)) c.sheet.hp.temp = Math.max(c.sheet.hp.temp, statsOf(x).castMod);
  }
}

/** The end of a creature's turn: it saves again against effects that allow it (Hold Person). */
export function spellTurnEnd(ctx: Ctx, c: Character) {
  const s = ctx.state;
  zoneTurnEnd(ctx, c);
  ridersTurnEnd(ctx, c);
  controlTurnEnd(ctx, c);
  expireTimed(ctx, c.id, 'end');
  // 1-round spells (Color Spray, Guiding Bolt, Blade Ward, True Strike) last until the end of the caster's next turn
  for (const e of [...(c.effects || [])]) if (e.until === 'end' && e.set !== stamp(s)) endEffect(ctx, c, e);
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.save || !e.targets.includes(c.id) || has(c, 'dead')) continue;
      const sp0 = SPELLS[e.spell];
      if (sp0?.unseen && seesIt(ctx, c, x)) continue; // Fear: only out of the caster's sight
      const sv = saveRoll(ctx, c, e.save.ab, e.conds, e.save.dc, 0, { spell: e.spell, by: x.id });
      const ok = sv >= e.save.dc;
      if (sp0?.tally) {
        // three successes end it, three failures make it last (Flesh to Stone: petrified, Contagion: the disease)
        const n = ((e.tally ??= {})[c.id] ??= [0, 0]);
        n[ok ? 0 : 1]++;
        ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(e.spell), sv, dc: e.save.dc, _ab: `ab.${e.save.ab}`, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
        if (n[1] >= 3) {
          e.targets = e.targets.filter(id => id !== c.id);
          for (const cond of e.conds || []) if (!condHeld(ctx, c.id, cond, e)) dropConds(c, y => y === cond);
          addCond(c, sp0.tally, ctx);
          ctx.log('act', msg('log.isCond', { name: name(c), _cond: `cond.${sp0.tally}` }));
          if (!e.targets.length) endEffect(ctx, x, e);
          continue;
        }
        if (n[0] < 3) continue;
        freeTarget(ctx, x, e, c.id);
        continue;
      }
      ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(e.spell), sv, dc: e.save.dc, _ab: `ab.${e.save.ab}`, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      if (!ok) {
        const sp = SPELLS[e.spell];
        if (sp?.tick) {
          const n = Math.max(0, rollEv(ctx, name(x), `${title(e.spell)} damage`, spellDice(sp, e.slot, statsOf(x).castLevel, sp.tick)).total);
          settle(ctx, `${name(x)}: ${title(e.spell)}`, [{ char: c.id, damage: n, type: sp.type, by: x.id, spell: true }]);
        }
        continue;
      }
      freeTarget(ctx, x, e, c.id);
    }
  }
  // a reaction nobody answered in time is declined
  declineAsks(ctx);
}

/** Every reaction offer still open is declined (the end of a turn, the end of the fight): a hit held for a Shield
 *  answer lands, a spell held for a Counterspell answer goes off. A few passes: a declined one may ask again. */
export function declineAsks(ctx: Ctx) {
  for (let n = 0; n < 4; n++) {
    const open = Object.values(ctx.state.characters).filter(x => x.ask);
    if (!open.length) return;
    for (const x of open) if (x.ask) answer(ctx, x, false, true);
  }
}

/** A fight ended: spells of a minute or less are over, the longer ones keep their conditions. */
export function spellFightOver(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) for (const e of [...(c.effects || [])]) if (e.left <= 10) endEffect(ctx, c, e, true);
  for (const c of Object.values(ctx.state.characters)) {
    for (const tc of c.timed || []) if (!condHeld(ctx, c.id, tc.cond)) dropConds(c, y => y === tc.cond);
    c.timed = undefined;
  }
  for (const c of Object.values(ctx.state.characters)) c.ask = undefined;
  reapply(ctx);
}

/** A rest: a long one ends every spell of the resting casters, a short one (an hour) those up to an hour. */
export function spellRested(ctx: Ctx, chars: Character[], kind: 'short' | 'long') {
  for (const c of Object.values(ctx.state.characters)) if (has(c, 'dead')) (c.resources ??= {}).staleDead = 1; // more than a minute dead now
  for (const c of chars) {
    if (kind === 'long' && c.resources?.raised && !--c.resources.raised) dropConds(c, k => k === 'raised');
    if (c.resources?.harm) {
      c.sheet.hp.max += c.resources.harm; // Harm's lower maximum lasts an hour
      delete c.resources.harm;
    }
  }
  for (const c of chars) for (const e of [...(c.effects || [])]) if ((kind === 'long' && !(e.summoned && e.left > 4800)) || e.left <= 600) endEffect(ctx, c, e, true); // a familiar, raised undead: longer than a rest
  reapply(ctx);
}

/* ------------------------------------------------------------ core hooks */

/** Concentration: damage asks for a CON save (DC 10 or half the damage); 0 HP ends it. */
spellHooks.damaged = (ctx, c, n) => {
  if (n > 0) brokenByDamage(ctx, c, n);
  const e = concOf(c);
  if (!e || n <= 0) return;
  if (isOut(c) || INCAP.some(x => has(c, x))) return endConcentration(ctx, c, true);
  if (classHooks.keepFocus(ctx, c, e.spell)) return; // Focused Conjuration
  const dc = Math.max(10, Math.floor(n / 2));
  const sv = saveRoll(ctx, c, 'con', ['concentration'], dc); // War Caster: advantage
  ctx.log('roll', msg('log.concSave', { _sp: spKey(e.spell), sv, dc, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  if (sv < dc) endConcentration(ctx, c, true);
};

/** Death Ward: the first drop to 0 HP stops at 1, and the ward is gone. */
spellHooks.zero = (ctx, c) => {
  if (!has(c, 'death ward')) return false;
  for (const x of Object.values(ctx.state.characters)) {
    const e = x.effects?.find(y => y.spell === 'death ward' && y.targets.includes(c.id));
    if (!e) continue;
    e.targets = e.targets.filter(id => id !== c.id);
    if (!e.targets.length) endEffect(ctx, x, e, true);
  }
  dropConds(c, x => x === 'death ward');
  ctx.log('act', msg('log.deathWard', { name: name(c) }));
  return true;
};

/** Incapacitated (asleep, paralyzed, stunned...) creatures stop concentrating. */
spellHooks.cond = (ctx, c, cond) => {
  if (INCAP.includes(cond)) endConcentration(ctx, c, true);
};

/** Extra damage dice of the attacker's marks on a hit (Hex, Hunter's Mark, Divine Favor, smites). */
spellHooks.marks = (ctx, att, targetTok, a) => {
  const out: { expr: string; parts: { expr: string; type: string }[]; names: string[]; rider?: string; replace?: { expr: string; type: string } } = { expr: '', parts: [], names: [] };
  const spent: SpellEffect[] = [];
  for (const m of att.conditions.filter(x => x.startsWith('mark:'))) {
    const [, key, on] = m.split(':');
    const sp = SPELLS[key];
    if (!sp || (on !== '*' && on !== targetTok)) continue;
    if (a.spell && (sp.weaponOnly || key !== 'hex')) continue; // only Hex adds to spell attacks
    if ((sp.melee && !a.melee) || (sp.ranged && a.melee)) continue; // smites: melee; Hail of Thorns, Lightning Arrow: ranged
    const e = activeOf(att, key);
    const dice = spellDice(sp, e?.slot ?? sp.lvl, 1, sp.dice || '1d4');
    const type = (sp.pickAs === 'type' && e?.pick) || sp.type; // Absorb Elements: the element it took in
    if (!sp.dice) {
      // Ensnaring Strike: no extra damage on the hit, only its rider
    } else if (sp.onHit?.replace) out.replace = { expr: dice, type: sp.type || '' }; // Lightning Arrow: instead of the weapon's damage
    else if (sp.onHit?.burst) {
      // Hail of Thorns: no extra dice on the hit; its rider does it all
    } else if (type) out.parts.push({ expr: dice, type }); // its own damage type (resisted apart)
    else out.expr += `+${dice}`; // Hunter's Mark: the weapon's type
    out.names.push(key);
    if (sp.onHit) out.rider = key;
    // Flame Arrows: twelve pieces of ammunition (two more a slot above 3rd)
    if (sp.shots && e && (e.used = (e.used || 0) + 1) >= sp.shots + Math.max(0, e.slot - sp.lvl) * (sp.up?.count || 0)) spent.push(e);
    if (sp.once && e && !sp.onHit?.stays) spent.push(e);
    else if (sp.once && e) {
      // the smite is spent but the spell goes on (Searing burns, Blinding blinds): only the mark goes
      dropConds(att, x => x === m);
      e.self = e.self?.filter(x => x !== m);
    }
  }
  for (const e of spent) endEffect(ctx, att, e);
  return out;
};

/** Can this creature cast this reaction spell right now (known, a slot, its reaction, awake)? */
function canReact(ctx: Ctx, c: Character, key: string) {
  const per = innateOf(c.sheet, key);
  if ((per === undefined && !c.sheet.spells.some(x => x.trim().toLowerCase() === key)) || isOut(c) || INCAP.some(x => has(c, x))) return false;
  const eco = ctx.state.combat?.economy[c.id];
  if (eco && !eco.reaction) return false;
  if (per !== undefined) return !per || used(c, dayKey(key)) < per;
  return !isRefusal(pickSlot(c, SPELLS[key].lvl));
}
/** A player at the table answers their own reactions; everyone else (AI, NPCs) decides at once. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);

/** Shield: when a hit would miss against AC + 5. Returns 'miss' (cast at once), 'ask' (the player is
 *  asked; the hit waits in `c.ask`) or nothing. */
spellHooks.hit = (ctx, att, tgt, total, ac) => {
  if (total >= ac + 5 || tgt.ask || !canReact(ctx, tgt, 'shield')) return;
  if (asks(ctx, tgt)) {
    tgt.ask = { id: newId('r'), spell: 'shield', by: att.id, byName: name(att), total, ac };
    ctx.log('act', msg('log.reactWait', { name: name(tgt), _sp: spKey('shield') }));
    return 'ask';
  }
  castReaction(ctx, tgt, 'shield', []);
  return 'miss';
};

/** Hellish Rebuke: when damaged by a creature within 60 ft (in a fight). */
spellHooks.hurt = (ctx, c, by) => {
  const s = ctx.state, att = s.characters[by];
  if (!s.combat || !att || att.id === c.id || has(att, 'dead') || c.ask || !canReact(ctx, c, 'hellish rebuke')) return;
  const me = tokenOfChar(s, c.id), them = tokenOfChar(s, att.id);
  if (!me || !them || gap(s, me, them) > 60) return;
  if (asks(ctx, c)) {
    c.ask = { id: newId('r'), spell: 'hellish rebuke', by: att.id, byName: name(att) };
    ctx.log('act', msg('log.reactWait', { name: name(c), _sp: spKey('hellish rebuke') }));
    return;
  }
  castReaction(ctx, c, 'hellish rebuke', [them]);
};

function castReaction(ctx: Ctx, c: Character, key: string, targets: Token[], pick?: string) {
  const me = tokenOfChar(ctx.state, c.id);
  if (!me) return;
  const r = castSpell(ctx, c, me, key, targets, pick ? { pick } : {});
  if (isRefusal(r)) return;
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
  if (key === 'shield') ctx.log('act', msg('log.shieldUp', { _sp: spKey(key), ac: acOf(c) }), { who: name(c) });
  if (key === 'absorb elements') {
    // resistance to that element until its next turn starts (spell-conds.ts); the mark waits for its melee hit
    const e = activeOf(c, key);
    addCond(c, 'absorbing');
    if (e) e.self = [...(e.self || []), 'absorbing'];
    ctx.log('act', msg('log.absorbs', { name: name(c), type: pick || '' }), { who: name(c) });
  }
}

/** Absorb Elements: acid, cold, fire, lightning or thunder damage about to land (core.ts damage). The AI and NPCs
 *  cast it at once and take half; a player is asked, and a yes gives back the half resistance would have saved. */
spellHooks.absorb = (ctx, c, n, type, by) => {
  if (!ELEMENTS.includes(type) || has(c, 'absorbing') || c.ask || !canReact(ctx, c, 'absorb elements') || c.sheet.resist?.includes(type) || c.sheet.immune?.includes(type)) return n;
  if (asks(ctx, c)) {
    const x = by ? ctx.state.characters[by] : undefined;
    c.ask = { id: newId('r'), spell: 'absorb elements', by: by || c.id, byName: x ? name(x) : '', absorb: { type, n } };
    ctx.log('act', msg('log.reactWait', { name: name(c), _sp: spKey('absorb elements') }));
    return n;
  }
  castReaction(ctx, c, 'absorb elements', [], type);
  return Math.floor(n / 2);
};

/** The foe that may counter a spell: hostile, Counterspell ready, within 60 ft, seeing the caster. */
function counterer(ctx: Ctx, c: Character, me: Token) {
  const s = ctx.state;
  return bodies(s).find(b => b.c.id !== c.id && hostile(b.c, c) && !b.c.ask && canReact(ctx, b.c, 'counterspell') && gap(s, b.t, me) <= 60 && boxesSee(scene(s), b.t, me));
}

/** Counterspell from `x` against a spell of `level`: a slot of that level or higher stops it, a lower one needs a
 *  spellcasting check (DC 10 + its level). Spends the slot and the reaction; true = stopped. */
function counterWith(ctx: Ctx, x: Character, caster: Character, key: string, level: number): boolean {
  const xt = tokenOfChar(ctx.state, x.id);
  const max = slotsMax(x).length;
  let use = 0;
  for (let l = Math.max(3, level); l <= max; l++) if (slotLeft(x, l) > 0) { use = l; break; }
  if (!use) for (let l = 3; l <= max; l++) if (slotLeft(x, l) > 0) { use = l; break; }
  if (!use || !xt) return false;
  spendSlot(x, use);
  const eco = ctx.state.combat?.economy[x.id];
  if (eco) eco.reaction = false;
  ctx.emit({ type: 'anim', token: xt.id, anim: 'cast' });
  ctx.emit({ type: 'fx', fx: 'counterspell', from: xt.id, to: tokenOfChar(ctx.state, caster.id)?.id });
  ctx.log('act', msg('log.spCasts', { _sp: spKey('counterspell'), ...(use > 3 ? { _up: 'frag.upcast', slot: use } : { _up: '' }) }), { who: name(x) });
  if (use >= level) {
    ctx.log('act', msg('log.countered', { _sp: spKey(key), name: name(caster) }));
    return true;
  }
  const dc = 10 + level;
  const m = rollMods(ctx, x, 'check', statsOf(x).castAb || 'int');
  const total = rollEv(ctx, name(x), `Counterspell (DC ${dc})`, `1d20${signed(statsOf(x).castMod)}${m.bonus}`, { adv: m.adv }).total;
  const ok = total >= dc;
  ctx.log('roll', msg(ok ? 'log.countered' : 'log.counterFails', { _sp: spKey(key), name: name(caster), total, dc }), { who: name(x) });
  return ok;
}

function tryCounter(ctx: Ctx, c: Character, me: Token, key: string, slot: number, level: number, targets: Token[], a: CastOpts): 'stopped' | 'wait' | undefined {
  const b = counterer(ctx, c, me);
  if (!b) return;
  if (asks(ctx, b.c)) {
    b.c.ask = { id: newId('r'), spell: 'counterspell', by: c.id, byName: name(c), counter: { key, targets: targets.map(t => t.id), slot, level: Math.max(level, slot), ...(a.at ? { at: a.at } : {}), ...(a.dir ? { dir: a.dir } : {}), ...(a.pick ? { pick: a.pick } : {}) } };
    ctx.log('act', msg('log.reactWait', { name: name(b.c), _sp: spKey('counterspell') }));
    return 'wait';
  }
  return counterWith(ctx, b.c, c, key, Math.max(level, slot)) ? 'stopped' : undefined;
}

/** A player answered "Counterspell?": stop the spell (or try), else the waiting spell goes on. */
function answerCounter(ctx: Ctx, x: Character, ask: ReactionAsk, yes: boolean) {
  const s = ctx.state, k = ask.counter!, caster = s.characters[ask.by];
  if (!caster) return;
  if (yes && counterWith(ctx, x, caster, k.key, k.level)) return;
  const me = tokenOfChar(s, caster.id);
  if (!me) return;
  const targets = k.targets.map(id => tokenOf(s, id)).filter((t): t is Token => !!t);
  castSpell(ctx, caster, me, k.key, targets, { prepaid: k.slot, at: k.at, dir: k.dir, pick: k.pick });
}

/** A player's answer to a reaction offer (also used to decline what nobody answered). */
function answer(ctx: Ctx, c: Character, yes: boolean, expired = false) {
  const ask = c.ask as ReactionAsk;
  c.ask = undefined;
  if (ask.ready) return answerReady(ctx, c, ask.ready, yes, expired); // a readied action (server/rules/bactions.ts)
  if (ask.oa) return answerOpportunity(ctx, c, ask.oa, yes, expired); // the walk goes on after it
  if (ask.feature) return void (yes && answerFeature(ctx, c, ask.feature, ask.by)); // a class reaction
  if (ask.counter) return answerCounter(ctx, c, ask, yes && canReact(ctx, c, 'counterspell'));
  if (ask.missile) {
    // Shield against Magic Missile: cast it (or not), then the darts fly
    if (yes && canReact(ctx, c, 'shield')) castReaction(ctx, c, 'shield', []);
    const caster = ctx.state.characters[ask.by], me = caster && tokenOfChar(ctx.state, caster.id);
    if (!caster || !me) return;
    const targets = ask.missile.targets.map(id => tokenOf(ctx.state, id)).filter((t): t is Token => !!t);
    return void castSpell(ctx, caster, me, ask.missile.key, targets, { prepaid: ask.missile.slot, asked: true });
  }
  const yesOk = yes && canReact(ctx, c, ask.spell);
  if (ask.absorb) {
    // Absorb Elements: the damage is already in; resistance would have saved half of it
    if (!yesOk) return;
    castReaction(ctx, c, 'absorb elements', [], ask.absorb.type);
    const back = Math.floor(ask.absorb.n / 2);
    if (back && !has(c, 'dead')) heal(ctx, c, back, title('absorb elements'));
    return;
  }
  if (ask.spell === 'shield') {
    if (yesOk) {
      castReaction(ctx, c, 'shield', []);
      const tok = tokenOfChar(ctx.state, c.id);
      if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 0, miss: true });
    } else if (ask.hit) applyHit(ctx, ask.hit as Hit);
  } else if (yesOk) {
    const them = tokenOfChar(ctx.state, ask.by);
    if (them) castReaction(ctx, c, ask.spell, [them]);
  }
}

/** Escape (an action): a STR check (Black Tentacles: STR or DEX, the better) against the spell's DC frees the creature. */
export function escapeSpell(ctx: Ctx, c: Character): Result {
  const h = holdingSpell(ctx.state, c);
  if (!h) return refuse('err.nothingToEscape');
  const dc = h.e.dc ?? statsOf(h.x).spellDc, how = SPELLS[h.e.spell].escape;
  let total: number;
  if (how === 'scrape') {
    // Tasha's Caustic Brew: the action scrapes the acid off, no roll
    ctx.log('act', msg('log.scraped', { _sp: spKey(h.e.spell) }), { who: name(c) });
    freeTarget(ctx, h.x, h.e, c.id);
    return { data: { escaped: true } };
  }
  if (how === 'wis') {
    // Otto's Irresistible Dance: the action goes on a WIS save
    total = saveRoll(ctx, c, 'wis', h.e.conds, dc, 0, { spell: h.e.spell, by: h.x.id });
    ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(h.e.spell), sv: total, dc, _ab: 'ab.wis', _res: total >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  } else {
    // Web, Entangle: Athletics (Black Tentacles: or Acrobatics); Phantasmal Force: Investigation sees through it
    const key = how === 'int' ? 'investigation' : how === 'strdex' && checkBonus(c.sheet, 'acrobatics') > checkBonus(c.sheet, 'athletics') ? 'acrobatics' : 'athletics';
    total = checkRoll(ctx, c, key, `${how === 'int' ? 'Investigate' : 'Escape'} ${title(h.e.spell)} (DC ${dc})`).total;
    const ok = total >= dc;
    ctx.log('roll', msg(how === 'int' ? (ok ? 'log.seeThroughOk' : 'log.seeThroughFail') : ok ? 'log.escapeOk' : 'log.escapeFail', { _sp: spKey(h.e.spell), total, dc }), { who: name(c) });
  }
  const ok = total >= dc;
  if (ok) freeTarget(ctx, h.x, h.e, c.id);
  return { data: { escaped: ok, total } };
}

/** Ready with a spell (server/rules/bactions.ts): it is cast now and held until the trigger. The slot (or an innate
 *  use) is spent now, and holding it takes concentration: an effect with no targets that ends quietly when the spell
 *  is let go, lapses, or concentration breaks (then the spell is lost). Returns the slot and the effect's id. */
export function readySpell(ctx: Ctx, c: Character, key: string, want?: number): { slot: number; effect: Id } | Refusal {
  const sp = SPELLS[key];
  if (!sp) return refuse('err.unknownAction');
  let slot = 0;
  const per = innateOf(c.sheet, key);
  if (per !== undefined) {
    if (per > 0 && used(c, dayKey(key)) >= per) return refuse('err.noneLeft');
    if (per > 0) (c.resources ??= {})[dayKey(key)] = used(c, dayKey(key)) + 1;
    slot = sp.lvl;
  } else if (sp.lvl) {
    const r = pickSlot(c, sp.lvl, want);
    if (isRefusal(r)) return r;
    slot = r;
    spendSlot(c, slot);
  }
  endConcentration(ctx, c);
  const e: SpellEffect = { id: newId('e'), spell: key, slot, left: 10, targets: [], conc: true, set: stamp(ctx.state), held: true };
  effectsOf(c).push(e);
  addCond(c, 'concentrating');
  return { slot, effect: e.id };
}

export const spellHandlers: Record<string, Handler> = {
  /** A player answers "Use Shield?" / "Hellish Rebuke?": { char, use }. */
  react(ctx, a: { char: Id; use: boolean }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (!c.ask) return refuse('err.nothingToReact');
    answer(ctx, c, !!a.use);
    return { data: { used: !!a.use } };
  },
};

/* ---------------------------------------------------------------- casting */

const nameOfTok = (ctx: Ctx, t: Token) => charOfToken(ctx.state, t.id)?.sheet.name || t.name || '?';
const tooFar = (ctx: Ctx, me: Token, t: Token, ft: number, what: string) => {
  const d = gap(ctx.state, me, t);
  return d > ft ? refuse('err.tooFarTo', { name: nameOfTok(ctx, t), d, what, ft }) : undefined;
};
function living(ctx: Ctx, list: Token[]): Character[] | Refusal {
  const chars = list.map(t => charOfToken(ctx.state, t.id));
  if (chars.some(x => !x)) return refuse('err.notCreature');
  if (chars.some(x => has(x!, 'dead'))) return refuse('err.pickLiving');
  return chars as Character[];
}

export function aimPoint(me: Token, a: { at?: [number, number]; dir?: string }): [number, number] | undefined {
  if (Array.isArray(a.at) && a.at.length === 2) return [Math.round(Number(a.at[0])), Math.round(Number(a.at[1]))];
  const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[String(a.dir)] as [number, number] | undefined;
  return d ? [me.x + d[0] * me.size, me.y + d[1] * me.size] : undefined;
}

export interface CastOpts {
  prepaid?: number; // the slot was already spent (a spell resumed after a Counterspell prompt): no slot, no new counter
  asked?: boolean; // the targets were already asked about Shield (Magic Missile resumed after the prompt)
  pick?: string; // the option of a spell with `picks` (Chromatic Orb's type, Enlarge or Reduce): the bar sends it as `item`
  at?: [number, number];
  dir?: string;
  slot?: number; // the slot level to spend (upcasting); default: the lowest free one
  ritual?: boolean; // out of a fight, a ritual spell takes no slot
  meta?: string[]; // cast options (Metamagic), checked by the class hooks (`casting`)
  fromItem?: { level: number; dc?: number; atk?: number; noConc?: boolean }; // cast from a magic item (server/rules/items.ts): at this level, no slot; its own DC / attack bonus
}

/** Is the mark of this spell free to move (its creature is down, dead or gone)? */
export function markMovable(s: Ctx['state'], c: Character, key: string) {
  const m = c.conditions.find(x => x.startsWith(`mark:${key}:`));
  if (!m || !activeOf(c, key)) return false;
  const t = tokenOf(s, m.split(':')[2]);
  const tc = t && charOfToken(s, t.id);
  return !tc || isOut(tc);
}

/** Casts a spell from the bar (or as a reaction): checks the cast time, spends the slot, swaps the
 *  concentration, resolves it and records what lasts. */
export function castSpell(ctx: Ctx, c: Character, me: Token, key: string, targets: Token[], a: CastOpts): Result {
  const it = a.fromItem;
  if (!it || (it.dc === undefined && it.atk === undefined)) return cast(ctx, c, me, key, targets, a);
  // an item's own save DC / attack bonus: the sheet's creature spellcasting for the length of this cast
  const keep = c.sheet.spellcasting, st = statsOf(c);
  c.sheet.spellcasting = { ability: (st.castAb as 'int' | 'wis' | 'cha') || 'int', dc: it.dc ?? st.spellDc, atk: it.atk ?? st.spellAtk, fixed: true, ...(keep?.level ? { level: keep.level } : {}) };
  try {
    return cast(ctx, c, me, key, targets, a);
  } finally {
    if (keep) c.sheet.spellcasting = keep;
    else delete c.sheet.spellcasting;
  }
}

function cast(ctx: Ctx, c: Character, me: Token, key: string, targets: Token[], a: CastOpts): Result {
  const s = ctx.state;
  // class hooks (Metamagic) may refuse, or change the spell for this cast only (range, duration, targets)
  const pre: CastingInfo = { ctx, c, me, key, sp: SPELLS[key], targets, slot: a.slot, meta: a.meta, ...(a.fromItem ? { fromItem: true } : {}) };
  const no = classHooks.casting(pre);
  if (no) return no;
  const subtle = Array.isArray(a.meta) && a.meta.includes('subtle'); // Subtle Spell: no words, no gestures to see
  if (/V/.test(pre.sp.comp) && !a.prepaid && !subtle && inSilence(ctx, c)) return refuse('err.silenced'); // inside Silence: no spoken spells
  const base = a.fromItem?.noConc && pre.sp.conc ? { ...pre.sp, conc: false } : pre.sp; // Ring of Invisibility, potions: no concentration
  // no pick sent: the first option (Lesser Restoration: the first condition a target has)
  const fits = (k: string) => base.pickAs !== 'cures' || targets.some(x => { const tc = charOfToken(s, x.id); return !!tc && (has(tc, k) || tc.conditions.some(y => y.startsWith(`${k}:`))); });
  // Polymorph's beast, a summon's creature, Dimension Door's passenger: picked from the state, checked when resolved
  const free = base.control === 'polymorph' || base.control === 'summon' || base.passenger;
  const pick = base.picks ? (a.pick && base.picks.includes(a.pick) ? a.pick : a.pick ? undefined : base.picks.find(fits) || base.picks[0]) : free && a.pick ? String(a.pick) : undefined;
  if (base.picks && !pick) return refuse('err.badPick', { pick: String(a.pick), picks: base.picks.join(', ') });
  const sp = pick ? picked(base, pick) : base;
  const active = activeOf(c, key);
  const again = !!(sp.again && active);
  const moveMark = sp.kind === 'mark' && !sp.self && markMovable(s, c, key);
  let slot = 0;
  if (a.fromItem) slot = Math.max(sp.lvl, a.fromItem.level); // a magic item: its level, no slot
  else if (a.ritual) {
    if (!sp.ritual) return refuse('err.notRitual');
    if (s.combat) return refuse('err.ritualFight');
    slot = sp.lvl;
  } else if (again || moveMark) slot = active!.slot;
  else if (a.prepaid) slot = a.prepaid;
  else {
    if (s.combat && !['action', 'bonus', 'reaction'].includes(sp.time)) return refuse('err.castTimeFight');
    const per = innateOf(c.sheet, key);
    if (per !== undefined) {
      // a creature's innate spell: no slot, at its own level, one of today's uses
      if (per > 0 && used(c, dayKey(key)) >= per) return refuse('err.noneLeft');
      if (per > 0) (c.resources ??= {})[dayKey(key)] = used(c, dayKey(key)) + 1;
      slot = sp.lvl;
    } else if (sp.lvl) {
      const r = pickSlot(c, sp.lvl, a.slot);
      if (isRefusal(r)) return r;
      slot = r;
      spendSlot(c, slot);
    }
  }
  // casting at someone: a token the DM kept hidden shows itself first (its name is about to be in the log)
  if (a.at || targets.some(t => t.id !== me.id)) unhide(ctx, c, me);
  // Counterspell: a foe within 60 ft that sees the caster may stop it (an AI or NPC at once, a player is asked)
  if (sp.lvl && !a.prepaid && !again && !moveMark && sp.time !== 'reaction' && !subtle) {
    const cs = tryCounter(ctx, c, me, key, slot, sp.lvl, targets, a);
    if (cs === 'stopped') return { data: { countered: true } };
    if (cs === 'wait') return { data: { waiting: 'counterspell' } };
  }
  // a new concentration spell ends the old one (and a recast replaces the same spell's effect)
  if (!again && !moveMark) {
    if (sp.conc) endConcentration(ctx, c);
    else if (active && sp.rounds) endEffect(ctx, c, active, true);
  }
  const alive = Object.values(s.characters).filter(x => !has(x, 'dead')).map(x => x.id);
  if (a.at || targets.some(t => t.id !== me.id)) giveAway(c, me); // casting at someone gives the caster's square away
  reveal(ctx, c); // casting a spell ends Invisibility (not Greater Invisibility)
  const was = acting.by;
  acting.by = c;
  let r: Resolved;
  try {
    r = resolve(ctx, c, me, key, sp, slot, targets, pick ? { ...a, pick } : a, again, moveMark);
  } finally {
    acting.by = was;
  }
  if (isRefusal(r)) return r;
  classHooks.cast({ ctx, c, key, slot, killed: alive.filter(id => s.characters[id] && has(s.characters[id], 'dead')) }); // Arcane Ward, Grim Harvest
  if (a.ritual) ctx.log('act', msg('log.spRitual', { _sp: spKey(key) }), { who: name(c) });
  const hold = r.hold;
  let made: SpellEffect | undefined;
  if (again && active && sp.shots && (active.used = (active.used || 0) + 1) >= sp.shots) endEffect(ctx, c, active); // Magic Stone: three pebbles
  if (again && active && hold.targets.length) {
    active.targets = [...new Set([...active.targets, ...hold.targets])];
    const conds = condsOf(sp);
    if (conds.length) active.conds = [...new Set([...(active.conds || []), ...conds])]; // Eyebite: each target its own pick
    if (pick) for (const id of hold.targets) (active.picks ??= {})[id] = pick;
    if (sp.repeat && active.conds) active.save ??= { ab: sp.repeat, dc: statsOf(c).spellDc };
  }
  if (!again && !moveMark && (sp.rounds > 0 || hold.summoned?.length) && (sp.conc || hold.targets.length || hold.self?.length || hold.hp || sp.aura || sp.again || sp.zone || hold.summoned?.length)) {
    // a lasting summon from an instant spell: raised undead obey for 24 hours, a familiar or steed until dismissed
    const left = sp.rounds ? roundsFor(sp, slot) : /undead|ghoul/.test(sp.summon?.from || '') ? 14400 : 1e9;
    const e: SpellEffect = { id: newId('e'), spell: key, slot, left, targets: hold.targets };
    if (sp.conc) e.conc = true;
    const conds = condsOf(sp);
    if (conds.length && hold.targets.length) e.conds = conds;
    if (hold.self?.length) e.self = hold.self;
    if (sp.repeat && e.conds) e.save = { ab: sp.repeat, dc: statsOf(c).spellDc };
    if (hold.hp) e.hp = hold.hp;
    if (sp.aura || sp.zone || sp.escape) e.dc = statsOf(c).spellDc;
    if (hold.on) e.on = hold.on;
    if (hold.marker) e.marker = hold.marker;
    if (hold.summoned?.length) e.summoned = hold.summoned;
    if (sp.zone) e.zone = { at: hold.at || [me.x, me.y], from: { x: me.x, y: me.y, size: me.size }, ...(sp.up?.size && slot > sp.lvl ? { size: (sp.size || 0) + (slot - sp.lvl) * sp.up.size } : {}) }; // Fog Cloud: wider from a higher slot
    if (pick) e.pick = pick;
    if (pick && hold.targets.length) e.picks = Object.fromEntries(hold.targets.map(id => [id, pick]));
    if (sp.until) e.until = sp.until;
    e.set = stamp(s);
    effectsOf(c).push(e);
    if (e.conc) addCond(c, 'concentrating');
    if (e.zone) zoneCast(ctx, c, e);
    afterCast(ctx, c, e);
    made = e;
  }
  surfaceCast(ctx, c, me, key, sp, slot, targets, a, made || (again ? active : undefined)); // the ground reacts (optional rule)
  return { data: r.data };
}

interface Hold {
  targets: Id[]; // creatures holding the spell's conditions
  self?: string[];
  hp?: number;
  on?: Id;
  at?: [number, number]; // where a zone was aimed
  marker?: Id; // its token on the map (Spiritual Weapon, Grasping Vine)
  summoned?: Id[]; // creatures it brought (control.ts summon)
}
type Resolved = { data: unknown; hold: Hold } | Refusal;

function resolve(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[], a: CastOpts, again: boolean, moveMark: boolean): Resolved {
  const s = ctx.state, st = statsOf(c), who = name(c), nm = title(key);
  let dmg = spellDice(sp, slot, st.castLevel);
  if (dmg && sp.mod && st.castMod) dmg += signed(st.castMod);
  const n = spellCount(sp, slot, st.castLevel);
  const cast = (target?: Token, at?: [number, number]) => {
    ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: target?.id, at });
    ctx.emit({ type: 'fx', fx: key, from: me.id, to: target?.id, at });
  };
  const inRange = (list: Token[]) => list.map(t => tooFar(ctx, me, t, rangeOf(c, key) || 5, nm)).find(Boolean);
  const unique = () => [...new Set(targets)].slice(0, n);
  // Acid Splash, Chain Lightning: the others near the first; Mass Cure Wounds: all inside one sphere
  const spread = (list: Token[]) => {
    const bad = sp.near ? list.slice(1).find(t => gap(s, list[0], t) > sp.near!) : sp.sphere ? list.find(a => list.some(b => gap(s, a, b) >= sp.sphere! * 2)) : undefined;
    return bad ? refuse(sp.near ? 'err.tooFarFromFirst' : 'err.notInSphere', { name: nameOfTok(ctx, bad), ft: sp.near || sp.sphere || 0 }) : undefined;
  };
  const lineUp = up(sp, slot);
  // Ice Storm, Flame Strike, Destructive Wave: the part of another type is rolled apart
  const mainOf = (expr: string) => (sp.split ? expr.replace(`+${sp.split.dice}`, '') : expr);
  const splitRoll = () => (sp.split ? { n: Math.max(0, rollEv(ctx, who, `${nm} ${sp.split.type}`, sp.split.dice).total), type: sp.split.type } : undefined);
  const conds = condsOf(sp);
  const none: Hold = { targets: [] };
  if (again && sp.keep) return keepUp(ctx, c, key, targets); // Crown of Madness: the action keeps it going

  switch (sp.kind) {
    case 'atk': {
      if (sp.noFirst && !again) {
        cast();
        ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { ready: nm }, hold: none };
      }
      if (again && sp.repeatDmg) return witchBolt(ctx, c, me, key, sp, nm);
      if (!targets.length) return refuse('err.pickTarget');
      if (targets.some(t => t.id === me.id)) return refuse('err.attackSelf');
      const ok = living(ctx, targets);
      if (isRefusal(ok)) return ok;
      const walled = ok.find(x => sealed(c, x));
      if (walled) return refuse('err.inSphere', { name: name(has(c, 'sphered') ? c : walled) }); // Otiluke's Resilient Sphere
      const globed = ok.find(x => globeBlocks(ctx, c, x, slot));
      if (globed) return refuse('err.globe', { name: name(globed) }); // Globe of Invulnerability
      if (sp.blade) {
        // Booming Blade, Green-Flame Blade: a weapon attack at a creature within 5 ft (server/rules/spells-xge.ts)
        const far = tooFar(ctx, me, targets[0], sp.range || 5, nm);
        return far || bladeStrike(ctx, c, me, key, sp, targets);
      }
      if (sp.control === 'weapon') {
        cast(targets[0]);
        return weaponStrike(ctx, c, me, key, sp, slot, targets, a, again, dmg || '0'); // Spiritual Weapon strikes from where it floats
      }
      const far = inRange(targets);
      if (far) return far;
      // rays and beams: one attack each, at the picked targets in order (the last one gets the rest)
      const rays = Array.from({ length: n }, (_, i) => targets[Math.min(i, targets.length - 1)]);
      const hits = rays.map(t => {
        const tc = charOfToken(s, t.id)!;
        const h = attackRoll(ctx, c, me, tc, t, { name: nm, bonus: st.spellAtk, dmg: dmg || '0', type: sp.type || '', melee: sp.melee ?? (sp.range || 5) <= 5, spell: true });
        if (!h.miss && !h.held && sp.cond) {
          // Ray of Sickness: the hit also needs a failed save for its condition
          const kept = !sp.rider || saveRoll(ctx, tc, sp.rider, sp.cond.split(','), st.spellDc, 0, { spell: key, by: c.id }) < st.spellDc;
          if (kept) h.cond = sp.cond;
          if (kept && sp.timed) h.timed = timedOf(sp, c.id, tc.id);
        }
        return h;
      });
      settle(ctx, `${who}: ${nm} -> ${[...new Set(rays.map(t => nameOfTok(ctx, t)))].join(', ')}`, hits);
      const landed = hits.filter(h => !h.miss && !h.held);
      if (sp.later || sp.missHalf) arrowAfter(ctx, c, key, sp, slot, hits); // Melf's Acid Arrow
      if (sp.push) for (const h of landed) { const t = tokenOfChar(s, h.char); if (t) push(ctx, me, t, sp.push); } // Thorn Whip pulls
      if (sp.drain) {
        const back = Math.floor(landed.reduce((t, h) => t + h.damage, 0) / 2);
        if (back) heal(ctx, c, back, nm);
      }
      const data = rays.length === 1
        ? { target: nameOfTok(ctx, rays[0]), hit: !hits[0].miss, crit: !!hits[0].crit, damage: hits[0].damage }
        : { rays: hits.map((h, i) => ({ target: nameOfTok(ctx, rays[i]), hit: !h.miss, damage: h.damage })) };
      return { data, hold: { targets: conds.length && !sp.timed ? [...new Set(landed.filter(h => h.cond).map(h => h.char))] : [], on: rays[0].id } };
    }
    case 'save': {
      const list = unique();
      if (!list.length) return refuse('err.pickTarget');
      const far = inRange(list) || spread(list);
      if (far) return far;
      const chars0 = living(ctx, list);
      if (isRefusal(chars0)) return chars0;
      // Animal Friendship, Dominate Beast: beasts only (Animal Friendship: INT 3 or less); others are unaffected
      const beastly = sp.beasts ? chars0.filter(x => /beast/.test(typeOf(s, x)) && (sp.beasts !== 'dull' || x.sheet.abilities.int < 4)) : chars0;
      if (beastly.length < chars0.length) ctx.log('act', msg('log.notBeast', { _sp: spKey(key), names: chars0.filter(x => !beastly.includes(x)).map(name).join(', ') }), { who });
      // Tasha's: INT 4 or less; Crown of Madness, Dominate Person: humanoids only
      const off = beastly.filter(x => unaffected(ctx, sp, x));
      if (off.length) ctx.log('act', msg('log.unaffected', { _sp: spKey(key), names: off.map(name).join(', ') }), { who });
      const chars = beastly.filter(x => !off.includes(x));
      if (sp.beasts === true && !beastly.length) return refuse('err.notBeastTarget', { name: name(chars0[0]) }); // Dominate Beast
      if (!chars.length) return { data: { saves: {} }, hold: none };
      const hold0: Hold = { targets: [] };
      let pullFrom: Token | undefined;
      if (sp.control === 'vine') {
        // Grasping Vine: the vine has its own square; it reaches 30 ft and pulls toward itself
        const v = vineAt(ctx, c, me, key, list[0], a.at);
        if (isRefusal(v)) return v;
        const d = gap(s, v, list[0]);
        if (d > 30) {
          if (!again) delete scene(s).tokens[v.id];
          return refuse('err.tooFarFromIt', { name: nameOfTok(ctx, list[0]), d, _sp: spKey(key), ft: 30 });
        }
        pullFrom = v;
        hold0.marker = v.id;
      }
      let rolled = 0;
      if (dmg && !sp.lure) {
        const wounded = sp.hurt && chars[0].sheet.hp.cur < chars[0].sheet.hp.max; // Toll the Dead
        rolled = Math.max(0, rollEv(ctx, who, `${nm} damage`, wounded ? spellDice(sp, slot, st.castLevel, sp.hurt) : mainOf(dmg)).total);
      }
      list.forEach(t => cast(t));
      if (sp.lure) {
        // Lightning Lure: pulled on a failed save, then the lightning only within 5 ft (server/rules/spells-xge.ts)
        const r = saves(ctx, c, key, { ...sp, dmg: undefined }, chars, 0, st.spellDc, slot);
        return { data: { ...r.data, damage: lureAfter(ctx, c, key, sp, r.failedAll, dmg) }, hold: none };
      }
      const r = saves(ctx, c, key, sp, chars, rolled, st.spellDc, slot, splitRoll(), pullFrom, key === 'sacred flame' ? undefined : pullFrom || me); // Sacred Flame: no benefit from cover
      if (sp.flee) fleeWhispers(ctx, c, r.failedAll); // Dissonant Whispers: its reaction goes on running away
      return { data: r.data, hold: { ...hold0, targets: r.failed } };
    }
    case 'area': {
      const at = sp.origin === 'self' && sp.shape === 'circle' ? ([me.x, me.y] as [number, number]) : aimPoint(me, a);
      if (!at) return refuse('err.aim');
      if (sp.origin === 'point') {
        const d = pointFt(s, me, at);
        if (d > (sp.range || 0)) return refuse('err.tooFarFor', { d, what: nm, ft: sp.range || 0 });
      }
      if (sp.zone && again) {
        // Moonbeam, Flaming Sphere: move the zone (and ram); no slot
        const moved = zoneShift(ctx, c, me, activeOf(c, key)!, at);
        if (isRefusal(moved)) return moved;
        cast(undefined, at);
        ctx.log('act', msg('log.zoneMoved', { _sp: spKey(key) }), { who });
        return { data: { moved: at, hit: moved }, hold: none };
      }
      if (sp.zone && !sp.zone.on.includes('cast')) {
        // it appears and acts later (entering, a turn start or end inside)
        cast(undefined, at);
        ctx.log('act', msg('log.zoneUp', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { zone: at }, hold: { targets: [], at } };
      }
      const size = sp.size! + Math.max(0, slot - sp.lvl) * (sp.up?.size || 0); // Confusion: +5 ft a level
      // walls stop the spell: only creatures with a clear line to its point of origin (the aimed square, or the caster)
      const from = sp.origin === 'point' ? { x: at[0], y: at[1], size: 1 } : me;
      let inside = bodies(s).filter(b => !has(b.c, 'dead') && inArea(s, sp.shape!, size, sp.origin!, me, at, b.t, sp.width) && (!sp.foes || hostile(c, b.c)) && boxesSee(scene(s), from, b.t));
      const off = inside.filter(b => unaffected(ctx, sp, b.c) || (sp.pool && sp.cond === 'asleep' && sleepless(ctx, b.c))); // Calm Emotions: humanoids; Sleep: not undead or the charm-immune
      if (off.length) {
        ctx.log('act', msg('log.unaffected', { _sp: spKey(key), names: off.map(b => name(b.c)).join(', ') }), { who });
        inside = inside.filter(b => !off.includes(b));
      }
      if (sp.foes && sp.count) inside = inside.slice(0, n); // Slow: up to six of the caster's choice
      cast(undefined, at);
      if (!inside.length) {
        ctx.log('act', msg('log.spNobody', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { targets: [] }, hold: { targets: [], at } };
      }
      if (sp.pool) {
        // Sleep, Color Spray: rolled hit points worth of creatures, the weakest first
        let pool = rollEv(ctx, who, `${nm} (HP)`, dmg).total;
        const hits: Hit[] = [];
        for (const b of inside.filter(b => !isOut(b.c)).sort((x, y) => x.c.sheet.hp.cur - y.c.sheet.hp.cur)) {
          if (b.c.sheet.hp.cur > pool) break;
          pool -= b.c.sheet.hp.cur;
          hits.push({ char: b.c.id, damage: 0, cond: sp.cond });
        }
        const names = hits.map(h => name(s.characters[h.char]));
        ctx.log('act', names.length ? msg('log.spPool', { _sp: spKey(key), ...lineUp, _cond: conds.map(x => `cond.${x}`).join(','), names: names.join(', ') }) : msg('log.spPoolNone', { _sp: spKey(key), ...lineUp }), { who });
        settle(ctx, `${who}: ${nm}`, hits);
        return { data: { affected: names }, hold: { targets: hits.map(h => h.char) } };
      }
      const rolled = dmg ? Math.max(0, rollEv(ctx, who, `${nm} damage`, mainOf(dmg)).total) : 0;
      if (!sp.save) {
        // no save (Cloud of Daggers, Hunger of Hadar): everyone inside takes it
        settle(ctx, `${who}: ${nm}`, inside.map(b => ({ char: b.c.id, damage: rolled, type: sp.type, cond: sp.cond, spell: true })));
        return { data: { affected: inside.map(b => name(b.c)), damage: rolled }, hold: { targets: conds.length ? inside.map(b => b.c.id) : [], at } };
      }
      const r = saves(ctx, c, key, sp, inside.map(b => b.c), rolled, st.spellDc, slot, splitRoll(), undefined, from); // cover from the point of origin
      return { data: r.data, hold: { targets: r.failed, at } };
    }
    case 'auto': {
      // Magic Missile: one dart per pick (repeats allowed; the last pick gets the rest), one damage roll
      if (!targets.length) return refuse('err.pickTarget');
      const far = inRange(targets);
      if (far) return far;
      const ok = living(ctx, targets);
      if (isRefusal(ok)) return ok;
      const walled = ok.find(x => sealed(c, x));
      if (walled) return refuse('err.inSphere', { name: name(has(c, 'sphered') ? c : walled) }); // Otiluke's Resilient Sphere
      const globed = ok.find(x => globeBlocks(ctx, c, x, slot));
      if (globed) return refuse('err.globe', { name: name(globed) }); // Globe of Invulnerability
      const cold = sp.metal ? ok.find(x => !metalOf(x)) : undefined; // Heat Metal: a metal weapon or armor
      if (cold) return refuse('err.noMetal', { name: name(cold) });
      const darts = Array.from({ length: n }, (_, i) => targets[Math.min(i, targets.length - 1)]);
      const each = rollEv(ctx, who, n > 1 ? `${nm} (each dart)` : nm, dmg).total;
      const per = new Map<Id, number>();
      // Shield stops Magic Missile: creatures that can cast it do so at once; a player is asked first (the darts wait)
      for (const tc of new Set(darts.map(t => charOfToken(s, t.id)!))) {
        if (key !== 'magic missile' || has(tc, 'shield') || tc.ask || !canReact(ctx, tc, 'shield')) continue;
        if (!asks(ctx, tc)) castReaction(ctx, tc, 'shield', []);
        else if (!a.asked) {
          tc.ask = { id: newId('r'), spell: 'shield', by: c.id, byName: name(c), missile: { key, targets: targets.map(t => t.id), slot } };
          ctx.log('act', msg('log.reactWait', { name: name(tc), _sp: spKey('shield') }));
          return { data: { waiting: 'shield' }, hold: none };
        }
      }
      for (const t of darts) {
        const tc = charOfToken(s, t.id)!;
        if (key === 'magic missile' && has(tc, 'shield')) continue;
        per.set(tc.id, (per.get(tc.id) || 0) + each);
        cast(t);
      }
      ctx.log('act', msg('log.spDarts', { _sp: spKey(key), ...lineUp, hits: [...per].map(([id, d]) => `${name(s.characters[id])} ${d}`).join(', '), type: String(sp.type) }), { who });
      settle(ctx, `${who}: ${nm}`, [...per].map(([char, d]) => ({ char, damage: d, type: sp.type, by: c.id, spell: true })));
      if (sp.metal) for (const id of per.keys()) heatAfter(ctx, c, s.characters[id]);
      return { data: { damage: Object.fromEntries([...per].map(([id, d]) => [name(s.characters[id]), d])) }, hold: { targets: [], on: darts[0].id } };
    }
    case 'heal': {
      if (sp.noFirst && !again) {
        cast();
        ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { ready: nm }, hold: none };
      }
      if (sp.special === 'revivify') {
        const t = targets[0];
        const tc = t && charOfToken(s, t.id);
        if (!t || !tc) return refuse('err.pickTarget');
        const far = inRange([t]);
        if (far) return far;
        if (!has(tc, 'dead')) return refuse('err.notDead', { name: name(tc) });
        if (tc.resources?.dust && key !== 'true resurrection') return refuse('err.dust', { name: name(tc) }); // disintegrated
        const late = !!tc.resources?.staleDead || (!!s.combat && s.combat.round - (tc.resources?.deadAt ?? s.combat.round) > 10);
        if (key === 'revivify' && late) return refuse('err.tooLongDead', { name: name(tc) }); // Revivify: within a minute
        cast(t);
        if (key === 'raise dead' || key === 'resurrection') {
          (tc.resources ??= {}).raised = 4; // -4 to attacks, saves and checks, one less each long rest
          addCond(tc, 'raised');
        }
        if (tc.resources?.dust) delete tc.resources.dust; // True Resurrection: a new body
        tc.sheet.hp.cur = /resurrection/.test(key) ? tc.sheet.hp.max : 1; // Resurrection, True Resurrection: all its hit points
        tc.deathSaves = undefined;
        dropConds(tc, x => x === 'dead' || x === 'down' || x === 'stable');
        ctx.log('act', msg('log.revive', { name: name(tc) }), { who });
        return { data: { revived: name(tc) }, hold: none };
      }
      const list = targets.length ? unique() : [me];
      const far = inRange(list.filter(t => t !== me)) || spread(list);
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x)) return refuse('err.notCreature');
      const dead = chars.find(x => has(x!, 'dead'));
      if (dead) return refuse('err.isDead', { name: name(dead) });
      const bonus = sp.noMod ? 0 : st.castMod + (st.life ? 2 + slot : 0);
      const amount = Math.max(1, rollEv(ctx, who, `${nm} -> ${chars.map(x => name(x!)).join(', ')}`, `${dmg}${bonus ? signed(bonus) : ''}`).total);
      const most = (chars as Character[]).some(x => has(x, 'hopeful')) ? Math.max(1, rollEv(ctx, who, `${nm} (Beacon of Hope)`, `${maxDice(dmg)}${bonus ? signed(bonus) : ''}`).total) : amount;
      list.forEach(t => cast(t));
      let pool = amount; // Mass Heal: one amount shared out in the order picked
      for (const x of chars as Character[]) {
        if (sp.living && (/undead|construct/.test(typeOf(s, x)))) continue; // Prayer of Healing, Mass Heal: not undead or constructs
        if (sp.pool) pool -= pool > 0 ? heal(ctx, x, pool, nm) : 0;
        else heal(ctx, x, has(x, 'hopeful') ? most : amount, nm); // Beacon of Hope: the most the dice can give
        for (const cond of sp.cures || []) {
          if (!has(x, cond)) continue;
          dropConds(x, y => y === cond);
          release(ctx, x, cond);
          ctx.log('act', msg('log.spCured', { name: name(x), _cond: `cond.${cond}` }));
        }
      }
      return { data: { targets: chars.map(x => name(x!)), healed: amount }, hold: none };
    }
    case 'buff': {
      const list = sp.range === 0 || !targets.length ? [me] : unique();
      const far = inRange(list.filter(t => t !== me));
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x)) return refuse('err.notCreature');
      if (key === 'spare the dying' && !chars.every(x => has(x!, 'down'))) return refuse('err.spareTheDying');
      const extra = sp.lvl ? Math.max(0, slot - sp.lvl) : 0;
      const hp = sp.maxHp ? sp.maxHp + extra * (sp.up?.hp || 0) : 0;
      list.forEach(t => cast(t));
      const self = chars.length === 1 && chars[0] === c;
      ctx.log('act', self ? msg('log.spSelf', { _sp: spKey(key), ...lineUp }) : msg('log.spOn', { _sp: spKey(key), ...lineUp, targets: chars.map(x => name(x!)).join(', ') }), { who });
      for (const x of chars as Character[]) {
        for (const cond of conds) addCond(x, cond, ctx); // immunities and auras apply (logged)
        for (const cond of sp.cures || []) {
          const lvl = x.conditions.find(y => y.startsWith(`${cond}:`)); // exhaustion:N goes down one level
          if (lvl) {
            const n = Number(lvl.split(':')[1]) - 1;
            x.conditions = x.conditions.map(y => (y === lvl ? `${cond}:${n}` : y)).filter(y => y !== `${cond}:0`);
            ctx.log('act', msg('log.spCured', { name: name(x), _cond: `cond.${cond}` }));
            continue;
          }
          if (!has(x, cond)) continue;
          dropConds(x, y => y === cond);
          release(ctx, x, cond);
          ctx.log('act', msg('log.spCured', { name: name(x), _cond: `cond.${cond}` }));
        }
        if (hp) {
          x.sheet.hp.max += hp;
          x.sheet.hp.cur += hp;
          ctx.log('act', msg('log.spMaxHp', { name: name(x), n: hp }));
        }
        const pt = a.pick ? sp.pickTemp?.[a.pick] : undefined; // Enhance Ability, Bear's Endurance: 2d6 temporary HP
        if (pt) {
          const t = rollEv(ctx, who, `${nm} (temp HP)`, pt).total;
          x.sheet.hp.temp = Math.max(x.sheet.hp.temp, t);
          ctx.log('act', msg('log.spTemp', { name: name(x), n: t }));
        }
        if (sp.temp) {
          const t = rollEv(ctx, who, `${nm} (temp HP)`, sp.temp).total + extra * (sp.up?.temp || 0);
          x.sheet.hp.temp = Math.max(x.sheet.hp.temp, t);
          ctx.log('act', msg('log.spTemp', { name: name(x), n: t }));
        }
      }
      return { data: { targets: chars.map(x => name(x!)) }, hold: { targets: (conds.length && key !== 'spare the dying') || hp ? chars.map(x => x!.id) : [], hp } };
    }
    case 'mark': {
      let on = '*';
      if (!sp.self) {
        const t = targets[0];
        if (!t) return refuse('err.pickTarget');
        const ok = living(ctx, [t]);
        if (isRefusal(ok)) return ok;
        const far = tooFar(ctx, me, t, sp.range || 90, nm);
        if (far) return far;
        on = t.id;
      }
      const cond = `mark:${key}:${on}`;
      dropConds(c, x => x.startsWith(`mark:${key}:`));
      c.conditions.push(cond);
      const t = on === '*' ? undefined : tokenOf(s, on);
      cast(t);
      if (moveMark) {
        activeOf(c, key)!.self = [cond];
        ctx.log('act', msg('log.spMoveMark', { _sp: spKey(key), target: nameOfTok(ctx, t!) }), { who });
      } else ctx.log('act', t ? msg('log.spOn', { _sp: spKey(key), ...lineUp, targets: nameOfTok(ctx, t) }) : msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
      return { data: { mark: nm, on: t ? nameOfTok(ctx, t) : name(c) }, hold: { targets: [], self: [cond] } };
    }
    case 'move': {
      const at = aimPoint(me, a);
      if (!at) return refuse('err.pickSquare');
      const d = pointFt(s, me, at);
      if (d > (sp.range || 0)) return refuse('err.tooFarFor', { d, what: nm, ft: sp.range || 0 });
      if (!freeAt(s, at[0], at[1], me.size, me.id)) return refuse('err.squareTaken');
      if (!sp.passenger && !boxesSee(scene(s), me, { x: at[0], y: at[1], size: me.size })) return refuse('err.noSightSquare'); // Misty Step: a space you can see (Dimension Door: one you describe)
      // Dimension Door: one willing creature within 5 ft comes along (the pick, or a target token)
      let rider: Token | undefined;
      if (sp.passenger) {
        const said = a.pick && a.pick !== 'alone' ? bodies(s).find(b => b.c.id === a.pick || b.t.id === a.pick || name(b.c).toLowerCase() === String(a.pick).toLowerCase())?.t : targets.find(t => t.id !== me.id);
        if (said) {
          const rc = charOfToken(s, said.id)!;
          if (gap(s, me, said) > adjFt(s)) return refuse('err.passengerFar', { name: name(rc) });
          if (hostile(c, rc) || INCAP.some(k => has(rc, k))) return refuse('err.passengerHostile', { name: name(rc) });
          rider = said;
        }
      }
      ctx.emit({ type: 'fx', fx: key, from: me.id, at });
      Object.assign(me, { x: at[0], y: at[1] }); // a teleport: no walk, no movement used
      ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
      if (rider) {
        const spot = landNear(ctx, me, rider);
        if (spot) {
          ctx.emit({ type: 'fx', fx: key, from: rider.id, at: spot });
          Object.assign(rider, { x: spot[0], y: spot[1] });
          ctx.log('act', msg('log.passenger', { name: nameOfTok(ctx, rider) }));
        }
      }
      return { data: { at, ...(rider ? { passenger: nameOfTok(ctx, rider) } : {}) }, hold: none };
    }
    default: {
      if (sp.special === 'dispel') return dispel(ctx, c, me, key, sp, slot, targets);
      if (sp.quiver && again) return quiver(ctx, c, me, targets);
      if (sp.knock) {
        // the nearest locked door within range opens
        const sc = scene(s), d = (sc.doors || []).filter(x => x.locked && doorGap(sc, x, me) <= (sp.range || 60)).sort((a, b) => doorGap(sc, a, me) - doorGap(sc, b, me))[0];
        if (!d) return refuse('err.noLockedDoor');
        Object.assign(d, { locked: false, open: true, known: true });
        cast();
        ctx.log('act', msg('log.knock', { _sp: spKey(key) }), { who });
        return { data: { opened: d.id }, hold: none };
      }
      if (sp.control === 'summon') return summon(ctx, c, me, key, sp, slot, a); // Conjure Animals, Find Familiar, Animate Dead...
      if (sp.item) {
        // Goodberry: the berries go into the caster's pack (one line, counted)
        const inv = c.sheet.inventory, i = inv.findIndex(l => parseLine(l).name.toLowerCase() === sp.item!.name.toLowerCase());
        const n = sp.item.n + (i >= 0 ? parseLine(inv[i]).n : 0);
        if (i >= 0) inv[i] = lineOf(sp.item.name, n);
        else inv.push(lineOf(sp.item.name, n));
        cast();
        ctx.log('act', msg('log.items', { n: sp.item.n, item: sp.item.name }), { who });
        return { data: { made: sp.item.n, item: sp.item.name }, hold: none };
      }
      if (sp.quiver) {
        cast();
        ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { ready: nm }, hold: none };
      }
      cast(targets[0]);
      ctx.log('act', msg('log.spNarrate', { _sp: spKey(key), ...lineUp, _text: `${spKey(key)}.text` }), { who });
      return { data: { cast: nm, narrate: true }, hold: none };
    }
  }
}

/** Saving throws against one damage roll: failed = full damage and the conditions, saved = half or none. */
/** `origin`: where the effect comes from (an area's point of origin, the caster): walls and creatures between it and
 *  the target give cover, +2 (half) or +5 (three-quarters) to DEX saves (PHB, as for attacks: core.ts coverAc). */
export function saves(ctx: Ctx, c: Character, key: string, sp: SpellDef, chars: Character[], rolled: number, dc: number, slot = sp.lvl, split?: { n: number; type: string }, pullFrom?: Token, origin?: { x: number; y: number; size: number }) {
  const s0 = ctx.state;
  const coverFor = (x: Character) => {
    const tt = origin && sp.save === 'dex' ? tokenOfChar(s0, x.id) : undefined;
    if (!tt) return 0;
    const others = bodies(s0).filter(b => b.c.id !== c.id && b.c.id !== x.id && !has(b.c, 'dead')).map(b => b.t);
    return coverOf(scene(s0), origin!, tt, others);
  };
  const hits: Hit[] = [];
  const out: Record<string, string> = {};
  const failed: Id[] = []; // failed and caught by its condition
  const failedAll: Id[] = [];
  const pushes: Id[] = []; // Thunderwave: pushed away on a failed save
  const spared = classHooks.spare({ ctx, c, key, slot, chars }); // Sculpt Spells: they succeed without a roll
  const globed = chars.filter(x => globeBlocks(ctx, c, x, slot)); // Globe of Invulnerability: the spell stops at the barrier
  if (globed.length) ctx.log('act', msg('log.globe', { _sp: spKey(key), names: globed.map(name).join(', ') }), { who: name(c) });
  for (const x of chars) {
    if (globed.includes(x)) {
      out[name(x)] = 'unaffected';
      continue;
    }
    if (sealed(c, x)) {
      // Otiluke's Resilient Sphere: nothing passes in or out; Disintegrate destroys the sphere instead
      if (sp.dust) for (const y of Object.values(ctx.state.characters)) for (const e of [...(y.effects || [])]) if (e.spell === "otiluke's resilient sphere" && e.targets.includes(x.id)) freeTarget(ctx, y, e, x.id);
      out[name(x)] = 'unaffected';
      continue;
    }
    if (!sp.save || (sp.willing && !hostile(c, x))) {
      // no save on the cast (Otto's Irresistible Dance), or a willing creature (Levitate on an ally): it simply happens
      hits.push({ char: x.id, damage: sp.slay ? x.sheet.hp.cur + x.sheet.hp.temp : rolled, type: sp.type, cond: sp.cond, by: c.id }); // Power Word Kill: all of it
      out[name(x)] = 'failed';
      failedAll.push(x.id);
      if (sp.cond) failed.push(x.id);
      continue;
    }
    if (spared.has(x.id)) {
      const dmg = spared.get(x.id) || !sp.half ? 0 : Math.floor(rolled / 2);
      if (dmg) hits.push({ char: x.id, damage: dmg, type: sp.type, by: c.id });
      out[name(x)] = 'saved';
      continue;
    }
    const fighting = sp.fightAdv && !!ctx.state.combat && hostile(c, x); // Charm Person: advantage while you fight it
    const circle = has(x, 'circle of power'); // advantage against spells, and a save takes no damage
    const cover = coverFor(x);
    const sv = saveRoll(ctx, x, sp.save!, sp.cond?.split(','), dc, (fighting ? 1 : 0) + (circle ? 1 : 0), { spell: key, by: c.id, ...(cover ? { cover } : {}) });
    const ok = sv >= dc;
    const dmg = classHooks.saveDamage({ ctx, c: x, ab: sp.save!, saved: ok, half: !!sp.half, rolled, amount: ok ? (sp.half && !circle ? Math.floor(rolled / 2) : 0) : rolled }); // Evasion
    const dealt = sp.noKill ? Math.min(dmg, Math.max(0, x.sheet.hp.cur + x.sheet.hp.temp - 1)) : dmg; // Harm leaves 1 HP
    hits.push({ char: x.id, damage: dealt, type: sp.type, cond: !ok && sp.cond ? sp.cond : undefined, by: c.id, ...(!ok && sp.cond && sp.timed ? { timed: timedOf(sp, c.id, x.id) } : {}), ...(split ? { parts: [{ damage: ok ? (sp.half ? Math.floor(split.n / 2) : 0) : split.n, type: split.type }] } : {}) });
    if (!ok && sp.push) pushes.push(x.id);
    out[name(x)] = ok ? 'saved' : 'failed';
    if (!ok) failedAll.push(x.id);
    if (!ok && sp.cond && !sp.timed) failed.push(x.id);
    ctx.log('roll', msg('log.spSave', { _sp: spKey(key), target: name(x), sv, dc, dmg: dealt, type: sp.type ? ' ' + sp.type : '', _ab: `ab.${sp.save}`, _res: ok ? 'frag.saved' : 'frag.failed', _dmg: dealt ? 'frag.saveDmg' : '' }), { who: name(c) });
  }
  for (const h of hits) h.spell = true; // spell damage, also at a turn start (Spirit Guardians): Aura of Warding
  const before = new Map(chars.map(x => [x.id, x.sheet.hp.cur]));
  settle(ctx, `${name(c)}: ${title(key)}`, hits);
  for (const x of chars) {
    const lost = (before.get(x.id) || 0) - x.sheet.hp.cur;
    if ((sp.dust || sp.slay) && x.sheet.hp.cur <= 0 && !has(x, 'dead') && lost > 0) {
      setDead(ctx, x); // Disintegrate: dust, a PC too; Power Word Kill: dead
      if (sp.dust) (x.resources ??= {}).dust = 1;
    }
    if (sp.drainMax && lost > 0) {
      x.sheet.hp.max = Math.max(1, x.sheet.hp.max - lost); // Harm: the maximum drops too, for an hour
      (x.resources ??= {}).harm = (x.resources.harm || 0) + lost;
    }
  }
  const from = pullFrom || tokenOfChar(ctx.state, c.id); // Grasping Vine pulls toward the vine
  if (from && sp.push) for (const id of pushes) { const t = tokenOfChar(ctx.state, id); if (t && !has(ctx.state.characters[id], 'dead')) push(ctx, from, t, sp.push); }
  return { data: { saves: out, damage: rolled }, failed, failedAll };
}

/** Dispel Magic on a creature: spells on it of the slot's level or lower end; higher ones need a check. */
function dispel(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[]): Resolved {
  const s = ctx.state;
  const t = targets[0];
  const tc = t && charOfToken(s, t.id);
  if (!t || !tc) return refuse('err.pickTarget');
  const far = tooFar(ctx, me, t, sp.range || 120, title(key));
  if (far) return far;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: t.id });
  ctx.emit({ type: 'fx', fx: key, from: me.id, to: t.id });
  const ended: string[] = [];
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.targets.includes(tc.id) && !(x.id === tc.id && e.self?.length)) continue;
      if (e.slot > slot) {
        const dc = 10 + e.slot;
        // a spellcasting ability check: class roll hooks apply (Improved Abjuration, Jack of All Trades)
        const m = rollMods(ctx, c, 'check', statsOf(c).castAb || 'int');
        const total = rollEv(ctx, name(c), `Dispel ${title(e.spell)} (DC ${dc})`, `1d20${signed(statsOf(c).castMod)}${m.bonus}`, { adv: m.adv }).total;
        if (total < dc) {
          ctx.log('roll', msg('log.dispelFail', { _sp: spKey(e.spell), total, dc }), { who: name(c) });
          continue;
        }
      }
      endEffect(ctx, x, e, true);
      ended.push(e.spell);
    }
  }
  ctx.log('act', ended.length ? msg('log.dispel', { _spells: ended.map(spKey).join(','), name: name(tc) }) : msg('log.dispelNone', { name: name(tc) }), { who: name(c) });
  return { data: { ended: ended.map(title) }, hold: { targets: [] } };
}


/* ------------------------------------------------- conditions over time */

/** When a `timed` spell condition ends: the caster's next turn start/end, or the target's own. */
function timedOf(sp: SpellDef, caster: Id, target: Id): NonNullable<Hit['timed']> {
  const w = sp.timed!;
  return w === 'start' || w === 'end' ? { end: w, of: caster } : { end: w === 'tstart' ? 'start' : 'end', of: target };
}
const NO_REACTION = ['shocked', 'staggered', 'slowed'];

spellHooks.timed = (ctx, c, cond, t) => {
  (c.timed ??= []).push({ cond, end: t.end, of: t.of, set: stamp(ctx.state) });
};

/** Timed conditions that end now (`id`'s turn starts or ends; not on the turn they came). */
function expireTimed(ctx: Ctx, id: Id, when: 'start' | 'end') {
  const now = stamp(ctx.state);
  for (const c of Object.values(ctx.state.characters)) {
    if (!c.timed?.length) continue;
    const gone = c.timed.filter(t => t.of === id && t.end === when && t.set !== now);
    if (!gone.length) continue;
    c.timed = c.timed.filter(t => !gone.includes(t));
    for (const t of gone) if (!c.timed.some(x => x.cond === t.cond) && !condHeld(ctx, c.id, t.cond)) dropConds(c, y => y === t.cond);
    if (!c.timed.length) c.timed = undefined;
  }
}

/** No reactions (Shocking Grasp, Arms of Hadar, Staggering Smite, Slow): the reaction goes at once. */
const condHook = spellHooks.cond;
spellHooks.cond = (ctx, c, cond) => {
  condHook?.(ctx, c, cond);
  const eco = ctx.state.combat?.economy[c.id];
  if (eco && NO_REACTION.includes(cond)) eco.reaction = false;
};

/** Walks: the zones (zones.ts) first, then Booming Blade's thunder on a creature walking away (spells-xge.ts). */
const movedHook = spellHooks.moved;
spellHooks.moved = (ctx, t, path, willing) => {
  movedHook?.(ctx, t, path, willing);
  boomingMoved(ctx, t, path, willing);
  boltCheck(ctx);
};

/** Witch Bolt ends once its target is out of range, behind total cover, down or gone (PHB). */
function boltCheck(ctx: Ctx) {
  const s = ctx.state;
  for (const c of Object.values(s.characters)) {
    for (const e of [...(c.effects || [])]) {
      const sp = SPELLS[e.spell];
      if (!sp?.repeatDmg) continue;
      const me = tokenOfChar(s, c.id), t = e.on ? tokenOf(s, e.on) : undefined, tc = t && charOfToken(s, t.id);
      if (!me || !t || !tc || isOut(tc) || gap(s, me, t) > (sp.range || 30) || !boxesSee(scene(s), me, t)) endEffect(ctx, c, e);
    }
  }
}

/** Invisibility ends when the creature attacks or casts a spell, and stays ended (Greater Invisibility doesn't). */
export function reveal(ctx: Ctx, c: Character) {
  if (!has(c, 'invisible')) return;
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of x.effects || []) {
      if (e.spell === 'greater invisibility' || !e.conds?.includes('invisible') && !e.self?.includes('invisible')) continue;
      if (e.targets.includes(c.id) && e.conds?.includes('invisible')) e.targets = e.targets.filter(id => id !== c.id);
      if (x.id === c.id && e.self?.includes('invisible')) e.self = e.self.filter(k => k !== 'invisible'); // Mislead: the double lasts
    }
  }
  if (!condHeld(ctx, c.id, 'invisible')) dropConds(c, k => k === 'invisible');
}
spellHooks.reveal = reveal;

/** Before an attack roll: Sanctuary (the attacker saves WIS or loses the attack; the warded one attacking ends it)
 *  and Mirror Image (a d20 sends the attack at a duplicate: AC 10 + DEX, destroyed on a hit). */
spellHooks.block = (ctx, att, atok, tgt, ttok, a) => {
  const s = ctx.state;
  if ((a.melee && (reachBlock(att, tgt) || shellBlocks(ctx, att, tgt))) || sealed(att, tgt)) {
    ctx.log('act', msg('log.outOfReach', { name: name(att), target: name(tgt) }));
    return true;
  }
  // Cube of Force (server/rules/item-powers.ts): face 2 stops weapons and other objects, 4 spells, 5 everything,
  // from outside the 15 ft cube (shortcut: everyone not next to its holder is outside)
  const face = Number(tgt.conditions.find(k => k.startsWith('cube:'))?.slice(5)) || 0;
  if (face && gap(s, atok, ttok) > adjFt(s) && (face === 5 || (face === 2 && !a.spell) || (face === 4 && a.spell))) {
    ctx.log('act', msg('pw.cubeStops', { name: name(att), target: name(tgt) }));
    return true;
  }
  if (has(att, 'sanctuary') && hostile(att, tgt)) {
    for (const x of Object.values(s.characters)) for (const e of [...(x.effects || [])]) if (e.spell === 'sanctuary' && e.targets.includes(att.id)) endEffect(ctx, x, e);
  }
  if (has(tgt, 'sanctuary') && hostile(att, tgt)) {
    const x = Object.values(s.characters).find(y => y.effects?.some(e => e.spell === 'sanctuary' && e.targets.includes(tgt.id)));
    const dc = x ? statsOf(x).spellDc : 13;
    const sv = saveRoll(ctx, att, 'wis', undefined, dc, 0, { spell: 'sanctuary', by: x?.id });
    ctx.log('roll', msg('log.repeatSave', { name: name(att), _sp: spKey('sanctuary'), sv, dc, _ab: 'ab.wis', _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(att) });
    if (sv < dc) {
      ctx.log('act', msg('log.attackLost', { name: name(att), target: name(tgt) }));
      return true;
    }
  }
  const left = 3 - (tgt.resources?.mirror || 0);
  if (has(tgt, 'mirror image') && left > 0 && !has(att, 'true seeing')) { // True Seeing sees through the illusions
    const d = rollEv(ctx, name(tgt), 'Mirror Image', '1d20').total;
    if (d >= (left === 3 ? 6 : left === 2 ? 8 : 11)) {
      const ac = 10 + Math.floor((tgt.sheet.abilities.dex - 10) / 2);
      const r = rollEv(ctx, name(att), `${a.name} -> duplicate`, `1d20${signed(a.bonus)}`).total;
      if (r >= ac) {
        (tgt.resources ??= {}).mirror = (tgt.resources.mirror || 0) + 1;
        if (left === 1) for (const e of [...(tgt.effects || [])]) if (e.spell === 'mirror image') endEffect(ctx, tgt, e);
      }
      ctx.log('act', msg(r >= ac ? 'log.mirrorGone' : 'log.mirrorMiss', { name: name(tgt) }));
      return true;
    }
  }
  return false;
};

/** A condition cured by a spell (Lesser Restoration): the spell holding it lets the creature go. */
function release(ctx: Ctx, c: Character, cond: string) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.targets.includes(c.id) || !e.conds?.includes(cond)) continue;
      freeTarget(ctx, x, e, c.id);
    }
  }
}

/** Does the caster see this creature (Fear: the repeat save only comes out of its sight)? */
function seesIt(ctx: Ctx, c: Character, caster: Character) {
  const a = tokenOfChar(ctx.state, caster.id), b = tokenOfChar(ctx.state, c.id);
  return !!a && !!b && boxesSee(scene(ctx.state), a, b);
}

/** Damage breaks some spells: Hypnotic Pattern ends for that creature; Dominate Person, Tasha's Hideous Laughter
 *  (with advantage) give a new save; Warding Bond hands the same damage to its caster. */
function brokenByDamage(ctx: Ctx, c: Character, n: number) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (SPELLS[e.spell]?.control === 'polymorph' && e.targets.includes(c.id) && !c.form) {
        freeTarget(ctx, x, e, c.id); // the beast dropped to 0 HP: back in its own body, the spell is over for it
        continue;
      }
      const sp = SPELLS[e.spell];
      const calm = e.spell === 'calm emotions' && e.pick === 'indifferent'; // being harmed ends the indifference
      if ((!sp?.broken && !calm) || !e.targets.includes(c.id)) continue;
      let free = sp.broken === 'damage' || calm;
      if (!free) {
        const dc = e.save?.dc ?? statsOf(x).spellDc, ab = sp.save || 'wis';
        const from = { spell: e.spell, by: x.id };
        const sv = sp.broken === 'adv' ? Math.max(saveRoll(ctx, c, ab, e.conds, dc, 0, from), saveRoll(ctx, c, ab, e.conds, dc, 0, from)) : saveRoll(ctx, c, ab, e.conds, dc, 0, from);
        free = sv >= dc;
        ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(e.spell), sv, dc, _ab: `ab.${ab}`, _res: free ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      }
      if (!free) continue;
      freeTarget(ctx, x, e, c.id);
    }
  }
  // Warding Bond: the caster takes the same damage (not when it is the caster itself, nor beyond 60 ft)
  const wb = has(c, 'warding bond') ? Object.values(ctx.state.characters).find(x => x.id !== c.id && x.effects?.some(e => e.spell === 'warding bond' && e.targets.includes(c.id))) : undefined;
  const a = wb && tokenOfChar(ctx.state, wb.id), b = tokenOfChar(ctx.state, c.id);
  if (wb && a && b && !isOut(wb) && gap(ctx.state, a, b) <= 60) {
    ctx.log('act', msg('log.wardShare', { name: name(wb), n }));
    damage(ctx, wb, n, { type: undefined });
  }
}

/** A spell with a chosen option, for this cast: the damage type (Chromatic Orb), the condition (Enlarge/Reduce,
 *  Eyebite, Blindness/Deafness) or what it cures (Lesser Restoration). */
function picked(sp0: SpellDef, pick: string): SpellDef {
  let sp = sp0;
  if (sp.split?.type === 'pick') sp = { ...sp, split: { ...sp.split, type: pick } }; // Destructive Wave: radiant or necrotic
  if (sp.pickAs === 'type') return { ...sp, type: pick };
  if (sp.pickAs === 'cond') return { ...sp, cond: sp.pickCond?.[pick] ?? pick };
  if (sp.pickAs === 'cures') return { ...sp, cures: [pick] };
  return sp;
}

/** Pushes (or with negative feet pulls) a creature in a straight line, square by square until something is in the way. */
export function push(ctx: Ctx, from: Token, t: Token, ft: number) {
  const s = ctx.state, n = Math.round(Math.abs(ft) / ftPer(s));
  const dx = t.x + t.size / 2 - (from.x + from.size / 2), dy = t.y + t.size / 2 - (from.y + from.size / 2), l = Math.hypot(dx, dy);
  if (!l || !n) return;
  const ux = (dx / l) * Math.sign(ft), uy = (dy / l) * Math.sign(ft);
  let to: [number, number] = [t.x, t.y];
  for (let i = 1; i <= n; i++) {
    const q: [number, number] = [Math.round(t.x + ux * i), Math.round(t.y + uy * i)];
    if (!freeAt(s, q[0], q[1], t.size, t.id)) break;
    if (ft < 0 && gap(s, from, { x: q[0], y: q[1], size: t.size }) < adjFt(s)) break;
    to = q;
    if (ft < 0 && gap(s, from, { x: q[0], y: q[1], size: t.size }) <= adjFt(s)) break; // pulled up next to the caster
  }
  if (to[0] !== t.x || to[1] !== t.y) forced(ctx, t, to[0], to[1]);
}

/** Swift Quiver: two attacks with a ranged weapon (no ammunition used). */
function quiver(ctx: Ctx, c: Character, me: Token, targets: Token[]): Resolved {
  const i = weaponsOf(c).findIndex(w => weaponInfo(w).reach === 0 && !!weaponInfo(w).range);
  const t = targets[0];
  if (i < 0) {
    // no ranged weapon on the sheet: the DM narrates the arrows
    ctx.log('act', msg('log.spNarrate', { _sp: spKey('swift quiver'), _up: '', _text: 'sp.swift quiver.text' }), { who: name(c) });
    return { data: { narrate: true }, hold: { targets: [] } };
  }
  if (!t) return refuse('err.pickTarget');
  const out: unknown[] = [];
  for (let k = 0; k < 2; k++) {
    const tc = charOfToken(ctx.state, (targets[k] || t).id);
    if (!tc || has(tc, 'dead')) break;
    const r = weaponAttack(ctx, c, me, weaponsOf(c)[i], targets[k] || t);
    if (isRefusal(r)) return k ? { data: { attacks: out }, hold: { targets: [] } } : r;
    out.push((r as { data?: unknown })?.data);
  }
  return { data: { attacks: out }, hold: { targets: [] } };
}

/** Witch Bolt's later turns: 1d12 lightning to the same creature, no attack roll (it ends beyond its range). */
function witchBolt(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, nm: string): Resolved {
  const e = activeOf(c, key)!;
  const t = e.on ? tokenOf(ctx.state, e.on) : undefined;
  const tc = t && charOfToken(ctx.state, t.id);
  if (!t || !tc || isOut(tc) || gap(ctx.state, me, t) > (sp.range || 30)) {
    endEffect(ctx, c, e);
    return refuse('err.boltGone');
  }
  ctx.emit({ type: 'fx', fx: key, from: me.id, to: t.id });
  const n = Math.max(0, rollEv(ctx, name(c), `${nm} damage`, sp.repeatDmg!).total);
  settle(ctx, `${name(c)}: ${nm} -> ${name(tc)}`, [{ char: tc.id, damage: n, type: sp.type, by: c.id, spell: true }]);
  return { data: { target: name(tc), damage: n }, hold: { targets: [] } };
}

/** A smite's rider once its hit is in: a save against a condition, a push, burning, banishment, a burst. */
spellHooks.rider = (ctx, h) => {
  const s = ctx.state, att = h.by ? s.characters[h.by] : undefined, tc = s.characters[h.char], sp = SPELLS[h.rider!.spell], o = sp?.onHit;
  if (!att || !tc || !o) return;
  const dc = statsOf(att).spellDc, key = h.rider!.spell, who = name(att);
  const e = activeOf(att, key);
  const ttok = tokenOfChar(s, tc.id), atok = tokenOfChar(s, att.id);
  if (o.burst && ttok) {
    // Hail of Thorns (the target and those within 5 ft), Lightning Arrow (those within 10 ft; the target got the bolt)
    const n = Math.max(0, rollEv(ctx, who, `${title(key)} damage`, spellDice(sp, h.rider!.slot, 1, o.burst.dice)).total);
    const near = bodies(s).filter(b => !has(b.c, 'dead') && gap(s, ttok, b.t) <= o.burst!.ft && (o.burst!.self || b.c.id !== tc.id) && b.c.id !== att.id).map(b => b.c);
    saves(ctx, att, key, { ...sp, save: o.burst.save, half: true, dmg: o.burst.dice, type: o.burst.type, cond: undefined }, near, n, dc, h.rider!.slot);
  }
  if (isOut(tc)) return;
  if (o.reveal) dropConds(tc, k => k === 'invisible'); // Branding Smite
  if (o.banish && e && tc.sheet.hp.cur > o.banish) endEffect(ctx, att, e); // not banished: nothing left to hold
  else if (o.banish && tc.sheet.hp.cur <= o.banish && addCond(tc, 'banished', ctx) && e) {
    // Banishing Smite: 50 HP or fewer, gone while the spell lasts
    e.targets = [...new Set([...e.targets, tc.id])];
    e.conds = ['banished'];
    ctx.log('act', msg('log.isCond', { name: name(tc), _cond: 'cond.banished' }));
    banishToken(ctx, e, tc.id);
  }
  let failed = !o.save;
  if (o.save) {
    const sv = saveRoll(ctx, tc, o.save, o.cond?.split(','), dc, 0, { spell: key, by: att.id });
    failed = sv < dc;
    ctx.log('roll', msg('log.spSave', { _sp: spKey(key), target: name(tc), sv, dc, dmg: 0, type: '', _ab: `ab.${o.save}`, _res: failed ? 'frag.failed' : 'frag.saved', _dmg: '' }), { who });
  }
  if (!failed) return;
  if (o.push && atok && ttok) push(ctx, atok, ttok, o.push);
  if (o.prone) addCond(tc, 'prone', ctx);
  if (o.cond) {
    const conds = o.cond.split(',').filter(k => addCond(tc, k, ctx));
    if (conds.length) ctx.log('act', msg('log.isCond', { name: name(tc), _cond: conds.map(k => `cond.${k}`).join(',') }));
    if (o.timed) for (const k of conds) spellHooks.timed?.(ctx, tc, k, { end: 'end', of: tc.id });
    else if (e) {
      // the condition lasts with the spell (concentration): Wrathful, Blinding, Searing, Ensnaring
      e.targets = [...new Set([...e.targets, tc.id])];
      e.conds = o.cond.split(',');
      if (o.repeat) e.save = { ab: o.repeat, dc };
    }
  }
};

/** Searing Smite, Ensnaring Strike: at the start of the held creature's turns, damage (Searing: a CON save ends it). */
export function smiteTurnStart(ctx: Ctx, c: Character) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of [...(x.effects || [])]) {
      const sp = SPELLS[e.spell], burn = sp?.onHit?.burn;
      if (!burn || !e.targets.includes(c.id) || isOut(c)) continue;
      const dc = statsOf(x).spellDc;
      if (sp.onHit!.burnSave) {
        const sv = saveRoll(ctx, c, sp.onHit!.burnSave, e.conds, dc, 0, { spell: e.spell, by: x.id });
        ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(e.spell), sv, dc, _ab: `ab.${sp.onHit!.burnSave}`, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
        if (sv >= dc) {
          endEffect(ctx, x, e);
          continue;
        }
      }
      const n = Math.max(0, rollEv(ctx, name(x), `${title(e.spell)} damage`, spellDice(sp, e.slot, 1, burn)).total);
      settle(ctx, `${name(x)}: ${title(e.spell)}`, [{ char: c.id, damage: n, type: sp.onHit!.burnType || sp.type, by: x.id, spell: true }]);
    }
  }
}
