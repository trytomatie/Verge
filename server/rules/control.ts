// Spells that reach past one roll (shared/spells data flags, called from server/rules/spells.ts): riders over time
// (Melf's Acid Arrow's later burn, Phantasmal Force's turn damage, Heat Metal's drop-or-suffer), who a spell can
// touch at all (willing creatures, humanoids, INT, Sleep's immunities), what a target leaves behind when a spell
// lets it go (Calm Emotions' suppressed charms come back, sides it changed come back).
import type { Character, Id, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, avgHit, speedOf, spellDice, statsOf, title, weaponInfo, type SpellDef } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { reachable } from '../../shared/collision.ts';
import { perSquare } from '../../shared/grid.ts';
import { boxesSee } from '../../shared/vision.ts';
import { charOfToken, refuse, scene, tokenOf, tokenOfChar, type Ctx } from '../table.ts';
import { hooks } from './classes.ts';
import { addCond, adjFt, attackRoll, bodies, freeAt, ftPer, gap, has, hostile, isOut, name, pointFt, rollEv, saveRoll, settle, sizeSq, spellHooks, stamp } from './core.ts';
import { condHeld, endEffect, freeTarget } from './spells.ts';
import { heldBy, typeOf } from './spell-conds.ts';
import { provokingWalk } from './opportunity.ts';
import { weaponAttack } from './combat.ts';
import { revert, shapeInto } from './classes/druid.ts';
import { BEASTS, type Beast } from '../../shared/classes/druid.ts';
import { sizeCells } from '../../shared/grid.ts';
import { crText } from '../../shared/classes/druid.ts';
import { spiritTemplate, summonCount, summonTemplate, summonable } from '../../shared/summons.ts';
import { sizeSquares } from '../../shared/statblock.ts';

const spKey = (key: string) => `sp.${key}`;

/* ------------------------------------------------------------------ who it touches */

/** Is this creature a humanoid (a PC, or a creature whose type is unknown or says so)? */
export function humanoidOk(ctx: Ctx, x: Character) {
  const t = typeOf(ctx.state, x);
  return x.kind === 'pc' || !t || /humanoid/.test(t) || !/aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|monstrosity|ooze|plant|undead/.test(t);
}

/** Creatures this spell can't affect at all (Tasha's: INT 4 or less; Crown of Madness, Calm Emotions: humanoids only;
 *  Power Words: more HP than the limit). */
export function unaffected(ctx: Ctx, sp: SpellDef, x: Character) {
  return (!!sp.hpMax && x.sheet.hp.cur > sp.hpMax) || (!!sp.minInt && x.sheet.abilities.int < sp.minInt) || (!!sp.humanoid && !humanoidOk(ctx, x)) || (!!sp.notUndead && /undead/.test(typeOf(ctx.state, x))) || (sp.control === 'polymorph' && x.sheet.features.some(f => /shapechanger/i.test(f)));
}

/** Sleep passes over undead, creatures immune to being charmed and those magic can't put to sleep (Fey Ancestry:
 *  elves, half-elves, drow; server/rules/races.ts). */
export function sleepless(ctx: Ctx, x: Character) {
  const tpl = x.libraryId ? ctx.state.library[x.libraryId] : undefined;
  return /undead/.test(typeOf(ctx.state, x)) || !!tpl?.condImmune?.includes('charmed') || hooks.immune(x, 'charmed', ctx) || hooks.immune(x, 'asleep', ctx);
}

/** The duration in rounds for this slot (Hex: 8 hours from a 3rd-level slot, Dominate Beast: 10 minutes from 5th). */
export function roundsFor(sp: SpellDef, slot: number) {
  let r = sp.rounds;
  for (const [l, n] of Object.entries(sp.longer || {})) if (slot >= Number(l)) r = n;
  return r;
}

/** Why a melee attack can't reach between these two (Levitate: one floats 20 ft up), or undefined. */
export function reachBlock(att: Character, tgt: Character): string | undefined {
  if (has(att, 'levitating') !== has(tgt, 'levitating')) return 'levitating';
}

/** Why one creature can't touch another at all (Otiluke's Resilient Sphere), as a refusal, or undefined. */
export function touchBlock(att: Character, tgt: Character) {
  return sealed(att, tgt) ? refuse('err.inSphere', { name: name(has(att, 'sphered') ? att : tgt) }) : undefined;
}

/* ------------------------------------------------------------------ riders */

