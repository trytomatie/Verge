// What spell conditions do to rolls: a hook module like a class's (server/rules/classes.ts all()), so attacks,
// saves, checks, damage and immunities see them. The conditions come from the spell data (SpellDef.cond) and end
// with their effect (server/rules/spells.ts). Kept here: compelled, mocked, staggered, dancing, true seeing, True
// Strike, magic and elemental weapons, enlarged / reduced, enfeebled, cursed (Bestow Curse), Crusader's Mantle,
// guidance and resistance, hasted / slowed, hopeful (Beacon of Hope), warding bond, enhanced (Enhance Ability),
// gaseous, Raise Dead's -4, the resistances (Stoneskin, Protection from Poison / Energy, Fire Shield, Warding
// Bond, Gaseous Form), damage back (Armor of Agathys, Fire Shield), Blink, immunities (Heroism, Freedom of
// Movement, Calm Emotions, Mind Blank), Holy Aura and Foresight, and the creature types some spells need.
// shortcut: Protection from Evil and Good reads a creature's type from its library entry (no type = not one of
// them); Bestow Curse's 'wasted turn' option and Enhance Ability's carrying are narrated.
import type { Character, GameState, SpellEffect } from '../../shared/types.ts';
import type { Ability } from '../../shared/types.ts';
import { msg } from '../../shared/i18n/index.ts';
import { tokenOfChar, type Ctx } from '../table.ts';
import { inSilence } from './zones.ts';
import { resist as halve, type AttackedInfo, type AttackInfo, type DamageInfo, type HitInfo, type RollInfo } from './classes.ts';
import { acting, damage, dropConds, gap, has, heal, hostile, isOut, name, rollEv, stamp } from './core.ts';
import { statsOf } from '../../shared/spells.ts';

/** The running effect of this spell that holds `c` (as a target, or on the caster itself), and its caster. */
export function heldBy(s: GameState, c: Character, spell: string): { x: Character; e: SpellEffect } | undefined {
  for (const x of Object.values(s.characters)) {
    for (const e of x.effects || []) if (e.spell === spell && (e.targets.includes(c.id) || (x.id === c.id && !!e.self?.length))) return { x, e };
  }
}
/** A creature's type from its library entry ("beast", "undead"...), else its race; '' when unknown. */
export function typeOf(s: GameState, c: Character) {
  return ((c.libraryId && s.library[c.libraryId]?.type) || (c.kind === 'pc' ? 'humanoid' : c.sheet.race || '')).toLowerCase();
}
const PROTECTED_FROM = /aberration|celestial|elemental|fey|fiend|undead/;
/** The option picked when the spell was cast (Enlarge/Reduce, Enhance Ability, Bestow Curse...). */
const pickOf = (s: GameState, c: Character, spell: string) => heldBy(s, c, spell)?.e.pick;
/** Weapon bonus of Magic Weapon (+1, +2 at 4th, +3 at 6th) and Elemental Weapon (+1, +2 at 5th, +3 at 7th). */
function weaponPlus(s: GameState, c: Character) {
  const mw = has(c, 'magic weapon') ? heldBy(s, c, 'magic weapon')?.e.slot ?? 2 : 0;
  const ew = has(c, 'elemental weapon') ? heldBy(s, c, 'elemental weapon')?.e.slot ?? 3 : 0;
  return Math.max(mw ? (mw >= 6 ? 3 : mw >= 4 ? 2 : 1) : 0, ew ? (ew >= 7 ? 3 : ew >= 5 ? 2 : 1) : 0);
}
const raisedBy = (c: Character) => c.resources?.raised || 0; // Raise Dead: -4, one less each long rest

