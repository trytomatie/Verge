// Fight flow (initiative, turns, economy), the action bar (`use`), death saves, rests, creative actions
// and the DM's rulings. Automatic judging: the engine rolls, applies and logs at once (see core.settle).
import type { HotbarEntry, Throwable } from '../../shared/rules-api.ts';
import type { Attack, Character, Id, Token } from '../../shared/types.ts';
import { buildEntries, FEATURES, isUndead, pickThrowable, slotFor, turnBlock, turnInfo, used, usesLeft, useUpItem, weaponsOf } from '../../shared/hotbar.ts';
import { SPELLS, cantripScale, checkBonus, skillKey, skillLabel, splitDmg, statsOf, title, weaponInfo, scaleDice } from '../../shared/spells.ts';
import { msg, nest } from '../../shared/i18n/index.ts';
import { charOfToken, controls, isDmSide, markDown, newId, refuse, scene, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import { pathFeet, reachable, segmentClear } from '../../shared/collision.ts';
import {
  addCond, attackRoll, bodies, damage, dropConds, freeAt, freshEconomy, ftPer, gap, has, heal, hostile, inArea, isFightCond, isOut,
  name, natOf, rollEv, saveRoll, setDead, settle, signed, skillMsg, stamp, walk, applyHit, type Hit,
} from './core.ts';

type Refusal = string;
const isRefusal = (x: unknown): x is Refusal => typeof x === 'string';

/* ----------------------------------------------------------------- turns */

function current(ctx: Ctx) {
  const cb = ctx.state.combat!;
  const tok = tokenOf(ctx.state, cb.order[cb.turn]?.tokenId);
  return { tok, c: tok ? charOfToken(ctx.state, tok.id) : undefined };
}

/** The start of a creature's turn: a fresh economy (the creative charges stay), Dodge and Reckless end. */
function startTurn(ctx: Ctx) {
  const s = ctx.state, cb = s.combat!;
  const { tok, c } = current(ctx);
  if (!tok) return;
  if (c) {
    cb.economy[c.id] = { ...freshEconomy(s), creative: cb.economy[c.id]?.creative ?? s.settings.creativeCharges };
    dropConds(c, x => x === 'dodging' || x === 'reckless');
  }
  ctx.emit({ type: 'turn', token: tok.id, name: c ? name(c) : tok.name || '?' });
}

/** Ends the current turn and moves on, skipping the dead and tokens no longer on the map. */
export function advance(ctx: Ctx) {
  const s = ctx.state, cb = s.combat!;
  const { c } = current(ctx);
  if (c) dropConds(c, x => x === 'dashing' || x === 'disengaged');
  for (let i = 0; i < cb.order.length; i++) {
    cb.turn++;
    if (cb.turn >= cb.order.length) {
      cb.turn = 0;
      cb.round++;
      ctx.log('sys', msg('log.round', { round: cb.round }));
    }
    const next = current(ctx);
    if (next.tok && !(next.c && has(next.c, 'dead'))) break;
  }
  startTurn(ctx);
  const n = current(ctx);
  return { token: n.tok?.id, name: n.c ? name(n.c) : n.tok?.name, kind: n.c?.kind, player: n.c?.player, round: cb.round };
}

/* --------------------------------------------------------------- helpers */

function target(ctx: Ctx, targets: Token[], what = 'a target'): { t: Token; c: Character } | Refusal {
  const t = targets[0];
  if (!t) return refuse(what === 'an ally' ? 'err.pickAlly' : 'err.pickTarget');
  const c = charOfToken(ctx.state, t.id);
  if (!c) return refuse('err.notCreature');
  return { t, c };
}
const liveTarget = (ctx: Ctx, targets: Token[]) => {
  const r = target(ctx, targets);
  if (!isRefusal(r) && has(r.c, 'dead')) return refuse('err.alreadyDead', { name: name(r.c) });
  return r;
};
const tooFar = (ctx: Ctx, me: Token, t: Token, ft: number, what: string) => {
  const d = gap(ctx.state, me, t);
  return d > ft ? refuse('err.tooFarTo', { name: nameOfTok(ctx, t), d, what, ft }) : undefined;
};
const nameOfTok = (ctx: Ctx, t: Token) => charOfToken(ctx.state, t.id)?.sheet.name || t.name || '?';

/** BG3-style: a target out of range makes you walk straight toward it (around walls on the shortest square
 *  path) until it is in range, within the movement you have left (in a fight; out of one, up to twice your
 *  speed). Refuses if that's not enough;
 *  the table rolls the walk back with the refusal. */
function approach(ctx: Ctx, c: Character, me: Token, t: Token, rangeFt: number): Result {
  const s = ctx.state;
  if (gap(s, me, t) <= rangeFt) return;
  const fp = ftPer(s);
  const eco = s.combat?.economy[c.id];
  const speed = c.sheet.speed * (has(c, 'dashing') ? 2 : 1);
  const budget = s.combat ? Math.max(0, speed - (eco?.moved || 0)) : speed * 2; // feet
  const dx = t.x + (t.size - 1) / 2 - (me.x + (me.size - 1) / 2), dy = t.y + (t.size - 1) / 2 - (me.y + (me.size - 1) / 2);
  const len = Math.hypot(dx, dy) || 1;
  const p = { x: me.x, y: me.y, size: me.size };
  for (let i = 0; i * 0.05 <= budget / fp + 1e-9; i++) {
    const k = i / 20; // integer steps: no floating drift past the stopping point
    p.x = Math.round((me.x + (dx / len) * k) * 100) / 100;
    p.y = Math.round((me.y + (dy / len) * k) * 100) / 100;
    if (gap(s, p, t) <= rangeFt) break;
  }
  if (gap(s, p, t) <= rangeFt && segmentClear(scene(s), me, p, me.size)) {
    const { x, y } = p;
    if (eco) eco.moved += Math.hypot(x - me.x, y - me.y) * fp;
    walk(ctx, me, x, y, false);
    return;
  }
  // a wall in the way (or the grid's diagonals reach further): the shortest square path into range
  const to = reachable(scene(s), me, me.size, budget)
    .filter(q => gap(s, { ...q, size: me.size }, t) <= rangeFt)
    .sort((a, b) => a.steps - b.steps)[0];
  if (!to) return refuse('err.cantReach', { name: nameOfTok(ctx, t), ft: Math.floor(budget) });
  const path = to.path();
  if (path[0][0] !== me.x || path[0][1] !== me.y) path.unshift([me.x, me.y]);
  const feet = pathFeet(path, fp);
  if (feet > budget + 0.01) return refuse('err.cantReach', { name: nameOfTok(ctx, t), ft: Math.floor(budget) });
  if (eco) eco.moved += feet;
  walk(ctx, me, to.x, to.y, false, path);
}

/** A weapon attack (players' bar and monsters alike): reach, range, long range, then the roll. */
export function weaponAttack(ctx: Ctx, c: Character, me: Token, w: Attack, t: Token): Result {
  const tc = charOfToken(ctx.state, t.id);
  if (!tc) return refuse('err.notCreature');
  if (t.id === me.id) return refuse('err.attackSelf');
  if (has(tc, 'dead')) return refuse('err.alreadyDead', { name: name(tc) });
  const wi = weaponInfo(w);
  const dist = gap(ctx.state, me, t);
  let melee = wi.reach > 0, longRange = false;
  if (dist > wi.reach) {
    if (!wi.range) return refuse('err.outOfReach', { name: name(tc), d: dist, what: w.name, reach: wi.reach });
    if (dist > wi.range[1]) return refuse('err.outOfRange', { name: name(tc), d: dist, what: w.name, near: wi.range[0], far: wi.range[1] });
    melee = false;
    longRange = dist > wi.range[0];
  }
  const { expr, type } = splitDmg(w.damage);
  const hit = attackRoll(ctx, c, me, tc, t, { name: w.name, bonus: w.bonus, dmg: expr, type, melee, finesse: wi.finesse, longRange });
  settle(ctx, `${name(c)}: ${w.name} -> ${name(tc)}`, [hit]);
  return { data: { target: name(tc), hit: !hit.miss, crit: !!hit.crit, damage: hit.damage } };
}

/** Throw: a ranged attack with a thrown weapon, an inventory item (used up) or something nearby. */
function throwIt(ctx: Ctx, c: Character, me: Token, o: Throwable, targets: Token[]): Result {
  const r = liveTarget(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.t.id === me.id) return refuse('err.attackSelf');
  const dist = gap(ctx.state, me, r.t);
  if (dist > o.longFt) return refuse('err.outOfRange', { name: name(r.c), d: dist, what: o.name, near: o.rangeFt, far: o.longFt });
  const { expr, type } = splitDmg(o.dmg);
  const harmless = o.undeadOnly && !isUndead(r.c); // holy water only burns fiends and undead
  const hit = attackRoll(ctx, c, me, r.c, r.t, { name: o.name, bonus: o.hit, dmg: harmless ? '0' : expr, type, melee: false, longRange: dist > o.rangeFt });
  ctx.emit({ type: 'fx', fx: o.fx, from: me.id, to: r.t.id });
  if (o.consumed) useUpItem(c.sheet.inventory, Number(o.id.slice(4)));
  // shortcut: a thrown weapon stays in hand (no pick-up tracking), track it when inventory has quantities
  settle(ctx, `${name(c)}: ${o.name} -> ${name(r.c)}`, [hit]);
  return { data: { target: name(r.c), item: o.name, hit: !hit.miss, crit: !!hit.crit, damage: hit.damage } };
}

function aimPoint(me: Token, a: { at?: [number, number]; dir?: string }): [number, number] | undefined {
  if (Array.isArray(a.at) && a.at.length === 2) return [Math.round(Number(a.at[0])), Math.round(Number(a.at[1]))];
  const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[String(a.dir)] as [number, number] | undefined;
  return d ? [me.x + d[0] * me.size, me.y + d[1] * me.size] : undefined;
}

/* ---------------------------------------------------------------- spells */

function castSpell(ctx: Ctx, c: Character, me: Token, key: string, targets: Token[], a: { at?: [number, number]; dir?: string }): Result {
  const s = ctx.state, sp = SPELLS[key], st = statsOf(c), who = name(c), nm = title(key);
  let dmg = sp.dmg ? scaleDice(sp.dmg, sp.lvl === 0 ? cantripScale(st.level) : 1) : '';
  if (dmg && sp.mod && st.castMod) dmg += signed(st.castMod);
  const cast = (target?: Token, at?: [number, number]) => {
    ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: target?.id, at });
    ctx.emit({ type: 'fx', fx: key, from: me.id, to: target?.id, at });
  };
  const inRange = (list: Token[]) => list.map(t => tooFar(ctx, me, t, sp.range || 5, nm)).find(Boolean);
  const many = () => [...new Set(targets)].slice(0, sp.count || 1);

  switch (sp.kind) {
    case 'atk': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.t.id === me.id) return refuse('err.attackSelf');
      const far = inRange([r.t]);
      if (far) return far;
      const hit = attackRoll(ctx, c, me, r.c, r.t, { name: nm, bonus: st.spellAtk, dmg, type: sp.type || '', melee: (sp.range || 5) <= 5, spell: true });
      settle(ctx, `${who}: ${nm} -> ${name(r.c)}`, [hit]);
      return { data: { target: name(r.c), hit: !hit.miss, crit: !!hit.crit, damage: hit.damage } };
    }
    case 'save': {
      const list = many();
      if (!list.length) return refuse('err.pickTarget');
      const far = inRange(list);
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x || has(x, 'dead'))) return refuse('err.pickLiving');
      let rolled = 0;
      if (dmg) {
        // Toll the Dead: the bigger die against a wounded target
        const wounded = sp.hurt && chars[0]!.sheet.hp.cur < chars[0]!.sheet.hp.max;
        rolled = Math.max(0, rollEv(ctx, who, `${nm} damage`, wounded ? scaleDice(sp.hurt!, cantripScale(st.level)) : dmg).total);
      }
      list.forEach(t => cast(t));
      return saves(ctx, c, nm, sp, chars as Character[], rolled, st.spellDc);
    }
    case 'area': {
      const at = sp.origin === 'self' && sp.shape === 'circle' ? [me.x, me.y] as [number, number] : aimPoint(me, a);
      if (!at) return refuse('err.aim');
      if (sp.origin === 'point') {
        const far = Math.max(Math.abs(at[0] - me.x), Math.abs(at[1] - me.y)) * ftPer(s);
        if (far > (sp.range || 0)) return refuse('err.tooFarFor', { d: far, what: nm, ft: sp.range || 0 });
      }
      const inside = bodies(s).filter(b => !has(b.c, 'dead') && inArea(s, sp.shape!, sp.size!, sp.origin!, me, at, b.t));
      cast(undefined, at);
      if (!inside.length) {
        ctx.log('act', msg('log.castsNobody', { spell: nm }), { who });
        return { data: { targets: [] } };
      }
      if (key === 'sleep') {
        let pool = rollEv(ctx, who, 'Sleep (HP)', dmg).total;
        const hits: Hit[] = [];
        for (const b of inside.filter(b => !isOut(b.c)).sort((x, y) => x.c.sheet.hp.cur - y.c.sheet.hp.cur)) {
          if (b.c.sheet.hp.cur > pool) break;
          pool -= b.c.sheet.hp.cur;
          hits.push({ char: b.c.id, damage: 0, cond: 'asleep' });
        }
        ctx.log('act', hits.length ? msg('log.sleep', { names: hits.map(h => name(s.characters[h.char])).join(', ') }) : msg('log.sleepNone'), { who });
        settle(ctx, `${who}: Sleep`, hits);
        return { data: { asleep: hits.map(h => name(s.characters[h.char])) } };
      }
      const rolled = dmg ? Math.max(0, rollEv(ctx, who, `${nm} damage`, dmg).total) : 0;
      return saves(ctx, c, nm, sp, inside.map(b => b.c), rolled, st.spellDc);
    }
    case 'auto': {
      // Magic Missile: one dart per listed target, repeats allowed; the darts share one damage roll
      const list = targets.length ? targets : [];
      if (!list.length) return refuse('err.pickTarget');
      const far = inRange(list);
      if (far) return far;
      const n = sp.count || 1;
      const darts = Array.from({ length: n }, (_, i) => list[Math.min(i, list.length - 1)]);
      const each = rollEv(ctx, who, `${nm} (each dart)`, dmg).total;
      const per = new Map<Id, number>();
      for (const t of darts) {
        const tc = charOfToken(s, t.id);
        if (!tc || has(tc, 'dead')) return refuse('err.pickLiving');
        per.set(tc.id, (per.get(tc.id) || 0) + each);
        cast(t);
      }
      ctx.log('act', msg('log.castsDarts', { spell: nm, hits: [...per].map(([id, d]) => `${name(s.characters[id])} ${d}`).join(', '), type: String(sp.type) }), { who });
      settle(ctx, `${who}: ${nm}`, [...per].map(([char, d]) => ({ char, damage: d, type: sp.type })));
      return { data: { damage: Object.fromEntries([...per].map(([id, d]) => [name(s.characters[id]), d])) } };
    }
    case 'heal': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (has(r.c, 'dead')) return refuse('err.isDead', { name: name(r.c) });
      const far = inRange([r.t]);
      if (far) return far;
      const amount = Math.max(1, rollEv(ctx, who, `${nm} -> ${name(r.c)}`, `${dmg}${signed(st.castMod + (st.life ? 2 + sp.lvl : 0))}`).total);
      cast(r.t);
      heal(ctx, r.c, amount, nm);
      return { data: { target: name(r.c), healed: amount } };
    }
    case 'buff': {
      const list = targets.length ? many() : [me];
      const far = inRange(list.filter(t => t !== me));
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id)).filter(Boolean) as Character[];
      if (key === 'spare the dying' && !chars.every(x => has(x, 'down'))) return refuse('err.spareTheDying');
      for (const x of chars) {
        if (sp.cond) addCond(x, sp.cond);
        if (key === 'aid') (x.sheet.hp.max += 5), (x.sheet.hp.cur += 5);
      }
      list.forEach(t => cast(t));
      // shortcut: "themself" in a list with others and the spell's text stay English
      const note = sp.text ? ` (${sp.text})` : '';
      ctx.log('act', chars.length === 1 && chars[0] === c ? msg('log.castsOnSelf', { spell: nm, note }) : msg('log.castsOn', { spell: nm, targets: chars.map(x => (x === c ? 'themself' : name(x))).join(', '), note }), { who });
      return { data: { targets: chars.map(name) } };
    }
    case 'mark': {
      let on = '*';
      if (!sp.self) {
        const r = liveTarget(ctx, targets);
        if (isRefusal(r)) return r;
        const far = tooFar(ctx, me, r.t, sp.range || 90, nm);
        if (far) return far;
        on = r.t.id;
      }
      dropConds(c, x => x.startsWith(`mark:${key}:`));
      c.conditions.push(`mark:${key}:${on}`);
      cast(on === '*' ? undefined : tokenOf(s, on));
      ctx.log('act', on === '*' ? msg('log.castsText', { spell: nm, text: String(sp.text) }) : msg('log.castsOnText', { spell: nm, target: nameOfTok(ctx, tokenOf(s, on)!), text: String(sp.text) }), { who });
      return { data: { mark: nm } };
    }
    case 'move': {
      const at = aimPoint(me, a);
      if (!at) return refuse('err.pickSquare');
      const far = Math.max(Math.abs(at[0] - me.x), Math.abs(at[1] - me.y)) * ftPer(s);
      if (far > (sp.range || 0)) return refuse('err.tooFarFor', { d: far, what: nm, ft: sp.range || 0 });
      if (!freeAt(s, at[0], at[1], me.size, me.id)) return refuse('err.squareTaken');
      ctx.emit({ type: 'fx', fx: key, from: me.id, at });
      // a teleport: no walking animation and no movement used
      Object.assign(me, { x: at[0], y: at[1] });
      ctx.log('act', msg('log.casts', { spell: nm }), { who });
      return { data: { at } };
    }
    default:
      cast();
      ctx.log('act', sp.text ? msg('log.castsText', { spell: nm, text: sp.text }) : msg('log.casts', { spell: nm }), { who });
      return { data: { cast: nm } };
  }
}

