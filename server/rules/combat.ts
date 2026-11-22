// Fight flow (initiative, turns, economy), the action bar (`use`), death saves, rests, creative actions
// and the DM's rulings. Automatic judging: the engine rolls, applies and logs at once (see core.settle).
import type { HotbarEntry } from '../../shared/rules-api.ts';
import type { Attack, Character, Id, Token } from '../../shared/types.ts';
import { buildEntries, FEATURES, slotFor, turnBlock, turnInfo, used, usesLeft, weaponsOf } from '../../shared/hotbar.ts';
import { SPELLS, cantripScale, checkBonus, skillKey, skillLabel, splitDmg, statsOf, title, weaponInfo, scaleDice } from '../../shared/spells.ts';
import { charOfToken, controls, isDmSide, markDown, newId, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import {
  addCond, attackRoll, bodies, damage, dropConds, freeAt, freshEconomy, ftPer, gap, has, heal, hostile, inArea, isFightCond, isOut,
  name, natOf, rollEv, saveRoll, setDead, settle, signed, stamp, walk, applyHit, type Hit,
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
      ctx.log('sys', `Round ${cb.round}`);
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
  if (!t) return `Pick ${what}`;
  const c = charOfToken(ctx.state, t.id);
  if (!c) return 'That is not a creature';
  return { t, c };
}
const liveTarget = (ctx: Ctx, targets: Token[]) => {
  const r = target(ctx, targets);
  if (!isRefusal(r) && has(r.c, 'dead')) return `${name(r.c)} is already dead`;
  return r;
};
const tooFar = (ctx: Ctx, me: Token, t: Token, ft: number, what: string) => {
  const d = gap(ctx.state, me, t);
  return d > ft ? `${nameOfTok(ctx, t)} is ${d} ft away (${what}: ${ft} ft)` : undefined;
};
const nameOfTok = (ctx: Ctx, t: Token) => charOfToken(ctx.state, t.id)?.sheet.name || t.name || '?';

/** A weapon attack (players' bar and monsters alike): reach, range, long range, then the roll. */
export function weaponAttack(ctx: Ctx, c: Character, me: Token, w: Attack, t: Token): Result {
  const tc = charOfToken(ctx.state, t.id);
  if (!tc) return 'That is not a creature';
  if (t.id === me.id) return 'You can\'t attack yourself';
  if (has(tc, 'dead')) return `${name(tc)} is already dead`;
  const wi = weaponInfo(w);
  const dist = gap(ctx.state, me, t);
  let melee = wi.reach > 0, longRange = false;
  if (dist > wi.reach) {
    if (!wi.range) return `${name(tc)} is ${dist} ft away (${w.name}: reach ${wi.reach} ft)`;
    if (dist > wi.range[1]) return `${name(tc)} is ${dist} ft away (${w.name}: range ${wi.range[0]}/${wi.range[1]} ft)`;
    melee = false;
    longRange = dist > wi.range[0];
  }
  const { expr, type } = splitDmg(w.damage);
  const hit = attackRoll(ctx, c, me, tc, t, { name: w.name, bonus: w.bonus, dmg: expr, type, melee, finesse: wi.finesse, longRange });
  settle(ctx, `${name(c)}: ${w.name} -> ${name(tc)}`, [hit]);
  return { data: { target: name(tc), hit: !hit.miss, crit: !!hit.crit, damage: hit.damage } };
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
      if (r.t.id === me.id) return 'You can\'t attack yourself';
      const far = inRange([r.t]);
      if (far) return far;
      const hit = attackRoll(ctx, c, me, r.c, r.t, { name: nm, bonus: st.spellAtk, dmg, type: sp.type || '', melee: (sp.range || 5) <= 5, spell: true });
      settle(ctx, `${who}: ${nm} -> ${name(r.c)}`, [hit]);
      return { data: { target: name(r.c), hit: !hit.miss, crit: !!hit.crit, damage: hit.damage } };
    }
    case 'save': {
      const list = many();
      if (!list.length) return 'Pick a target';
      const far = inRange(list);
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x || has(x, 'dead'))) return 'Pick living creatures';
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
      if (!at) return 'Aim the spell (at a square)';
      if (sp.origin === 'point') {
        const far = Math.max(Math.abs(at[0] - me.x), Math.abs(at[1] - me.y)) * ftPer(s);
        if (far > (sp.range || 0)) return `Too far: ${far} ft (${nm}: ${sp.range} ft)`;
      }
      const inside = bodies(s).filter(b => !has(b.c, 'dead') && inArea(s, sp.shape!, sp.size!, sp.origin!, me, at, b.t));
      cast(undefined, at);
      if (!inside.length) {
        ctx.log('act', `casts ${nm}: nobody in the area`, { who });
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
        ctx.log('act', `casts Sleep: ${hits.map(h => name(s.characters[h.char])).join(', ') || 'nobody'} falls asleep`, { who });
        settle(ctx, `${who}: Sleep`, hits);
        return { data: { asleep: hits.map(h => name(s.characters[h.char])) } };
      }
      const rolled = dmg ? Math.max(0, rollEv(ctx, who, `${nm} damage`, dmg).total) : 0;
      return saves(ctx, c, nm, sp, inside.map(b => b.c), rolled, st.spellDc);
    }
    case 'auto': {
      // Magic Missile: one dart per listed target, repeats allowed; the darts share one damage roll
      const list = targets.length ? targets : [];
      if (!list.length) return 'Pick a target';
      const far = inRange(list);
      if (far) return far;
      const n = sp.count || 1;
      const darts = Array.from({ length: n }, (_, i) => list[Math.min(i, list.length - 1)]);
      const each = rollEv(ctx, who, `${nm} (each dart)`, dmg).total;
      const per = new Map<Id, number>();
      for (const t of darts) {
        const tc = charOfToken(s, t.id);
        if (!tc || has(tc, 'dead')) return 'Pick living creatures';
        per.set(tc.id, (per.get(tc.id) || 0) + each);
        cast(t);
      }
      ctx.log('act', `casts ${nm}: ${[...per].map(([id, d]) => `${name(s.characters[id])} ${d}`).join(', ')} ${sp.type}`, { who });
      settle(ctx, `${who}: ${nm}`, [...per].map(([char, d]) => ({ char, damage: d, type: sp.type })));
      return { data: { damage: Object.fromEntries([...per].map(([id, d]) => [name(s.characters[id]), d])) } };
    }
    case 'heal': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (has(r.c, 'dead')) return `${name(r.c)} is dead`;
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
      if (key === 'spare the dying' && !chars.every(x => has(x, 'down'))) return 'Spare the Dying is for a creature at 0 HP';
      for (const x of chars) {
        if (sp.cond) addCond(x, sp.cond);
        if (key === 'aid') (x.sheet.hp.max += 5), (x.sheet.hp.cur += 5);
      }
      list.forEach(t => cast(t));
      ctx.log('act', `casts ${nm} on ${chars.map(x => (x === c ? 'themself' : name(x))).join(', ')}${sp.text ? ` (${sp.text})` : ''}`, { who });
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
      ctx.log('act', `casts ${nm}${on === '*' ? '' : ` on ${nameOfTok(ctx, tokenOf(s, on)!)}`}: ${sp.text}`, { who });
      return { data: { mark: nm } };
    }
    case 'move': {
      const at = aimPoint(me, a);
      if (!at) return 'Pick a square to land on';
      const far = Math.max(Math.abs(at[0] - me.x), Math.abs(at[1] - me.y)) * ftPer(s);
      if (far > (sp.range || 0)) return `Too far: ${far} ft (${nm}: ${sp.range} ft)`;
      if (!freeAt(s, at[0], at[1], me.size, me.id)) return 'That square is taken';
      ctx.emit({ type: 'fx', fx: key, from: me.id, at });
      // a teleport: no walking animation and no movement used
      Object.assign(me, { x: at[0], y: at[1] });
      ctx.log('act', `casts ${nm}`, { who });
      return { data: { at } };
    }
    default:
      cast();
      ctx.log('act', `casts ${nm}${sp.text ? `: ${sp.text}` : ''}`, { who });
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
    ctx.log('roll', `${nm} -> ${name(x)}: ${sp.save!.toUpperCase()} save ${sv} vs DC ${dc}, ${ok ? 'saved' : 'failed'}${dmg ? `, ${dmg} ${sp.type || ''}`.trimEnd() : ''}`, { who: name(c) });
  }
  settle(ctx, `${name(c)}: ${nm}`, hits);
  return { data: { saves: out, damage: rolled } };
}