export function attack(x: AttackInfo) {
  const { ctx, att, tgt, a } = x, s = ctx.state;
  if (has(att, 'compelled') && heldBy(s, att, 'compelled duel')?.x.id !== tgt.id) x.adv(-1, 'compelled');
  if (has(att, 'mocked')) {
    x.adv(-1, 'mocked'); // Vicious Mockery: the next attack only
    dropConds(att, k => k === 'mocked');
    if (att.timed) att.timed = att.timed.filter(t => t.cond !== 'mocked');
  }
  if (has(att, 'frostbitten') && !a.spell) {
    x.adv(-1, 'hindered'); // Frostbite: the next weapon attack only
    dropConds(att, k => k === 'frostbitten');
    if (att.timed) att.timed = att.timed.filter(t => t.cond !== 'frostbitten');
  }
  if (!a.spell && !a.melee && windBetween(s, att, tgt)) x.adv(-1, 'hindered'); // Warding Wind: ranged weapon attacks into or out of the wind
  if (has(att, 'dancing') || has(att, 'staggered') || has(att, 'sickened') || has(att, 'heated')) x.adv(-1, 'hindered'); // heated: Heat Metal's hot metal kept
  if (has(tgt, 'dancing')) x.adv(1, 'helpless target');
  const seer = (c: Character) => has(c, 'true seeing') || has(c, 'see invisibility');
  const eye = (c: Character) => c.conditions.includes('third-eye:see-invisibility') && x.dist <= 10; // the wizard's Third Eye counts it already
  if (seer(att) && !eye(att) && has(tgt, 'invisible')) x.cancel('hidden target'); // sees it: no disadvantage for its invisibility
  if (seer(tgt) && !eye(tgt) && has(att, 'invisible')) x.cancel('unseen'); // See Invisibility: an invisible attacker gets no advantage on it
  if (has(att, 'true seeing') && has(tgt, 'blurred')) x.cancel('hidden target'); // Blur is an illusion
  const ts = att.effects?.find(e => e.spell === 'true strike' && e.targets.includes(tgt.id));
  if (ts && s.combat && ts.set !== s.combat.round * 1000 + s.combat.turn) x.adv(1, 'true strike');
  const cursed = heldBy(s, att, 'bestow curse');
  if (cursed && cursed.e.pick === 'attacks' && cursed.x.id === tgt.id) x.adv(-1, 'cursed');
  if (has(tgt, 'protected') && PROTECTED_FROM.test(typeOf(s, att))) x.adv(-1, 'protected');
  if (has(att, 'foresight')) x.adv(1, 'foresight');
  if (has(tgt, 'foresight')) x.adv(-1, 'foresight');
  else if (has(tgt, 'holy aura')) x.adv(-1, 'holy aura');
  if (!a.spell) {
    const plus = weaponPlus(s, att);
    if (plus) x.bonus += `+${plus}`;
  }
  if (raisedBy(att)) x.bonus += `-${raisedBy(att)}`;
}

export function hit(x: HitInfo) {
  const { ctx, att, tgt, a } = x, s = ctx.state;
  if (!a.spell) {
    const plus = weaponPlus(s, att);
    if (plus) x.extra(`+${plus}`, 'magic weapon');
    if (has(att, 'elemental weapon')) {
      const e = heldBy(s, att, 'elemental weapon')?.e;
      const n = e && e.slot >= 7 ? 3 : e && e.slot >= 5 ? 2 : 1;
      x.typed?.(`+${n}d4`, e?.pick || 'fire', 'elemental weapon');
    }
    if (has(att, 'enlarged')) x.extra('+1d4', 'enlarged');
    if (has(att, 'reduced')) x.extra('-1d4', 'reduced');
    // Crusader's Mantle: allies within 30 ft of the caster
    const atok = tokenOfChar(s, att.id);
    for (const p of Object.values(s.characters)) {
      const pt = tokenOfChar(s, p.id);
      if (!atok || !pt || hostile(p, att) || !p.effects?.some(e => e.spell === "crusader's mantle") || gap(s, pt, atok) > 30) continue;
      x.typed?.('+1d4', 'radiant', "crusader's mantle");
      break;
    }
  }
  const cursed = heldBy(s, tgt, 'bestow curse');
  if (cursed && cursed.e.pick === 'necrotic' && cursed.x.id === att.id) x.typed?.('+1d8', 'necrotic', 'bestow curse');
}