/** Saving throws against one damage roll: failed = full damage and the condition, saved = half or nothing. */
function saves(ctx: Ctx, c: Character, nm: string, sp: (typeof SPELLS)[string], chars: Character[], rolled: number, dc: number): Result {
  const hits: Hit[] = [];
  const out: Record<string, string> = {};
  for (const x of chars) {
    const sv = saveRoll(ctx, x, sp.save!);
    const ok = sv >= dc;
    const dmg = ok ? (sp.half ? Math.floor(rolled / 2) : 0) : rolled;
    hits.push({ char: x.id, damage: dmg, type: sp.type, cond: !ok && sp.cond ? sp.cond : undefined });
    out[name(x)] = ok ? 'saved' : 'failed';
    ctx.log('roll', msg('log.save', { spell: nm, target: name(x), sv, dc, dmg, type: sp.type ? ' ' + sp.type : '', _ab: `ab.${sp.save}`, _res: ok ? 'frag.saved' : 'frag.failed', _dmg: dmg ? 'frag.saveDmg' : '' }), { who: name(c) });
  }
  settle(ctx, `${name(c)}: ${nm}`, hits);
  return { data: { saves: out, damage: rolled } };
}

/* ------------------------------------------------- common actions, features */

function common(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[]): Result {
  const s = ctx.state, who = name(c);
  switch (id) {
    case 'talk': {
      const t = targets[0];
      if (!t || t.id === me.id) return refuse('err.pickTarget');
      const to = nameOfTok(ctx, t);
      ctx.log('act', msg('log.talksTo', { target: to }), { who });
      return { data: { talkTo: t.id, name: to } };
    }
    case 'dash':
    case 'dodge':
    case 'disengage':
      addCond(c, id === 'dash' ? 'dashing' : id === 'dodge' ? 'dodging' : 'disengaged');
      ctx.log('act', msg(`log.${id}`), { who });
      return { data: { done: id } };
    case 'hide': {
      const total = rollEv(ctx, who, 'Stealth (Hide)', `1d20${signed(checkBonus(c.sheet, 'stealth'))}`).total;
      const watchers = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c));
      const dc = Math.max(0, ...watchers.map(b => 10 + checkBonus(b.c.sheet, 'perception')));
      const ok = total >= dc;
      if (ok) addCond(c, 'hidden');
      ctx.log('roll', msg(ok ? 'log.hideOk' : 'log.hideFail', { total }), { who });
      return { data: { stealth: total, hidden: ok } };
    }
    case 'help': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.helpSelf');
      if (hostile(c, r.c)) return refuse('err.helpAllies');
      // 5e: you distract a creature within 5 ft of you; the ally gets advantage against it
      if (!bodies(s).some(b => hostile(c, b.c) && !isOut(b.c) && gap(s, me, b.t) <= ftPer(s))) return refuse('err.helpEnemy');
      addCond(r.c, 'helped');
      ctx.log('act', msg('log.helps', { target: name(r.c) }), { who });
      return { data: { helped: name(r.c) } };
    }
    case 'shove': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.shoveSelf');
      const far = tooFar(ctx, me, r.t, ftPer(s), 'Shove');
      if (far) return far;
      const mine = rollEv(ctx, who, `Shove -> ${name(r.c)}`, `1d20${signed(checkBonus(c.sheet, 'athletics'))}`).total;
      const theirs = rollEv(ctx, name(r.c), 'Resists the shove', `1d20${signed(Math.max(checkBonus(r.c.sheet, 'athletics'), checkBonus(r.c.sheet, 'acrobatics')))}`).total;
      if (mine < theirs) {
        ctx.log('roll', msg('log.shoveFail', { target: name(r.c), mine, theirs }), { who });
        return { data: { success: false } };
      }
      const nx = r.t.x + Math.sign(r.t.x - me.x), ny = r.t.y + Math.sign(r.t.y - me.y);
      const push = freeAt(s, nx, ny, r.t.size, r.t.id);
      if (push) walk(ctx, r.t, nx, ny, false);
      else addCond(r.c, 'prone');
      ctx.log('roll', msg(push ? 'log.shovePush' : 'log.shoveProne', { target: name(r.c), mine, theirs }), { who });
      return { data: { success: true, pushed: push } };
    }
  }
  return refuse('err.unknownAction');
}