/** Melf's Acid Arrow: a missed arrow still splashes half; a hit burns again at the end of the target's next turn. */
export function arrowAfter(ctx: Ctx, c: Character, key: string, sp: SpellDef, slot: number, hits: { char: Id; miss?: boolean; held?: boolean }[]) {
  const s = ctx.state, st = statsOf(c);
  for (const h of hits) {
    if (h.held) continue;
    if (h.miss && sp.missHalf) {
      const n = Math.floor(Math.max(0, rollEv(ctx, name(c), `${title(key)} damage`, spellDice(sp, slot, st.castLevel)).total) / 2);
      settle(ctx, `${name(c)}: ${title(key)}`, [{ char: h.char, damage: n, type: sp.type, by: c.id, spell: true }]);
    } else if (!h.miss && sp.later) {
      if (s.combat) (c.effects ??= []).push({ id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, spell: key, slot, left: 2, targets: [h.char], later: true, set: stamp(s) });
      else laterHit(ctx, c, key, sp, slot, h.char);
    }
  }
}
function laterHit(ctx: Ctx, c: Character, key: string, sp: SpellDef, slot: number, id: Id) {
  const n = Math.max(0, rollEv(ctx, name(c), `${title(key)} damage`, spellDice(sp, slot, statsOf(c).castLevel, sp.later)).total);
  settle(ctx, `${name(c)}: ${title(key)}`, [{ char: id, damage: n, type: sp.type, by: c.id, spell: true }]);
}

/** The end of a creature's turn: the later burns waiting for it (Melf's Acid Arrow). */
export function ridersTurnEnd(ctx: Ctx, c: Character) {
  const now = stamp(ctx.state);
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.later || !e.targets.includes(c.id) || e.set === now) continue;
      x.effects = x.effects!.filter(y => y !== e);
      if (!has(c, 'dead')) laterHit(ctx, x, e.spell, SPELLS[e.spell], e.slot, c.id);
    }
  }
}

/** The start of a held creature's turn: Phantasmal Force's 1d6 psychic. */
export function ridersTurnStart(ctx: Ctx, c: Character) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of x.effects || []) {
      const sp = SPELLS[e.spell];
      if (!sp?.turnDmg || !e.targets.includes(c.id) || has(c, 'dead') || c.sheet.hp.cur <= 0) continue;
      const n = Math.max(0, rollEv(ctx, name(x), `${title(e.spell)} damage`, spellDice(sp, e.slot, statsOf(x).castLevel, sp.turnDmg)).total);
      settle(ctx, `${name(x)}: ${title(e.spell)}`, [{ char: c.id, damage: n, type: sp.type, by: x.id, spell: true }]);
    }
  }
}

const METAL = /sword|axe|mace|dagger|spear|halberd|glaive|pike|trident|flail|morningstar|hammer|\bpick\b|scimitar|rapier|sickle|lance|chain|plate|\bmail\b|scale|splint|breastplate|shield|iron|steel|helm|gauntlet/i;
const METAL_ARMOR = /chain|plate|\bmail\b|scale|splint|breastplate/i;
/** What metal the creature holds (a weapon it can drop) or wears (armor): Heat Metal needs one. */
export function metalOf(c: Character) {
  const weapon = weaponsOf(c).find(w => METAL.test(w.name));
  const armor = c.sheet.inventory.find(l => METAL_ARMOR.test(l)) || (c.sheet.features.find(f => METAL_ARMOR.test(f.split('.')[0])) ?? undefined);
  return weapon || armor ? { weapon: weapon?.name, armor } : undefined;
}

/** Heat Metal's damage landed: a CON save or it drops the weapon; if it keeps the metal (saved, or wears it), it
 *  has disadvantage on attacks and checks until the start of the caster's next turn. */
export function heatAfter(ctx: Ctx, c: Character, tc: Character) {
  const m = metalOf(tc);
  if (!m || has(tc, 'dead') || tc.sheet.hp.cur <= 0) return;
  const dc = statsOf(c).spellDc;
  const sv = saveRoll(ctx, tc, 'con', undefined, dc, 0, { spell: 'heat metal', by: c.id });
  const ok = sv >= dc;
  ctx.log('roll', msg('log.repeatSave', { name: name(tc), _sp: spKey('heat metal'), sv, dc, _ab: 'ab.con', _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(tc) });
  if (!ok && m.weapon) {
    addCond(tc, 'disarmed', ctx);
    ctx.log('act', msg('log.dropsHot', { name: name(tc), item: m.weapon }));
    return;
  }
  if (addCond(tc, 'heated', ctx)) spellHooks.timed?.(ctx, tc, 'heated', { end: 'start', of: c.id });
}

/* ------------------------------------------------------------------ casting riders */

/** After a cast made its effect: what the picked option does (Calm Emotions: charms suppressed or hostility gone). */
export function afterCast(ctx: Ctx, c: Character, e: SpellEffect) {
  const s = ctx.state;
  bodiesAfterCast(ctx, c, e);
  if (SPELLS[e.spell]?.control === 'dominate') {
    // Dominate: it joins the caster's side and obeys it (its player, or the AI / the engine for an NPC caster)
    for (const id of e.targets) {
      const x = s.characters[id];
      if (!x || x.id === c.id) continue;
      (e.sides ??= {})[id] = x.side;
      x.side = c.side;
      x.owner = c.id;
      ctx.log('act', msg('log.dominated', { name: name(x), owner: name(c) }));
    }
  }
  if (e.spell === 'calm emotions') {
    for (const id of e.targets) {
      const x = s.characters[id];
      if (!x) continue;
      if (e.pick === 'indifferent') {
        if (!hostile(c, x)) continue;
        (e.sides ??= {})[id] = x.side;
        x.side = 'neutral';
        ctx.log('act', msg('log.indifferent', { name: name(x) }));
      } else x.conditions = x.conditions.filter(k => k !== 'charmed' && k !== 'frightened'); // suppressed while it lasts
    }
  }
}

/* ------------------------------------------------------------------ taking over a turn */

/** The creature's turn is over (Command, Confusion): no action, bonus action or movement left. */
function spendTurn(ctx: Ctx, c: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) Object.assign(eco, { action: false, bonus: false, moved: 1e4, attacks: 0, hasteAction: false });
}