/* ------------------------------------------------- common actions, features */

function common(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[]): Result {
  const s = ctx.state, who = name(c);
  switch (id) {
    case 'dash':
    case 'dodge':
    case 'disengage':
      addCond(c, id === 'dash' ? 'dashing' : id === 'dodge' ? 'dodging' : 'disengaged');
      ctx.log('act', id === 'dash' ? 'dashes (double movement this turn)' : id === 'dodge' ? 'dodges (attacks against them have disadvantage)' : 'disengages', { who });
      return { data: { done: id } };
    case 'hide': {
      const total = rollEv(ctx, who, 'Stealth (Hide)', `1d20${signed(checkBonus(c.sheet, 'stealth'))}`).total;
      const watchers = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c));
      const dc = Math.max(0, ...watchers.map(b => 10 + checkBonus(b.c.sheet, 'perception')));
      const ok = total >= dc;
      if (ok) addCond(c, 'hidden');
      ctx.log('roll', `Hide: Stealth ${total}, ${ok ? 'hidden' : 'spotted'}`, { who });
      return { data: { stealth: total, hidden: ok } };
    }
    case 'help': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return 'Help someone else';
      if (hostile(c, r.c)) return 'Help is for allies';
      // 5e: you distract a creature within 5 ft of you; the ally gets advantage against it
      if (!bodies(s).some(b => hostile(c, b.c) && !isOut(b.c) && gap(s, me, b.t) <= ftPer(s))) return 'Help needs an enemy within 5 ft of you';
      addCond(r.c, 'helped');
      ctx.log('act', `helps ${name(r.c)} (advantage on their next attack)`, { who });
      return { data: { helped: name(r.c) } };
    }
    case 'shove': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return 'You can\'t shove yourself';
      const far = tooFar(ctx, me, r.t, ftPer(s), 'Shove');
      if (far) return far;
      const mine = rollEv(ctx, who, `Shove -> ${name(r.c)}`, `1d20${signed(checkBonus(c.sheet, 'athletics'))}`).total;
      const theirs = rollEv(ctx, name(r.c), 'Resists the shove', `1d20${signed(Math.max(checkBonus(r.c.sheet, 'athletics'), checkBonus(r.c.sheet, 'acrobatics')))}`).total;
      if (mine < theirs) {
        ctx.log('roll', `Shove -> ${name(r.c)}: ${mine} vs ${theirs}, fails`, { who });
        return { data: { success: false } };
      }
      const nx = r.t.x + Math.sign(r.t.x - me.x), ny = r.t.y + Math.sign(r.t.y - me.y);
      const push = freeAt(s, nx, ny, r.t.size, r.t.id);
      if (push) walk(ctx, r.t, nx, ny, false);
      else addCond(r.c, 'prone');
      ctx.log('roll', `Shove -> ${name(r.c)}: ${mine} vs ${theirs}, ${push ? 'pushed 5 ft' : 'knocked prone'}`, { who });
      return { data: { success: true, pushed: push } };
    }
  }
  return 'Unknown action';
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
      ctx.log('act', 'surges: one more action this turn', { who });
      return { data: { done: id } };
    }
    case 'rage':
      addCond(c, 'raging');
      spendUse();
      ctx.emit({ type: 'anim', token: me.id, anim: 'rage' });
      ctx.log('act', `RAGES! (${f.text(st.level)})`, { who });
      return { data: { done: id } };
    case 'reckless-attack':
      addCond(c, 'reckless');
      ctx.log('act', 'attacks recklessly', { who });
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
      if (has(r.c, 'dead')) return `${name(r.c)} is dead`;
      const far = tooFar(ctx, me, r.t, ftPer(s), f.name);
      if (far) return far;
      const need = r.c.sheet.hp.max - r.c.sheet.hp.cur;
      if (!need) return `${name(r.c)} is at full HP`;
      const amt = Math.min(usesLeft(c, f), need);
      spendUse(amt);
      heal(ctx, r.c, amt, f.name);
      return { data: { target: name(r.c), healed: amt } };
    }
    case 'bardic-inspiration': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return 'Inspire someone else';
      addCond(r.c, 'inspired');
      spendUse();
      ctx.log('act', `inspires ${name(r.c)} (${f.text(st.level)})`, { who });
      return { data: { inspired: name(r.c) } };
    }
  }
  return `${f.name} is added by itself`;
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
      const init = rollEv(ctx, name(c), 'Initiative', `1d20${signed(c.sheet.initBonus)}`).total;
      dropConds(c, isFightCond);
      return { tokenId: t.id, init, dex: c.sheet.abilities.dex, c };
    });
    rolled.sort((x, y) => y.init - x.init || y.dex - x.dex);
    s.combat = { round: 1, turn: 0, order: rolled.map(r => ({ tokenId: r.tokenId, init: r.init })), economy: Object.fromEntries(rolled.map(r => [r.c.id, freshEconomy(s)])) };
    ctx.log('sys', `Initiative: ${rolled.map(r => `${name(r.c)} ${r.init}`).join(', ')}`);
    startTurn(ctx);
    return { data: { order: rolled.map(r => ({ token: r.tokenId, name: name(r.c), init: r.init })) } };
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
    if (!s.combat) return 'No fight';
    if (!isDmSide(ctx.actor) && !controls(ctx, current(ctx).c?.id)) return 'Not your turn';
    return { data: advance(ctx) };
  },

  endCombat(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ends a fight';
    const s = ctx.state;
    if (!s.combat) return 'No fight';
    s.combat = null;
    for (const c of Object.values(s.characters)) dropConds(c, isFightCond);
    ctx.log('sys', 'The fight is over');
  },

  tactics(ctx, a: { text: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets tactics';
    if (!ctx.state.combat) return 'No fight';
    ctx.state.combat.tactics = String(a.text || '').trim().slice(0, 500);
    ctx.log('sys', `Tactics: ${ctx.state.combat.tactics}`, { secret: true });
  },

  use(ctx, a: { char: Id; action: string; targets?: Id[]; at?: [number, number]; dir?: string }) {
    const s = ctx.state;
    const c = s.characters[a.char];
    if (!c) return 'No such character';
    if (!controls(ctx, c.id)) return 'Not your character';
    const me = tokenOfChar(s, c.id);
    if (!me) return `${name(c)} is not on the map`;
    if (has(c, 'dead')) return `${name(c)} is dead`;
    if (isOut(c)) return `${name(c)} is down: roll a death save`;
    const entry = buildEntries(c).find(e => e.id === a.action);
    if (!entry) return `${name(c)} has no "${a.action}"`;
    if (entry.disabled) return entry.disabled;
    const player = ctx.actor.role === 'player';
    if (player) {
      const why = turnBlock(s, c, entry.cost);
      if (why) return why;
      const stuck = ['asleep', 'paralyzed'].find(x => has(c, x));
      if (stuck) return `${name(c)} is ${stuck}`;
    }
    const targets = (a.targets || []).map(id => tokenOf(s, id));
    if (targets.some(t => !t)) return 'No such token';
    const tl = targets as Token[];
    const [kind, id] = [a.action.slice(0, a.action.indexOf(':')), a.action.slice(a.action.indexOf(':') + 1)];
    let r: Result;
    if (kind === 'w') {
      if (!tl[0]) return 'Pick a target';
      r = weaponAttack(ctx, c, me, weaponsOf(c)[Number(id)], tl[0]);
    } else if (kind === 'spell') {
      const lvl = SPELLS[id].lvl;
      if (lvl) {
        const slot = slotFor(c, lvl); // the entry is disabled when there is none
        (c.resources ??= {})[`slot${slot}`] = used(c, `slot${slot}`) + 1;
      }
      r = castSpell(ctx, c, me, id, tl, a);
    } else if (kind === 'act') r = common(ctx, c, me, id, tl);
    else r = feature(ctx, c, me, id, tl);
    if (isRefusal(r)) return r;
    spend(ctx, c, entry.cost);
    return r;
  },

  deathSave(ctx, a: { char?: Id }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return 'No such character';
    if (!controls(ctx, c.id)) return 'Not your character';
    if (has(c, 'dead')) return `${name(c)} is dead`;
    if (!has(c, 'down')) return `${name(c)} is not down`;
    if (has(c, 'stable')) return `${name(c)} is stable`;
    if (s.combat) {
      if (ctx.actor.role === 'player' && turnInfo(s).charId !== c.id) return 'Death saves are rolled on your turn';
      if (c.resources?._ds === stamp(s)) return 'Already rolled this turn';
      (c.resources ??= {})._ds = stamp(s);
    }
    const r = rollEv(ctx, name(c), 'Death save', '1d20');
    const nat = natOf(r);
    const ds = (c.deathSaves ??= { ok: 0, fail: 0 });
    if (nat === 20) {
      c.sheet.hp.cur = 1;
      markDown(ctx, c);
      ctx.log('roll', 'Death save: natural 20, back up with 1 HP!', { who: name(c) });
      const tok = tokenOfChar(s, c.id);
      if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 1, heal: true });
      return { data: { roll: nat, up: true } };
    }
    if (nat === 1) ds.fail += 2;
    else if (nat >= 10) ds.ok++;
    else ds.fail++;
    ds.fail = Math.min(3, ds.fail);
    ctx.log('roll', `Death save: ${nat === 1 ? 'natural 1, two failures' : nat >= 10 ? 'success' : 'failure'} (${ds.ok} ok, ${ds.fail} failed)`, { who: name(c) });
    if (ds.fail >= 3) setDead(ctx, c);
    else if (ds.ok >= 3) {
      addCond(c, 'stable');
      ctx.log('act', `${name(c)} is stable`);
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
    ctx.log('sys', `${a.kind === 'long' ? 'Long' : 'Short'} rest: ${rested.map(name).join(', ')}`);
    return { data: { rested: rested.map(name), kind: a.kind } };
  },

  creative(ctx, a: { char?: Id; text: string }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return 'No such character';
    if (!controls(ctx, c.id)) return 'Not your character';
    const text = String(a.text || '').trim().slice(0, 300);
    if (!text) return 'Say what you try';
    if (isOut(c)) return `${name(c)} is down`;
    const eco = s.combat?.economy[c.id];
    if (s.combat) {
      if (ctx.actor.role === 'player' && turnInfo(s).charId !== c.id) return 'Not your turn';
      if (eco && eco.creative <= 0) return 'No creative actions left this fight';
      if (eco) eco.creative--;
    }
    const id = newId('q');
    s.queue.push({ id, kind: 'creative', text: `${name(c)}: ${text}`, from: ctx.actor.role === 'player' ? ctx.actor.id : undefined, data: { char: c.id, spent: !!eco } });
    ctx.log('act', `tries something: ${text}`, { who: name(c) });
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
      ctx.log('act', text || `Ruling: ${a.allow ? 'it stands' : 'no effect'} (${q.text})`);
      return { data: { applied: !!a.allow } };
    }
    const d = q.data as { char: Id; spent: boolean };
    const c = s.characters[d.char];
    if (!c) return 'That character is gone';
    if (!a.allow) {
      const eco = s.combat?.economy[c.id];
      if (eco && d.spent) eco.creative++; // a refused idea costs nothing
      ctx.log('act', text || `${name(c)}'s idea doesn't work out`);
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
      ctx.log('roll', `${skillLabel(key)} ${total} vs DC ${dc}: ${success ? 'success' : 'failure'}`, { who: name(c) });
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