function feature(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[]): Result {
  const s = ctx.state, who = name(c), st = statsOf(c);
  const f = FEATURES.find(x => x.id === id)!;
  const res = (c.resources ??= {});
  const spendUse = (n = 1) => void (f.max && (res[f.id] = used(c, f.id) + n));
  switch (id) {
    case 'second-wind': {
      const r = rollEv(ctx, who, 'Second Wind', `1d10+${st.level}`);
      heal(ctx, c, r.total, 'Second Wind');
      spendUse();
      return { data: { healed: r.total } };
    }
    case 'action-surge': {
      const eco = s.combat?.economy[c.id];
      if (eco) eco.action = true;
      spendUse();
      ctx.log('act', msg('log.surges'), { who });
      return { data: { done: id } };
    }
    case 'rage':
      addCond(c, 'raging');
      spendUse();
      ctx.emit({ type: 'anim', token: me.id, anim: 'rage' });
      ctx.log('act', msg('log.rages', nest(f.text(st.level), '_text')), { who });
      return { data: { done: id } };
    case 'reckless-attack':
      addCond(c, 'reckless');
      ctx.log('act', msg('log.reckless'), { who });
      return { data: { done: id } };
    case 'cunning-dash':
    case 'cunning-disengage':
    case 'cunning-hide':
      return common(ctx, c, me, id.slice(8), targets);
    case 'martial-arts':
      return weaponAttack(ctx, c, me, weaponsOf(c).find(w => /unarmed/i.test(w.name))!, targets[0] || me);
    case 'lay-on-hands': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (has(r.c, 'dead')) return refuse('err.isDead', { name: name(r.c) });
      const far = tooFar(ctx, me, r.t, ftPer(s), f.name);
      if (far) return far;
      const need = r.c.sheet.hp.max - r.c.sheet.hp.cur;
      if (!need) return refuse('err.fullHp', { name: name(r.c) });
      const amt = Math.min(usesLeft(c, f), need);
      spendUse(amt);
      heal(ctx, r.c, amt, f.name);
      return { data: { target: name(r.c), healed: amt } };
    }
    case 'bardic-inspiration': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.inspireSelf');
      addCond(r.c, 'inspired');
      spendUse();
      ctx.log('act', msg('log.inspires', { target: name(r.c), ...nest(f.text(st.level), '_text') }), { who });
      return { data: { inspired: name(r.c) } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/* --------------------------------------------------------------- handlers */

function spend(ctx: Ctx, c: Character, cost: HotbarEntry['cost']) {
  const eco = ctx.state.combat?.economy[c.id];
  if (!eco) return;
  if (cost === 'action') eco.action = false;
  if (cost === 'bonus') eco.bonus = false;
  if (cost === 'reaction') eco.reaction = false;
}

const charOfActor = (ctx: Ctx, id?: Id) => {
  if (id) return ctx.state.characters[id];
  if (ctx.actor.role === 'player') {
    const pid = ctx.actor.id;
    return Object.values(ctx.state.characters).find(c => c.player === pid);
  }
};

export const combatHandlers: Record<string, Handler> = {
  startCombat(ctx, a: { tokens?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM starts a fight';
    const s = ctx.state;
    if (s.combat) return 'A fight is already on';
    const list = a.tokens?.length
      ? a.tokens.map(id => tokenOf(s, id))
      : bodies(s).filter(b => !b.t.hidden && !has(b.c, 'dead')).map(b => b.t);
    if (list.some(t => !t)) return 'No such token';
    const fighters = (list as Token[]).flatMap(t => {
      const c = charOfToken(s, t.id);
      return c ? [{ t, c }] : [];
    });
    if (!fighters.length) return 'Nobody to fight';
    const rolled = fighters.map(({ t, c }) => {
      const init = rollEv(ctx, name(c), 'Initiative', `1d20${signed(c.sheet.initBonus)}`, { token: t.id }).total; // shown over its head
      dropConds(c, isFightCond);
      return { tokenId: t.id, init, dex: c.sheet.abilities.dex, c };
    });
    rolled.sort((x, y) => y.init - x.init || y.dex - x.dex);
    s.combat = { round: 1, turn: 0, order: rolled.map(r => ({ tokenId: r.tokenId, init: r.init })), economy: Object.fromEntries(rolled.map(r => [r.c.id, freshEconomy(s)])) };
    ctx.log('sys', msg('log.initiative', { order: rolled.map(r => `${name(r.c)} ${r.init}`).join(', ') }));
    startTurn(ctx);
    return { data: { order: rolled.map(r => ({ token: r.tokenId, name: name(r.c), init: r.init })) } };
  },

  /** DM: give a creature back its action / bonus action / reaction / movement / a gambit, or everything. */
  restoreEconomy(ctx, a: { char: Id; what?: 'all' | 'action' | 'bonus' | 'reaction' | 'move' | 'gambit' }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM restores actions';
    const s = ctx.state, cb = s.combat, c = s.characters[a.char];
    if (!cb) return 'No fight';
    if (!c) return 'No such character';
    const eco = (cb.economy[c.id] ||= freshEconomy(s));
    const what = a.what || 'all';
    if (what === 'all' || what === 'action') eco.action = true;
    if (what === 'all' || what === 'bonus') eco.bonus = true;
    if (what === 'all' || what === 'reaction') eco.reaction = true;
    if (what === 'all' || what === 'move') eco.moved = 0;
    if (what === 'gambit') eco.creative++;
    ctx.log('sys', msg('log.restored', { name: name(c), _what: `restore.${what}` }));
  },

  /** A newcomer joins the running fight: rolls initiative and slots in; whose turn it is stays the same. */
  joinFight(ctx, a: { token: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM adds to the fight';
    const s = ctx.state, cb = s.combat;
    if (!cb) return 'No fight';
    const t = tokenOf(s, a.token), c = t && charOfToken(s, t.id);
    if (!t || !c) return 'No such token';
    if (cb.order.some(o => o.tokenId === t.id)) return 'Already in the fight';
    const init = rollEv(ctx, name(c), 'Initiative', `1d20${signed(c.sheet.initBonus)}`, { token: t.id }).total;
    const cur = cb.order[cb.turn]?.tokenId;
    let at = cb.order.findIndex(o => o.init < init); // after everyone with the same or a higher roll
    if (at < 0) at = cb.order.length;
    cb.order.splice(at, 0, { tokenId: t.id, init });
    cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
    cb.economy[c.id] = freshEconomy(s);
    ctx.log('sys', msg('log.joins', { name: name(c), init }));
    return { data: { init } };
  },

  setInitiative(ctx, a: { order: { token: Id; init: number }[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits the order';
    const s = ctx.state, cb = s.combat;
    if (!cb) return 'No fight';
    if (!Array.isArray(a.order) || !a.order.length) return 'Give the order';
    if (a.order.some(o => !tokenOf(s, o.token))) return 'No such token';
    const cur = cb.order[cb.turn]?.tokenId;
    cb.order = a.order.map(o => ({ tokenId: o.token, init: Number(o.init) || 0 })).sort((x, y) => y.init - x.init);
    for (const o of cb.order) {
      const c = charOfToken(s, o.tokenId);
      if (c && !cb.economy[c.id]) cb.economy[c.id] = freshEconomy(s);
    }
    const i = cb.order.findIndex(o => o.tokenId === cur);
    cb.turn = Math.max(0, i);
    if (i < 0) startTurn(ctx);
  },

  nextTurn(ctx) {
    const s = ctx.state;
    if (!s.combat) return refuse('err.noFight');
    if (!isDmSide(ctx.actor) && !controls(ctx, current(ctx).c?.id)) return refuse('err.notYourTurn');
    return { data: advance(ctx) };
  },

  endCombat(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ends a fight';
    const s = ctx.state;
    if (!s.combat) return 'No fight';
    s.combat = null;
    for (const c of Object.values(s.characters)) dropConds(c, isFightCond);
    ctx.log('sys', msg('log.fightOver'));
  },

  tactics(ctx, a: { text: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets tactics';
    if (!ctx.state.combat) return 'No fight';
    ctx.state.combat.tactics = String(a.text || '').trim().slice(0, 500);
    ctx.log('sys', msg('log.tactics', { text: ctx.state.combat.tactics }), { secret: true });
  },

  use(ctx, a: { char: Id; action: string; targets?: Id[]; at?: [number, number]; dir?: string; item?: string }) {
    const s = ctx.state;
    const c = s.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const me = tokenOfChar(s, c.id);
    if (!me) return refuse('err.notOnMap', { name: name(c) });
    if (has(c, 'dead')) return refuse('err.isDead', { name: name(c) });
    if (isOut(c)) return refuse('err.downRollSave', { name: name(c) });
    const entry = buildEntries(c).find(e => e.id === a.action);
    if (!entry) return refuse('err.noEntry', { name: name(c), action: String(a.action) });
    if (entry.disabled) return entry.disabledMsg || entry.disabled;
    const player = ctx.actor.role === 'player';
    if (player) {
      const why = turnBlock(s, c, entry.cost);
      if (why) return why;
      const stuck = ['asleep', 'paralyzed'].find(x => has(c, x));
      if (stuck) return refuse('err.stuck', { name: name(c), _cond: `cond.${stuck}` });
    }
    const targets = (a.targets || []).map(id => tokenOf(s, id));
    if (targets.some(t => !t)) return refuse('err.noToken');
    const tl = targets as Token[];
    const thrown = a.action === 'act:throw' ? pickThrowable(c, a.item) : undefined;
    if (a.action === 'act:throw' && !thrown) return refuse('err.noThrowable', { item: String(a.item ?? '') });
    const rangeFt = thrown ? thrown.longFt : entry.rangeFt;
    // out of range: walk into range first (one target; area spells aim at a square instead)
    if (entry.target === 'token' && tl.length === 1 && rangeFt && tl[0].id !== me.id) {
      const moved = approach(ctx, c, me, tl[0], rangeFt);
      if (isRefusal(moved)) return moved;
    }
    const [kind, id] = [a.action.slice(0, a.action.indexOf(':')), a.action.slice(a.action.indexOf(':') + 1)];
    let r: Result;
    if (kind === 'w') {
      if (!tl[0]) return refuse('err.pickTarget');
      r = weaponAttack(ctx, c, me, weaponsOf(c)[Number(id)], tl[0]);
    } else if (kind === 'spell') {
      const lvl = SPELLS[id].lvl;
      if (lvl) {
        const slot = slotFor(c, lvl); // the entry is disabled when there is none
        (c.resources ??= {})[`slot${slot}`] = used(c, `slot${slot}`) + 1;
      }
      r = castSpell(ctx, c, me, id, tl, a);
    } else if (thrown) r = throwIt(ctx, c, me, thrown, tl);
    else if (kind === 'act') r = common(ctx, c, me, id, tl);
    else r = feature(ctx, c, me, id, tl);
    if (isRefusal(r)) return r;
    spend(ctx, c, entry.cost);
    return r;
  },

  deathSave(ctx, a: { char?: Id }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (has(c, 'dead')) return refuse('err.isDead', { name: name(c) });
    if (!has(c, 'down')) return refuse('err.notDown', { name: name(c) });
    if (has(c, 'stable')) return refuse('err.isStable', { name: name(c) });
    if (s.combat) {
      if (ctx.actor.role === 'player' && turnInfo(s).charId !== c.id) return refuse('err.deathSaveTurn');
      if (c.resources?._ds === stamp(s)) return refuse('err.alreadyRolled');
      (c.resources ??= {})._ds = stamp(s);
    }
    const r = rollEv(ctx, name(c), 'Death save', '1d20');
    const nat = natOf(r);
    const ds = (c.deathSaves ??= { ok: 0, fail: 0 });
    if (nat === 20) {
      c.sheet.hp.cur = 1;
      markDown(ctx, c);
      ctx.log('roll', msg('log.ds20'), { who: name(c) });
      const tok = tokenOfChar(s, c.id);
      if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 1, heal: true });
      return { data: { roll: nat, up: true } };
    }
    if (nat === 1) ds.fail += 2;
    else if (nat >= 10) ds.ok++;
    else ds.fail++;
    ds.fail = Math.min(3, ds.fail);
    ctx.log('roll', msg(nat === 1 ? 'log.ds1' : nat >= 10 ? 'log.dsOk' : 'log.dsFail', { ok: ds.ok, fail: ds.fail }), { who: name(c) });
    if (ds.fail >= 3) setDead(ctx, c);
    else if (ds.ok >= 3) {
      addCond(c, 'stable');
      ctx.log('act', msg('log.stable', { name: name(c) }));
    }
    return { data: { roll: nat, ...ds, dead: has(c, 'dead'), stable: has(c, 'stable') } };
  },

  rest(ctx, a: { kind: 'short' | 'long'; chars?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM calls a rest';
    const s = ctx.state;
    if (a.kind !== 'short' && a.kind !== 'long') return 'Short or long rest?';
    if (s.combat) return 'End the fight first';
    const list = a.chars?.length ? a.chars.map(id => s.characters[id]) : Object.values(s.characters).filter(c => c.kind === 'pc');
    if (list.some(c => !c)) return 'No such character';
    const rested = list.filter(c => !has(c, 'dead'));
    for (const c of rested) {
      dropConds(c, isFightCond);
      if (a.kind === 'long') {
        c.resources = {};
        Object.assign(c.sheet.hp, { cur: c.sheet.hp.max, temp: 0 });
        dropConds(c, x => x === 'down' || x === 'stable' || x === 'prone');
        c.deathSaves = undefined;
      } else {
        const res = c.resources || {};
        for (const f of FEATURES) if (f.rest === 'short') delete res[f.id];
        // warlocks get their pact slots back on a short rest
        if (statsOf(c).cls === 'warlock') for (const k of Object.keys(res)) if (k.startsWith('slot')) delete res[k];
      }
    }
    ctx.log('sys', msg(a.kind === 'long' ? 'log.longRest' : 'log.shortRest', { names: rested.map(name).join(', ') }));
    return { data: { rested: rested.map(name), kind: a.kind } };
  },

  creative(ctx, a: { char?: Id; text: string }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const text = String(a.text || '').trim().slice(0, 300);
    if (!text) return refuse('err.sayWhat');
    if (isOut(c)) return refuse('err.isDown', { name: name(c) });
    const eco = s.combat?.economy[c.id];
    if (s.combat) {
      if (ctx.actor.role === 'player' && turnInfo(s).charId !== c.id) return refuse('err.notYourTurn');
      if (eco && eco.creative <= 0) return refuse('err.noGambits');
      if (eco) eco.creative--;
    }
    const id = newId('q');
    s.queue.push({ id, kind: 'creative', text: `${name(c)}: ${text}`, from: ctx.actor.role === 'player' ? ctx.actor.id : undefined, data: { char: c.id, spent: !!eco } });
    ctx.log('act', msg('log.tries', { text }), { who: name(c) });
    return { data: { queue: id, left: eco?.creative } };
  },

  rule(ctx, a: { queue: Id; allow: boolean; check?: { skill?: string; ability?: string; dc: number }; damage?: string | number; targets?: Id[]; text?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM rules';
    const s = ctx.state;
    const q = s.queue.find(x => x.id === a.queue);
    if (!q) return 'No such queue item';
    if (q.kind !== 'creative' && q.kind !== 'ruling') return 'Nothing to rule on';
    const text = String(a.text || '').trim();
    s.queue = s.queue.filter(x => x !== q);
    if (q.kind === 'ruling') {
      const hits = (q.data as { hits: Hit[] }).hits;
      const override = a.damage === undefined || a.damage === '' ? undefined : Number(a.damage);
      if (override !== undefined && !Number.isFinite(override)) return 'Damage as a number for a ruling';
      if (a.allow) for (const h of hits) applyHit(ctx, h, h.miss ? undefined : override);
      ctx.log('act', text || msg(a.allow ? 'log.rulingStands' : 'log.rulingNone', { text: q.text }));
      return { data: { applied: !!a.allow } };
    }
    const d = q.data as { char: Id; spent: boolean };
    const c = s.characters[d.char];
    if (!c) return 'That character is gone';
    if (!a.allow) {
      const eco = s.combat?.economy[c.id];
      if (eco && d.spent) eco.creative++; // a refused idea costs nothing
      ctx.log('act', text || msg('log.ideaFails', { name: name(c) }));
      return { data: { allowed: false } };
    }
    let success = true, total: number | undefined;
    if (a.check) {
      const key = skillKey(a.check.skill || a.check.ability || '');
      const dc = Math.round(Number(a.check.dc));
      if (!key) return `Unknown skill "${a.check.skill || a.check.ability}"`;
      if (!(dc > 0)) return 'Give the DC';
      total = rollEv(ctx, name(c), `${skillLabel(key)} (DC ${dc})`, `1d20${signed(checkBonus(c.sheet, key))}`).total;
      success = total >= dc;
      ctx.log('roll', msg('log.checkDc', { total, dc, _skill: skillMsg(key), _res: success ? 'frag.success' : 'frag.failure' }), { who: name(c) });
    }
    const hurt: Record<string, number> = {};
    if (a.damage !== undefined && a.damage !== '') {
      const ts = (a.targets || []).map(id => charOfToken(s, id));
      if (!ts.length || ts.some(x => !x)) return 'Give the targets (tokens) for the damage';
      const { expr, type } = splitDmg(String(a.damage));
      if (success) {
        const n = Math.max(0, rollEv(ctx, name(c), 'Damage', expr).total);
        for (const x of ts as Character[]) {
          damage(ctx, x, n, { type: type || undefined });
          hurt[name(x)] = n;
        }
      }
    }
    if (text) ctx.log('act', text, { who: name(c) });
    return { data: { allowed: true, success, total, damage: hurt } };
  },
};