/** Squares the token can walk to with `ft` feet of movement (and stand on), with their paths. */
function walkable(ctx: Ctx, t: Token, ft: number) {
  const s = ctx.state, k = perSquare(scene(s).grid);
  return reachable(scene(s), t, t.size, Math.max(0, ft)).filter(p => (k === 1 || ((p.x - t.x) % k === 0 && (p.y - t.y) % k === 0)) && (p.x === t.x && p.y === t.y || freeAt(s, p.x, p.y, t.size, t.id))).map(p => ({ ...p, size: t.size }));
}
const moveLeft = (ctx: Ctx, c: Character) => speedOf(c) - (ctx.state.combat?.economy[c.id]?.moved || 0);
const walkPath = (ctx: Ctx, t: Token, p: { x: number; y: number; path: () => [number, number][] }, count = true) =>
  p.x === t.x && p.y === t.y ? undefined : provokingWalk(ctx, t, p.path(), { count });

/** Runs as far from `from` as `ft` feet of movement get it (Command: flee, Eyebite: panicked, Dissonant Whispers). */
function runFrom(ctx: Ctx, t: Token, from: Token, ft: number, count = true) {
  const list = walkable(ctx, t, ft);
  if (!list.length) return;
  const best = list.reduce((a, b) => (gap(ctx.state, b, from) > gap(ctx.state, a, from) || (gap(ctx.state, b, from) === gap(ctx.state, a, from) && b.ft < a.ft) ? b : a));
  walkPath(ctx, t, best, count);
}

/** The best melee weapon it has, and a creature other than itself in reach (the caster's pick first). */
function meleeVictim(ctx: Ctx, c: Character, t: Token, pick?: (b: { t: Token; c: Character }) => number) {
  const s = ctx.state;
  const w = weaponsOf(c).filter(a => weaponInfo(a).reach > 0).sort((a, b) => avgHit(b.damage) - avgHit(a.damage))[0];
  if (!w) return;
  const reach = weaponInfo(w).reach;
  const near = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && !has(b.c, 'banished') && gap(s, t, b.t) <= reach);
  if (!near.length) return;
  const b = pick ? near.slice().sort((x, y) => pick(x) - pick(y))[0] : near.length === 1 ? near[0] : near[rollEv(ctx, name(c), 'Confusion (target)', `1d${near.length}`).total - 1];
  return { w, b };
}

/** The start of a creature's turn in a fight: spells that decide what it does (Command, Confusion, Crown of
 *  Madness, Eyebite's panic). Players and monsters alike: the engine plays the forced part, the rest of the
 *  turn is theirs. */