export function attacked(x: AttackedInfo) {
  const { ctx, att, tgt, a } = x, s = ctx.state;
  // True Strike: only the first attack against the target
  const ts = att.effects?.find(e => e.spell === 'true strike' && e.targets.includes(tgt.id));
  if (ts && s.combat && ts.set !== s.combat.round * 1000 + s.combat.turn) att.effects = att.effects!.filter(e => e !== ts);
  // Ray of Enfeeblement: weapons that use Strength deal half damage (finesse and ranged weapons are left alone)
  if (has(att, 'enfeebled') && !a.spell && a.melee && !a.finesse && x.hit) x.out.damage = Math.floor(x.out.damage / 2);
  if (!x.hit || !a.melee || isOut(tgt)) return;
  // damage back to a creature that hits in melee: Armor of Agathys (while its temporary HP last), Fire Shield
  const ag = heldBy(s, tgt, 'armor of agathys');
  if (ag && tgt.sheet.hp.temp > 0) {
    const n = 5 * Math.max(1, ag.e.slot);
    ctx.log('act', msg('log.hitsBack', { name: name(tgt), _sp: 'sp.armor of agathys' }));
    damage(ctx, att, n, { type: 'cold', by: tgt.id, spell: true });
  }
  const fs = heldBy(s, tgt, 'fire shield');
  if (fs && x.dist <= 5) {
    const type = fs.e.pick === 'chill' ? 'cold' : 'fire';
    const n = Math.max(0, rollEv(ctx, name(tgt), 'Fire Shield damage', '2d8').total);
    ctx.log('act', msg('log.hitsBack', { name: name(tgt), _sp: 'sp.fire shield' }));
    damage(ctx, att, n, { type, by: tgt.id, spell: true });
  }
}

/** Saves and checks: +1d4 (Guidance, Resistance: then the spell ends), advantage and disadvantage from conditions. */
export function roll(x: RollInfo) {
  const { ctx, c, kind, ability } = x, s = ctx.state;
  if (kind === 'init') return;
  const once = (cond: string, spell: string) => {
    if (!has(c, cond)) return;
    x.bonus += '+1d4';
    const h = heldBy(s, c, spell);
    dropConds(c, k => k === cond);
    if (h) h.e.targets = h.e.targets.filter(id => id !== c.id);
  };
  if (kind === 'check') once('guidance', 'guidance');
  if (has(c, 'foresight')) x.adv(1, 'foresight'); // checks and saves (attacks: attack())
  if (kind === 'save' && has(c, 'holy aura')) x.adv(1, 'holy aura');
  if (kind === 'check' && x.key === 'stealth' && has(c, 'traceless')) x.bonus += '+10'; // Pass without Trace
  if (kind === 'save' && has(c, 'aura of purity')) x.adv(1, 'aura of purity'); // shortcut: every save, not only against conditions
  else once('resistance', 'resistance');
  const ab = ability as Ability;
  if (kind === 'save') {
    if (ab === 'dex' && has(c, 'slowed')) x.bonus += '-2';
    if (ab === 'dex' && has(c, 'hasted')) x.adv(1, 'hasted');
    if (ab === 'dex' && has(c, 'dancing')) x.adv(-1, 'dancing');
    if (ab === 'wis' && has(c, 'hopeful')) x.adv(1, 'hopeful');
    if (has(c, 'warding bond')) x.bonus += '+1';
    if (has(c, 'fortified') && ['int', 'wis', 'cha'].includes(ab)) x.adv(1, 'intellect fortress');
    if (has(c, 'gaseous') && ['str', 'dex', 'con'].includes(ab)) x.adv(1, 'gaseous');
    if (has(c, 'poison ward') && x.against?.includes('poisoned')) x.adv(1, 'poison ward'); // Protection from Poison
    // Protection from Evil and Good: already charmed or frightened by one of those creatures, it saves with advantage
    if (has(c, 'protected') && x.against?.some(k => k === 'charmed' || k === 'frightened') && acting.by && PROTECTED_FROM.test(typeOf(s, acting.by))) x.adv(1, 'protected');
  } else {
    if (has(c, 'enhanced') && pickOf(s, c, 'enhance ability') === ab) x.adv(1, 'enhanced');
    // Skill Empowerment: proficiency counts twice in the picked skill (it needs the proficiency, not expertise already)
    const sk = has(c, 'empowered') ? heldBy(s, c, 'skill empowerment') : undefined;
    const skill = sk && (sk.e.picks?.[c.id] ?? sk.e.pick);
    if (skill && x.key === skill && c.sheet.profs?.skills.includes(skill) && !c.sheet.profs.expertise?.includes(skill)) x.bonus += `+${statsOf(c).prof}`;
    if (has(c, 'staggered') || has(c, 'sickened') || has(c, 'heated')) x.adv(-1, 'hindered');
    if (has(c, 'enthralled') && x.key === 'perception') x.adv(-1, 'enthralled'); // Enthrall: noticing anyone but the caster
    if (hexedOn(s, c, ab)) x.adv(-1, 'hexed');
  }
  if (ab === 'str' && has(c, 'enlarged')) x.adv(1, 'enlarged');
  if (ab === 'str' && has(c, 'reduced')) x.adv(-1, 'reduced');
  const cursed = heldBy(s, c, 'bestow curse');
  if (cursed && cursed.e.pick === ab) x.adv(-1, 'cursed');
  if (raisedBy(c)) x.bonus += `-${raisedBy(c)}`;
}

const PHYSICAL = /bludg|pierc|slash/;
/** Spell resistances (once, and not on top of Rage's or Blade Ward's halving of the same blow, nor of the sheet's
 *  own resistance to that type). */
export function damaged(x: DamageInfo): number {
  const { ctx, c, type = '' } = x, s = ctx.state;
  let { amount } = x;
  if (!amount) return amount;
  if (type === 'thunder' && inSilence(ctx, c)) return 0; // inside Silence: immune to thunder
  if (type === 'psychic' && has(c, 'mind blank')) return 0; // Mind Blank: immune to psychic damage
  amount = baned(ctx, c, amount, type);
  const resist =
    (has(c, 'fortified') && type === 'psychic') || // Intellect Fortress
    (has(c, 'absorbing') && type === heldBy(s, c, 'absorb elements')?.e.pick) || // Absorb Elements, until its next turn
    (has(c, 'stoneskin') && PHYSICAL.test(type) && !x.spell) ||
    (has(c, 'poison ward') && type === 'poison') ||
    (has(c, 'energy ward') && type === (pickOf(s, c, 'protection from energy') || 'fire')) ||
    (has(c, 'fire shield') && type === (pickOf(s, c, 'fire shield') === 'chill' ? 'fire' : 'cold')) ||
    has(c, 'warding bond') ||
    (has(c, 'gaseous') && !x.spell) ||
    (has(c, 'aura of life') && type === 'necrotic') ||
    (has(c, 'aura of purity') && type === 'poison');
  // halve (classes.ts resist): not again on the sheet's own resistance or immunity, nor after another module's halving
  return resist && !(has(c, 'raging') && PHYSICAL.test(type)) ? halve(x, amount) : amount;
}

/** Elemental Bane: the first damage of the picked type each turn brings 2d6 more, and the target's resistance to it
 *  doesn't count (the stat block halves it later: doubled here to make up). */
function baned(ctx: Ctx, c: Character, amount: number, type: string) {
  const s = ctx.state, h = has(c, 'elemental bane') ? heldBy(s, c, 'elemental bane') : undefined;
  if (!h || (h.e.picks?.[c.id] ?? h.e.pick) !== type) return amount;
  let n = amount;
  const now = stamp(s);
  if (c.resources?.baneAt !== now) {
    (c.resources ??= {}).baneAt = now;
    n += Math.max(0, rollEv(ctx, name(h.x), 'Elemental Bane', '2d6').total);
  }
  return c.sheet.resist?.includes(type) && !c.sheet.immune?.includes(type) ? n * 2 : n;
}