export function controlTurnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, eco = s.combat?.economy[c.id], t = tokenOfChar(s, c.id);
  if (!eco || !t || isOut(c) || ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'].some(k => has(c, k))) return;
  // Command: the word it obeys
  const cmd = has(c, 'commanded') ? heldBy(s, c, 'command') : undefined;
  if (cmd) {
    const word = cmd.e.picks?.[c.id] ?? cmd.e.pick ?? 'halt', from = tokenOfChar(s, cmd.x.id);
    const target = name(cmd.x);
    if (word === 'approach' && from) {
      const list = walkable(ctx, t, moveLeft(ctx, c));
      const best = list.length ? list.reduce((a, b) => (gap(s, b, from) < gap(s, a, from) || (gap(s, b, from) === gap(s, a, from) && b.ft < a.ft) ? b : a)) : undefined;
      if (best) walkPath(ctx, t, best);
    } else if (word === 'flee' && from) runFrom(ctx, t, from, moveLeft(ctx, c) + speedOf(c)); // the fastest way: it Dashes
    else if (word === 'drop') addCond(c, 'disarmed', ctx);
    else if (word === 'grovel') addCond(c, 'prone', ctx);
    ctx.log('act', msg(`log.cmd.${word}`, { name: name(c), target }));
    spendTurn(ctx, c);
    return;
  }
  // Confusion: a d10 says what it does this turn (no reactions while confused)
  if (has(c, 'confused')) {
    eco.reaction = false;
    const d = rollEv(ctx, name(c), 'Confusion', '1d10').total;
    if (d === 1) {
      const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
      const [dx, dy] = dirs[rollEv(ctx, name(c), 'Confusion (direction)', '1d8').total - 1];
      const n = Math.floor(moveLeft(ctx, c) / ftPer(s));
      let to: [number, number] = [t.x, t.y];
      for (let i = 1; i <= n; i++) {
        const q: [number, number] = [t.x + dx * i, t.y + dy * i];
        if (!freeAt(s, q[0], q[1], t.size, t.id)) break;
        to = q;
      }
      if (to[0] !== t.x || to[1] !== t.y) provokingWalk(ctx, t, [[t.x, t.y], to], { count: true });
      ctx.log('act', msg('log.conf.wander', { name: name(c) }));
      spendTurn(ctx, c);
    } else if (d <= 6) {
      ctx.log('act', msg('log.conf.idle', { name: name(c) }));
      spendTurn(ctx, c);
    } else if (d <= 8) {
      const v = meleeVictim(ctx, c, t);
      if (v) {
        ctx.log('act', msg('log.conf.lash', { name: name(c), target: name(v.b.c) }));
        weaponAttack(ctx, c, t, v.w, v.b.t);
      } else ctx.log('act', msg('log.conf.flail', { name: name(c) }));
      spendTurn(ctx, c);
    } else ctx.log('act', msg('log.conf.free', { name: name(c) }));
    return;
  }
  // Crown of Madness: before moving, a melee attack on the creature the caster picked (else on one of the caster's foes)
  const crown = has(c, 'charmed') ? heldBy(s, c, 'crown of madness') : undefined;
  if (crown && eco.action) {
    const pick = crown.e.on ? tokenOf(s, crown.e.on) : undefined;
    const v = meleeVictim(ctx, c, t, b => (b.t.id === pick?.id ? 0 : b.c.id === crown.x.id ? 3 : hostile(crown.x, b.c) ? 1 : 2));
    if (v) {
      ctx.log('act', msg('log.crownAttack', { name: name(c), target: name(v.b.c), _sp: spKey('crown of madness') }));
      weaponAttack(ctx, c, t, v.w, v.b.t);
      eco.action = false;
    }
  }
  // Eyebite, panicked: it Dashes away from the caster; 60 ft away and out of its sight, the panic ends
  for (const x of Object.values(s.characters)) {
    const e = x.effects?.find(y => y.spell === 'eyebite' && y.targets.includes(c.id) && (y.picks?.[c.id] ?? y.pick) === 'panicked');
    const from = e && tokenOfChar(s, x.id);
    if (!e || !from || !has(c, 'frightened')) continue;
    if (gap(s, t, from) >= 60 && !boxesSee(scene(s), from, t)) {
      freeTarget(ctx, x, e, c.id);
      continue;
    }
    runFrom(ctx, t, from, moveLeft(ctx, c) + speedOf(c));
    eco.action = false;
    ctx.log('act', msg('log.panicked', { name: name(c) }));
  }
}

/** The end of a creature's turn: Eyebite's sickened save; Crown of Madness ends when its caster didn't keep it. */
export function controlTurnEnd(ctx: Ctx, c: Character) {
  const s = ctx.state, now = stamp(s);
  for (const e of [...(c.effects || [])]) if (SPELLS[e.spell]?.keep && e.set !== now && e.kept !== now) endEffect(ctx, c, e);
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (e.spell !== 'eyebite' || !e.targets.includes(c.id) || (e.picks?.[c.id] ?? e.pick) !== 'sickened') continue;
      const dc = e.dc ?? statsOf(x).spellDc, sv = saveRoll(ctx, c, 'wis', ['sickened'], dc, 0, { spell: 'eyebite', by: x.id });
      ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey('eyebite'), sv, dc, _ab: 'ab.wis', _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      if (sv >= dc) freeTarget(ctx, x, e, c.id);
    }
  }
}

/** Crown of Madness' action to keep it going: no slot, and the caster may name its victim (`targets[0]`). */
export function keepUp(ctx: Ctx, c: Character, key: string, targets: Token[]) {
  const e = c.effects?.find(y => y.spell === key);
  if (!e) return refuse('err.pickTarget');
  e.kept = stamp(ctx.state);
  if (targets[0]) e.on = targets[0].id;
  ctx.log('act', msg('log.spCasts', { _sp: spKey(key), _up: '' }), { who: name(c) });
  return { data: { kept: title(key), victim: targets[0] ? charOfToken(ctx.state, targets[0].id)?.sheet.name : undefined }, hold: { targets: [] as Id[] } };
}

/** Dissonant Whispers: a creature that failed spends its reaction running from the caster, as far as its speed goes. */
export function fleeWhispers(ctx: Ctx, c: Character, ids: Id[]) {
  const s = ctx.state, from = tokenOfChar(s, c.id);
  if (!from) return;
  for (const id of ids) {
    const x = s.characters[id], t = tokenOfChar(s, id), eco = s.combat?.economy[id];
    if (!x || !t || isOut(x) || (eco && !eco.reaction) || ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'].some(k => has(x, k))) continue;
    if (eco) eco.reaction = false;
    ctx.log('act', msg('log.whispersFlee', { name: name(x), target: name(c) }));
    runFrom(ctx, t, from, speedOf(x), false);
  }
}

/* ------------------------------------------------------------------ bodies */

const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
const SQUARES = [0.5, 1, 1, 2, 3, 4];
/** A creature's size category: its library entry's, else small for the small races, else from its token. */
function sizeIndex(ctx: Ctx, c: Character, t: Token) {
  const tpl = c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  if (tpl?.size) return SIZES.indexOf(tpl.size);
  if (/halfling|gnome|goblin|kobold/i.test(c.sheet.race || '') || /kobold|goblin/i.test(c.sheet.name)) return 1;
  const sq = sizeSq(ctx.state, t);
  return sq >= 4 ? 5 : sq >= 3 ? 4 : sq >= 2 ? 3 : 2;
}

/** Resizes a token in place (or shifted up-left when the room is to that side); false when nothing fits. */
function resize(ctx: Ctx, t: Token, size: number) {
  const s = ctx.state;
  if (size <= t.size) return void (t.size = size), true;
  const d = size - t.size;
  for (let dy = 0; dy <= d; dy++) for (let dx = 0; dx <= d; dx++) {
    const x = t.x - dx, y = t.y - dy;
    if (x >= 0 && y >= 0 && x + size <= scene(s).grid.cols && y + size <= scene(s).grid.rows && freeAt(s, x, y, size, t.id)) return void Object.assign(t, { x, y, size }), true;
  }
  return false;
}

/** The beast a Polymorph makes: the picked one (CR no higher than the target's CR or level), else the weakest for a
 *  foe and the strongest allowed for a friend. */
function beastFor(ctx: Ctx, c: Character, x: Character, pick?: string): Beast {
  const tpl = x.libraryId ? ctx.state.library[x.libraryId] : undefined;
  const cr = x.kind === 'pc' ? statsOf(x).level : crValue(tpl?.cr) ?? x.sheet.level ?? 1;
  const ok = BEASTS.filter(b => b.cr <= cr);
  const said = pick?.toLowerCase().trim();
  const b = said ? ok.find(y => y.id === said.replace(/[\s_]+/g, '-') || y.name.toLowerCase() === said) : undefined;
  if (b) return b;
  const sorted = ok.slice().sort((p, q) => p.cr - q.cr || p.hp - q.hp);
  return hostile(c, x) ? sorted[0] : sorted[sorted.length - 1];
}
const crValue = (cr?: string) => (cr === undefined ? undefined : cr.includes('/') ? Number(cr.split('/')[0]) / Number(cr.split('/')[1]) : Number(cr));

/** Takes a creature off the map (Banishment, Banishing Smite): its token waits on the effect until it ends. */
export function banishToken(ctx: Ctx, e: SpellEffect, id: Id) {
  const s = ctx.state, t = tokenOfChar(s, id), c = s.characters[id];
  if (!t || !c || e.away?.[id]) return;
  (e.away ??= {})[id] = { scene: s.activeScene, token: { ...t } };
  delete scene(s).tokens[t.id];
  ctx.emit({ type: 'fx', fx: 'banishment', at: [t.x, t.y] });
  ctx.log('act', msg('log.banishAway', { name: name(c) }));
}

/** The nearest free spot for a token of `size` around (x, y) (where it was, or next to a landing square). */
function freeNear(ctx: Ctx, x: number, y: number, size: number, self?: Id, max = 6): [number, number] | undefined {
  const s = ctx.state, g = scene(s).grid;
  for (let r = 0; r <= max * perSquare(g); r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const px = x + dx, py = y + dy;
      if (px >= 0 && py >= 0 && px + size <= g.cols && py + size <= g.rows && freeAt(s, px, py, size, self)) return [px, py];
    }
  }
}