/** Warding Wind: is one of the two inside a caster's wind (10 ft around it) and the other not? */
function windBetween(s: GameState, a: Character, b: Character) {
  for (const w of Object.values(s.characters)) {
    if (!w.effects?.some(e => e.spell === 'warding wind')) continue;
    const wt = tokenOfChar(s, w.id);
    if (!wt) continue;
    const inside = (c: Character) => { const t = tokenOfChar(s, c.id); return c.id === w.id || (!!t && gap(s, wt, t) <= 10); };
    if (inside(a) !== inside(b)) return true;
  }
  return false;
}

/** Hex: disadvantage on checks of the ability the warlock picked (the mark sits on the warlock: "mark:hex:<token>"). */
function hexedOn(s: GameState, c: Character, ab: Ability) {
  const t = tokenOfChar(s, c.id);
  if (!t) return false;
  return Object.values(s.characters).some(x => x.conditions.includes(`mark:hex:${t.id}`) && x.effects?.find(e => e.spell === 'hex')?.pick === ab);
}

export function immune(c: Character, cond: string, ctx?: Ctx): boolean {
  // Protection from Evil and Good: aberrations, celestials, elementals, fey, fiends and undead can't charm or frighten it
  if ((cond === 'charmed' || cond === 'frightened') && has(c, 'protected') && ctx && acting.by && PROTECTED_FROM.test(typeOf(ctx.state, acting.by))) return true;
  if (cond === 'frightened' && has(c, 'heroic')) return true; // Heroism
  if ((cond === 'paralyzed' || cond === 'restrained') && has(c, 'free moving')) return true; // Freedom of Movement
  if ((cond === 'charmed' || cond === 'frightened') && has(c, 'calmed')) return true; // Calm Emotions suppresses them
  if (cond === 'charmed' && has(c, 'mind blank')) return true; // Mind Blank
  return false;
}

/** Blink: at the end of each of its turns a d20 of 11 or more takes it to the Ethereal Plane until its next turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  if (!has(c, 'blinking') || isOut(c)) return;
  const r = rollEv(ctx, name(c), 'Blink', '1d20').total;
  if (r < 11) return;
  if (!has(c, 'ethereal')) c.conditions.push('ethereal');
  ctx.log('act', msg('log.blinks', { name: name(c) }));
}
export function turnStart(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'ethereal');
  if (has(c, 'absorbing')) {
    // Absorb Elements: the resistance lasts until the start of its next turn (the melee rider lasts the turn)
    dropConds(c, k => k === 'absorbing');
    const e = heldBy(ctx.state, c, 'absorb elements')?.e;
    if (e?.self) e.self = e.self.filter(k => k !== 'absorbing');
  }
  if (has(c, 'aura of life') && c.sheet.hp.cur <= 0 && !has(c, 'dead')) heal(ctx, c, 1, 'Aura of Life'); // up with 1 HP
  const eco = ctx.state.combat?.economy[c.id];
  if (!eco) return;
  if (has(c, 'hasted')) eco.hasteAction = true; // one more (limited) action: one weapon attack, Dash, Disengage, Hide
  if (has(c, 'lethargic')) {
    // Haste ended: it can't move or take actions until after its next turn
    Object.assign(eco, { action: false, bonus: false, moved: 1e4 });
    dropConds(c, k => k === 'lethargic');
    ctx.log('act', msg('log.lethargic', { name: name(c) }));
  }
  if (['shocked', 'staggered', 'slowed'].some(k => has(c, k))) eco.reaction = false;
}

/** Healing maximised by Beacon of Hope: the dice expression at its highest. */
export function maxDice(expr: string) {
  return expr.replace(/(\d*)d(\d+)/g, (_m, n, d) => String((Number(n) || 1) * Number(d)));
}