/** After a cast made its effect: bodies it changes (Polymorph's beast, Banishment's trip, Enlarge/Reduce's size). */
function bodiesAfterCast(ctx: Ctx, c: Character, e: SpellEffect) {
  const s = ctx.state, sp = SPELLS[e.spell];
  for (const id of e.targets) {
    const x = s.characters[id], t = tokenOfChar(s, id);
    if (!x || !t) continue;
    if (sp.control === 'polymorph') {
      const b = beastFor(ctx, c, x, e.picks?.[id] ?? e.pick);
      shapeInto(x, t, b, perSquare(scene(s).grid), true);
      ctx.log('act', msg('log.polymorph', { name: x.form?.saved ? name(x) : name(x), _beast: `beast.${b.id}` }));
    } else if (sp.control === 'banish') banishToken(ctx, e, id);
    else if (sp.control === 'size') {
      const i = sizeIndex(ctx, x, t), up = (e.picks?.[id] ?? e.pick) !== 'reduce';
      const want = sizeCells(SQUARES[Math.max(0, Math.min(5, i + (up ? 1 : -1)))], scene(s).grid);
      (e.sizes ??= {})[id] = t.size;
      if (want !== t.size && !resize(ctx, t, want)) ctx.log('act', msg('log.sizeNoRoom', { name: name(x) }));
    }
  }
}

/** The spell is over: its markers leave the map, the creatures it brought go (server/rules/spells.ts endEffect);
 *  raised undead stay and turn on everyone, a familiar or steed stays free. */
export function effectGone(ctx: Ctx, c: Character, e: SpellEffect) {
  const s = ctx.state;
  if (e.marker) for (const sc of Object.values(s.scenes)) delete sc.tokens[e.marker];
  if (!e.summoned?.length) return;
  const sm = SPELLS[e.spell]?.summon, names: string[] = [];
  for (const id of e.summoned) {
    const x = s.characters[id];
    if (!x) continue;
    names.push(name(x));
    if (sm?.stay) {
      delete x.owner;
      if (/undead|ghoul/.test(sm.from)) x.side = 'enemy'; // Animate Dead: no longer under control, they attack the living
      continue;
    }
    removeCreature(ctx, id);
  }
  if (names.length) ctx.log('act', msg(sm?.stay ? 'log.summonFree' : 'log.summonGone', { names: names.join(', ') }), { who: name(c) });
}

/** Takes a creature off the map and out of the game (a summon that vanishes), out of the fight's order too. */
function removeCreature(ctx: Ctx, id: Id) {
  const s = ctx.state;
  for (const sc of Object.values(s.scenes)) for (const t of Object.values(sc.tokens)) {
    if (t.charId !== id) continue;
    delete sc.tokens[t.id];
    if (s.combat) {
      const cur = s.combat.order[s.combat.turn]?.tokenId;
      s.combat.order = s.combat.order.filter(o => o.tokenId !== t.id);
      const i = s.combat.order.findIndex(o => o.tokenId === cur);
      s.combat.turn = i >= 0 ? i : Math.min(s.combat.turn, Math.max(0, s.combat.order.length - 1));
      delete s.combat.economy[id];
    }
  }
  delete s.characters[id];
}

/** Sends the caster's familiar (Find Familiar, Pact of the Chain) away: off the map and out of the fight.
 *  Returns the names that went. */
export function dismissFamiliar(ctx: Ctx, c: Character): string[] {
  const names: string[] = [];
  for (const e of [...(c.effects || [])]) {
    if (SPELLS[e.spell]?.summon?.from !== 'familiar' || !e.summoned?.length) continue;
    for (const id of e.summoned) {
      const x = ctx.state.characters[id];
      if (x) names.push(name(x));
      removeCreature(ctx, id);
    }
    c.effects = c.effects!.filter(y => y !== e);
  }
  return names;
}

/** The highest CR and the count multiplier a summon spell gets from this slot. */
export function summonLimits(sp: SpellDef, slot: number) {
  const sm = sp.summon!;
  let top = sm.cr, mult = 1;
  for (const [l, v] of Object.entries(sm.up || {})) if (slot >= Number(l)) top = v;
  for (const [l, v] of Object.entries(sm.more || {})) if (slot >= Number(l)) mult = v;
  return { top, mult };
}

/** A summoning spell: real creatures from the library (the campaign's own entry of that name, else one made from
 *  shared/summons.ts) appear around the aimed square (or the caster), on the caster's side and under its command
 *  (Character.owner: its player, else the AI or the engine plays them); in a fight they act right after the caster. */
export function summon(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, a: { at?: [number, number]; pick?: string }) {
  const s = ctx.state, sm = sp.summon!, { top, mult } = summonLimits(sp, slot), g = scene(s).grid;
  const list = summonable(sm.from).filter(x => x.cr <= top);
  const said = a.pick?.toLowerCase().trim();
  const lib = said ? Object.values(s.library).find(t => (t.id === said || t.sheet.name.toLowerCase() === said) && (crValue(t.cr) ?? 99) <= top) : undefined;
  const x = lib ? undefined : said ? list.find(y => y.id === said.replace(/[\s_]+/g, '-') || y.name.toLowerCase() === said) : list[0];
  if (!lib && !x) return refuse('err.noSummon', { cr: crText(top), list: list.slice(0, 12).map(y => y.name).join(', ') });
  let at: [number, number] = [me.x, me.y];
  if (a.at) {
    at = [Math.round(a.at[0]), Math.round(a.at[1])];
    const d = pointFt(s, me, at);
    if (d > (sp.range || 30)) return refuse('err.tooFarFor', { d, what: title(key), ft: sp.range || 30 });
  }
  // one familiar at a time: casting Find Familiar again sends the old one away (the new one takes its place)
  if (sm.from === 'familiar' || sm.from === 'chain') dismissFamiliar(ctx, c);
  // Summon Construct: the spirit's numbers come from the slot and the caster's spell attack, made fresh each cast
  const tpl = lib || (sm.spirit ? (s.library[`summon-${x!.id}`] = spiritTemplate(x!, slot, statsOf(c).spellAtk, c.side)) : (s.library[`summon-${x!.id}`] ??= summonTemplate(x!, c.side)));
  // a summon-<id> entry made before its creature had a sprite gets it now (the campaign's own entries keep theirs)
  if (tpl.id.startsWith('summon-') && !tpl.sheet.sprite) {
    const sprite = list.find(y => `summon-${y.id}` === tpl.id)?.sprite;
    if (sprite) tpl.sheet.sprite = sprite;
  }
  const n = Math.min(8, summonCount(top, lib ? crValue(lib.cr) ?? top : x!.cr, sm.n, mult));
  const size = sizeCells(sizeSquares(tpl.size), g);
  const ids: Id[] = [];
  const mine = s.combat?.order.findIndex(o => tokenOf(s, o.tokenId)?.charId === c.id) ?? -1;
  for (let i = 0; i < n; i++) {
    const spot = freeNear(ctx, at[0], at[1], size, undefined, 8);
    if (!spot) break;
    const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, tid = `t${id.slice(1)}`;
    const same = Object.values(s.characters).filter(y => y.libraryId === tpl.id).length;
    const sheet = structuredClone(tpl.sheet);
    if (same) sheet.name = `${tpl.sheet.name} ${same + 1}`;
    s.characters[id] = { id, kind: 'npc', side: c.side, sheet, libraryId: tpl.id, conditions: [], owner: c.id };
    scene(s).tokens[tid] = { id: tid, charId: id, x: spot[0], y: spot[1], size };
    ctx.emit({ type: 'fx', fx: key, at: spot });
    ids.push(id);
    if (s.combat && mine >= 0) {
      // they act on the caster's initiative, right after it
      const cb = s.combat, cur = cb.order[cb.turn]?.tokenId;
      cb.order.splice(mine + 1 + i, 0, { tokenId: tid, init: cb.order[mine].init });
      cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
      cb.economy[id] = { action: true, bonus: true, reaction: true, moved: 0, creative: 0 };
    }
  }
  if (!ids.length) return refuse('err.squareTaken');
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', at });
  ctx.log('act', msg('log.summoned', { names: ids.map(id => name(s.characters[id])).join(', ') }), { who: name(c) });
  return { data: { summoned: ids.map(id => name(s.characters[id])) }, hold: { targets: [] as Id[], summoned: ids } };
}

/** Spiritual Weapon: a weapon on the map that strikes from where it floats. The cast puts it next to the target (or
 *  on the aimed square); the repeat moves it up to 20 ft first. */
export function weaponStrike(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[], a: { at?: [number, number] }, again: boolean, dmg: string) {
  const s = ctx.state, st = statsOf(c), g = scene(s).grid, e = again ? c.effects?.find(y => y.spell === key) : undefined;
  const t = targets[0], tc = t && charOfToken(s, t.id);
  if (!t || !tc) return refuse('err.pickTarget');
  if (has(tc, 'dead')) return refuse('err.pickLiving');
  let w = e?.marker ? scene(s).tokens[e.marker] : undefined;
  const reach = again ? 20 : sp.range || 60, from = w || me;
  // where it goes: the aimed square, else the free square next to the target closest to it
  let to = a.at ? ([Math.round(a.at[0]), Math.round(a.at[1])] as [number, number]) : undefined;
  if (!to) {
    const unit = perSquare(g), opts: [number, number][] = [];
    for (let dy = -unit; dy <= t.size; dy += unit) for (let dx = -unit; dx <= t.size; dx += unit) {
      const q: [number, number] = [t.x + dx, t.y + dy];
      if (q[0] >= 0 && q[1] >= 0 && q[0] < g.cols && q[1] < g.rows && gap(s, { x: q[0], y: q[1], size: unit }, t) <= adjFt(s)) opts.push(q);
    }
    const eu = (p: [number, number]) => Math.hypot(p[0] - from.x, p[1] - from.y);
    to = opts.sort((p, q) => pointFt(s, from, p) - pointFt(s, from, q) || eu(p) - eu(q))[0];
  }
  if (!to) return refuse('err.pickSquare');
  const d = pointFt(s, from, to);
  if (d > reach && !(w && w.x === to[0] && w.y === to[1])) return refuse('err.tooFarFor', { d, what: title(key), ft: reach });
  const size = perSquare(g);
  if (!w) {
    const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    w = scene(s).tokens[id] = { id, name: title(key), x: to[0], y: to[1], size };
    ctx.log('act', msg('log.weaponAppears', { _sp: spKey(key) }), { who: name(c) });
  } else if (w.x !== to[0] || w.y !== to[1]) {
    ctx.emit({ type: 'walk', token: w.id, path: [[w.x, w.y], to] });
    Object.assign(w, { x: to[0], y: to[1] });
  }
  const far = gap(s, w, t);
  if (far > adjFt(s)) return refuse('err.tooFarFromIt', { name: name(tc), d: far, _sp: spKey(key), ft: adjFt(s) });
  const h = attackRoll(ctx, c, w, tc, t, { name: title(key), bonus: st.spellAtk, dmg, type: sp.type || '', melee: true, spell: true });
  settle(ctx, `${name(c)}: ${title(key)} -> ${name(tc)}`, [h]);
  return { data: { target: name(tc), hit: !h.miss, crit: !!h.crit, damage: h.damage, at: [w.x, w.y] }, hold: { targets: [] as Id[], marker: w.id } };
}

/** Grasping Vine: where the vine is (its marker; the aimed square on the cast, else next to the caster toward the target). */
export function vineAt(ctx: Ctx, c: Character, me: Token, key: string, target: Token | undefined, at?: [number, number]): Token | string {
  const s = ctx.state, e = c.effects?.find(y => y.spell === key);
  const old = e?.marker ? scene(s).tokens[e.marker] : undefined;
  if (old) return old;
  let to = at ? ([Math.round(at[0]), Math.round(at[1])] as [number, number]) : undefined;
  if (to && pointFt(s, me, to) > (SPELLS[key].range || 30)) return refuse('err.tooFarFor', { d: pointFt(s, me, to), what: title(key), ft: SPELLS[key].range || 30 });
  if (!to && target) {
    const dx = Math.sign(target.x - me.x), dy = Math.sign(target.y - me.y), u = perSquare(scene(s).grid);
    to = [me.x + dx * u * (dx > 0 ? me.size / u : 1), me.y + dy * u * (dy > 0 ? me.size / u : 1)];
  }
  to ??= [me.x, me.y];
  const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return (scene(s).tokens[id] = { id, name: title(key), x: to[0], y: to[1], size: perSquare(scene(s).grid) });
}

/** Where a teleport's passenger lands: the free spot nearest to the caster's new square (Dimension Door). */
export function landNear(ctx: Ctx, me: Token, rider: Token) {
  return freeNear(ctx, me.x, me.y, rider.size, rider.id, 2);
}

/** Otiluke's Resilient Sphere: nothing gets through between the creature inside and anyone else. */
export function sealed(a: Character, b: Character) {
  return a.id !== b.id && (has(a, 'sphered') || has(b, 'sphered'));
}

/** A target leaves an effect (it saved, broke free, the spell ended): what the spell changed on it comes back. */
export function targetFreed(ctx: Ctx, x: Character, e: SpellEffect, id: Id) {
  const s = ctx.state, c = s.characters[id];
  if (!c) return;
  const side = e.sides?.[id];
  if (side) {
    c.side = side;
    delete e.sides![id];
    if (c.owner === x.id) delete c.owner;
  }
  if (e.spell === 'calm emotions') for (const k of ['charmed', 'frightened']) if (condHeld(ctx, id, k, e)) addCond(c, k); // suppressed charms come back
  const sp = SPELLS[e.spell];
  if (sp?.control === 'polymorph' && c.form?.full) {
    revert(ctx, c);
    ctx.log('act', msg('log.polymorphBack', { name: name(c) }));
  }
  const was = e.sizes?.[id], t = tokenOfChar(s, id);
  if (was !== undefined && t) {
    t.size = was;
    delete e.sizes![id];
  }
  const away = e.away?.[id];
  if (away) {
    delete e.away![id];
    // Banishment held for its whole duration: a creature from another plane stays there
    if (e.full && sp?.control === 'banish' && /celestial|elemental|fey|fiend/.test(typeOf(s, c))) return void ctx.log('act', msg('log.banishGone', { name: name(c) }));
    const sc = s.scenes[away.scene] || scene(s);
    const spot = sc.id === s.activeScene ? freeNear(ctx, away.token.x, away.token.y, away.token.size, away.token.id) : [away.token.x, away.token.y];
    if (!spot) return;
    sc.tokens[away.token.id] = { ...away.token, x: spot[0], y: spot[1] };
    ctx.log('act', msg('log.banishBack', { name: name(c) }));
  }
}
