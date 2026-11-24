// What charged magic items without a spell do (shared/magic/powers.ts lists them; server/rules/items.ts checks the
// item works, the pick and the charges, runs usePower and spends the charges after it): plain uses that only log,
// Ring of the Ram (attack + push), Wand of Paralysis, Gem of Brightness, Pipes of Haunting, Robe of Scintillating
// Colors, the talismans, Wands of Scowls / Smiles, Gem of Seeing, Cube of Force, Wand of Enemy Detection (a private
// line to its user), Wand of Secrets, Chime of Opening, Bag of Tricks / Hat of Vermin / Pipes of the Sewers (real
// creatures, control.ts summon), Wand of Wonder (d100: the spells through the spell engine, the rest logged), and
// the arm toggles of Staff of Striking / Withering (the charges go on the next hit: items.ts hit).
// What the engine can't do is logged plainly for the DM.
// shortcut: Pipes of Haunting and the Robe only touch creatures hostile to the user (the rules say every creature).
import { msg } from '../../shared/i18n/index.ts';
import type { ItemDef } from '../../shared/items.ts';
import type { Power } from '../../shared/magic/powers.ts';
import { holderOf } from '../../shared/hotbar.ts';
import { doorGap } from '../../shared/doors.ts';
import { boxesSee } from '../../shared/vision.ts';
import type { SpellDef } from '../../shared/spells.ts';
import type { Ability, Character, Id, SpellEffect, Token } from '../../shared/types.ts';
import { charOfToken, newId, refuse, scene, type Ctx, type Result } from '../table.ts';
import { isRefusal } from './combat.ts';
import { addCond, attackRoll, bodies, gap, has, hostile, inArea, name, pointFt, rollEv, saveRoll, setDead, settle, stamp } from './core.ts';
import { humanoidOk, summon } from './control.ts';
import { castSpell, endEffect, push } from './spells.ts';

type Opts = { at?: [number, number]; dir?: string; item?: string };
const res = (c: Character) => (c.resources ??= {});

/** The d8 of the gray Bag of Tricks. */
const TRICKS = ['weasel', 'giant-rat', 'badger', 'boar', 'panther', 'giant-badger', 'brown-bear', 'giant-elk'];

/** The Wand of Wonder's d100 (DMG): top of the range, outcome id, the spell it casts and at what. */
const WONDER: [number, string, string?, ('at' | 'tgt' | 'self')?, string?][] = [
  [5, 'slow', 'slow', 'at'], [10, 'faerie', 'faerie fire', 'at'], [15, 'stun'], [20, 'gust', 'gust of wind', 'at'],
  [25, 'thoughts', 'detect thoughts', 'self'], [30, 'cloud', 'stinking cloud', 'at'], [33, 'rain'], [36, 'animal'],
  [46, 'bolt', 'lightning bolt', 'at'], [49, 'butterflies'], [53, 'enlarge', 'enlarge/reduce', 'tgt'], [58, 'darkness', 'darkness', 'at'],
  [62, 'grass'], [65, 'vanish'], [69, 'shrink', 'enlarge/reduce', 'self', 'reduce'], [79, 'fireball', 'fireball', 'at'],
  [84, 'invisible', 'invisibility', 'self'], [87, 'leaves'], [90, 'gems'], [95, 'shimmer'], [97, 'blue'], [100, 'stone', 'flesh to stone', 'tgt'],
];

/** Compass direction from a to b (the map's top is north). */
function compass(a: Token, b: Token) {
  const dx = b.x + b.size / 2 - (a.x + a.size / 2), dy = b.y + b.size / 2 - (a.y + a.size / 2);
  const i = Math.round(Math.atan2(dx, -dy) / (Math.PI / 4)) & 7;
  return ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'][i];
}

export function usePower(ctx: Ctx, c: Character, me: Token, d: ItemDef, p: Power, targets: Token[], a: Opts): Result {
  const s = ctx.state, who = name(c), key = d.key, _item = `item.${key}`;
  const log = (k: string, params: Record<string, string | number> = {}) => ctx.log('act', msg(k, { name: who, _item, ...params }), { who });
  const from = { spell: `item:${key}`, by: c.id };
  /** The one creature picked, in range (refusal otherwise). */
  const one = (): { t: Token; x: Character } | ReturnType<typeof refuse> => {
    const t = targets[0], x = t && charOfToken(s, t.id);
    if (!t || !x) return refuse('err.pickTarget');
    const ft = gap(s, me, t);
    if (p.range && ft > p.range) return refuse('err.tooFarFor', { d: ft, what: d.name, ft: p.range });
    return { t, x };
  };
  /** A lasting effect of the item, held by its user: conditions on the targets (saved again each turn with `save`). */
  const effect = (left: number, ids: Id[], conds: string[], o: Partial<SpellEffect> = {}) => {
    const e: SpellEffect = { id: newId('e'), spell: `item:${key}`, slot: 0, left, targets: ids, ...(conds.length ? { conds } : {}), set: stamp(s), ...o };
    (c.effects ??= []).push(e);
    return e;
  };
  /** Each creature saves or gets the condition for `left` rounds (repeating the save at the end of its turns with `again`). */
  const afflict = (list: Character[], ab: Ability, dc: number, cond: string, left: number, again = false) => {
    const failed: Id[] = [], out: Record<string, string> = {};
    for (const x of list) {
      const sv = saveRoll(ctx, x, ab, [cond], dc, 0, from);
      const ok = sv >= dc;
      ctx.log('roll', msg('log.spSave', { _sp: _item, target: name(x), sv, dc, _ab: `ab.${ab}`, _res: ok ? 'frag.saved' : 'frag.failed', _dmg: '' }), { who });
      out[name(x)] = ok ? 'saved' : 'failed';
      if (ok || !addCond(x, cond, ctx)) continue;
      failed.push(x.id);
      ctx.log('act', msg('log.isCond', { name: name(x), _cond: `cond.${cond}` }));
    }
    if (failed.length) effect(left, failed, [cond], again ? { save: { ab, dc } } : {});
    return out;
  };
  /** Creatures within `ft` of the user (not the user), alive; `foes`: only those hostile to it. */
  const around = (ft: number, foes: boolean) => bodies(s).filter(b => b.c.id !== c.id && !has(b.c, 'dead') && gap(s, me, b.t) <= ft && (!foes || hostile(c, b.c)));
  /** Real creatures out of the item (control.ts summon): on the user's side, under its command, gone when `left` runs out. */
  const bring = (group: string, pick: string, left: number, n = 1, range = 30) => {
    const sp = { summon: { from: group, cr: 30, n }, range } as SpellDef;
    const r = summon(ctx, c, me, `item:${key}`, sp, 0, { at: a.at, pick });
    if (isRefusal(r)) return r;
    const ids = r.hold.summoned || [];
    effect(left, [], [], { summoned: ids });
    return ids.map(id => s.characters[id]);
  };

  // Staff of Striking / Withering: ready the next hit (or stand down)
  if (p.arm) {
    const k = `arm:${key}`, armed = res(c)[k] || 0;
    if (a.item === 'off' || (armed && !a.item)) {
      delete res(c)[k];
      log('pw.armOff');
      return { data: { armed: 0 } };
    }
    const n = Math.max(1, Math.min(p.arm, Math.floor(Number(a.item)) || p.arm));
    res(c)[k] = n;
    log('pw.armOn', { n });
    return { data: { armed: n } };
  }

  switch (key) {
    case 'horn-of-silent-alarm': {
      const o = one();
      if (isRefusal(o)) return o;
      log(`pw.use.${key}`, { target: name(o.x) });
      return { data: { target: name(o.x) } };
    }
    case 'ring-of-the-ram': {
      const o = one();
      if (isRefusal(o)) return o;
      const n = Math.max(1, Math.min(3, Math.floor(Number(a.item)) || 1));
      log('pw.ram', { n });
      const h = attackRoll(ctx, c, me, o.x, o.t, { name: d.name, bonus: p.hit ?? 7, dmg: `${2 * n}d10`, type: 'force', melee: false });
      settle(ctx, `${who}: ${d.name} -> ${name(o.x)}`, [h]);
      if (!h.miss && !h.held && !has(o.x, 'dead')) push(ctx, me, o.t, 5 * n);
      return { data: { target: name(o.x), hit: !h.miss, damage: h.damage, charges: n } };
    }
    case 'wand-of-paralysis': {
      const o = one();
      if (isRefusal(o)) return o;
      log('pw.ray', { target: name(o.x) });
      return { data: afflict([o.x], 'con', 15, 'paralyzed', 10, true) };
    }
    case 'gem-of-brightness': {
      if (p.mode === 'cone') {
        if (!a.at) return refuse('err.pickSquare');
        const hit = bodies(s).filter(b => b.c.id !== c.id && !has(b.c, 'dead') && inArea(s, 'cone', 30, 'self', me, a.at!, b.t));
        log('pw.gemCone');
        return { data: afflict(hit.map(b => b.c), 'con', 15, 'blinded', 10) };
      }
      const o = one();
      if (isRefusal(o)) return o;
      log('pw.ray', { target: name(o.x) });
      return { data: afflict([o.x], 'con', 15, 'blinded', 10) };
    }
    case 'pipes-of-haunting':
      log('pw.pipes');
      return { data: afflict(around(30, true).map(b => b.c), 'wis', 15, 'frightened', 10, true) };
    case 'robe-of-scintillating-colors': {
      log('pw.robe');
      const seen = around(30, true).filter(b => boxesSee(scene(s), b.t, me));
      const out = afflict(seen.map(b => b.c), 'wis', 15, 'stunned', 2);
      // the stunned and the shimmer both end at the end of the user's next turn (one effect)
      const e = c.effects?.find(x => x.spell === `item:${key}` && x.set === stamp(s) && x.conds?.includes('stunned'));
      if (e) Object.assign(e, { self: ['scintillating'], until: 'end' });
      else effect(2, [], [], { self: ['scintillating'], until: 'end' });
      addCond(c, 'scintillating');
      return { data: out };
    }
    case 'talisman-of-pure-good':
    case 'talisman-of-ultimate-evil': {
      const o = one();
      if (isRefusal(o)) return o;
      const good = key === 'talisman-of-pure-good';
      log(good ? 'pw.pit' : 'pw.fissure', { target: name(o.x) });
      const sv = saveRoll(ctx, o.x, 'dex', ['dead'], 20, 0, from);
      ctx.log('roll', msg('log.spSave', { _sp: _item, target: name(o.x), sv, dc: 20, _ab: 'ab.dex', _res: sv >= 20 ? 'frag.saved' : 'frag.failed', _dmg: '' }), { who });
      // shortcut: the sheet has no alignment: the DM checks the creature is evil (good) and may undo it
      ctx.log('act', msg('pw.alignDm', { _item, target: name(o.x), _al: good ? 'pw.evil' : 'pw.good' }), { secret: true });
      if (sv >= 20) return { data: { target: name(o.x), saved: true } };
      o.x.sheet.hp.cur = 0;
      setDead(ctx, o.x);
      log('pw.destroyed', { target: name(o.x) });
      return { data: { target: name(o.x), destroyed: true } };
    }
    case 'wand-of-scowls':
    case 'wand-of-smiles': {
      const o = one();
      if (isRefusal(o)) return o;
      if (!humanoidOk(ctx, o.x)) return refuse('pw.notHumanoid', { name: name(o.x) });
      log('pw.ray', { target: name(o.x) });
      return { data: afflict([o.x], 'cha', 10, key === 'wand-of-scowls' ? 'scowling' : 'smiling', 10) };
    }
    case 'gem-of-seeing':
      addCond(c, 'true seeing');
      effect(100, [], [], { self: ['true seeing'] });
      log('pw.seeing');
      return { data: { truesight: 120 } };
    case 'cube-of-force': {
      const old = c.effects?.find(x => x.spell === `item:${key}`);
      if (old) endEffect(ctx, c, old, true);
      if (a.item === 'off') {
        log('pw.cubeOff');
        return { data: { face: 0 } };
      }
      const face = Math.max(1, Math.min(5, Math.floor(Number(a.item)) || 1));
      addCond(c, `cube:${face}`);
      effect(10, [], [], { self: [`cube:${face}`] });
      log('pw.cube', { _face: `pw.face${face}` });
      return { data: { face } };
    }
    case 'wand-of-enemy-detection': {
      const near = around(60, true).sort((x, y) => gap(s, me, x.t) - gap(s, me, y.t))[0];
      log(`pw.use.${key}`);
      // only the user learns the direction (a secret line its player sees too)
      const line = near ? msg('pw.enemyDir', { _dir: `pw.dir.${compass(me, near.t)}` }) : msg('pw.enemyNone');
      ctx.log('act', line, { who, secret: true, for: holderOf(s, c) });
      return { data: near ? { direction: compass(me, near.t) } : { none: true } };
    }
    case 'wand-of-secrets':
      // shortcut: scenes have no secret doors or traps: the DM answers
      log(`pw.use.${key}`);
      ctx.log('act', msg('pw.secretsDm', { name: who, _item }), { secret: true });
      return { data: { dm: true } };
    case 'chime-of-opening': {
      const sc = scene(s), door = (sc.doors || []).filter(x => x.locked && doorGap(sc, x, me) <= 120).sort((x, y) => doorGap(sc, x, me) - doorGap(sc, y, me))[0];
      if (!door) return refuse('err.noLockedDoor');
      Object.assign(door, { locked: false, open: true, known: true });
      log('pw.chime');
      return { data: { opened: door.id } };
    }
    case 'bag-of-tricks': {
      if (a.at && pointFt(s, me, a.at) > 20) return refuse('err.tooFarFor', { d: pointFt(s, me, a.at), what: d.name, ft: 20 });
      const roll = rollEv(ctx, who, `${d.name}: d8`, '1d8').total;
      const got = bring('tricks', TRICKS[roll - 1], 4800, 1, 20); // until the next dawn (a long rest)
      if (isRefusal(got)) return got;
      log('pw.tricks', { beast: got.map(name).join(', ') });
      return { data: { roll, summoned: got.map(name) } };
    }
    case 'hat-of-vermin': {
      const pick = ['bat', 'frog', 'rat'].includes(String(a.item)) ? String(a.item) : 'bat';
      const got = bring('vermin', pick, 600, 1, 5);
      if (isRefusal(got)) return got;
      for (const x of got) {
        delete x.owner; // real, but not under the wearer's control
        x.side = 'neutral';
      }
      log('pw.hat', { beast: got.map(name).join(', ') });
      return { data: { summoned: got.map(name) } };
    }
    case 'pipes-of-the-sewers': {
      const n = rollEv(ctx, who, `${d.name}: swarms`, '1d3').total;
      const got = bring('rats', 'swarm-of-rats', 10, n); // shortcut: a minute, without having to keep playing
      if (isRefusal(got)) return got;
      log('pw.sewers', { n: got.length });
      return { data: { summoned: got.map(name) } };
    }
    case 'wand-of-wonder':
      return wonder(ctx, c, me, d, targets, a, log, afflict, around);
    case 'ring-of-three-wishes':
    case 'helm-of-teleportation':
    case 'cubic-gate': {
      const sp = key === 'ring-of-three-wishes' ? 'wish' : key === 'helm-of-teleportation' ? 'teleport' : a.item === 'plane shift' ? 'plane shift' : 'gate';
      log('pw.beyond', { _sp: `pw.sp.${sp}` });
      return { data: { spell: sp, dm: true } };
    }
    default:
      // plain uses: birdcalls, flowers, music, fireworks, spice (the two staffs play their sheet on the user)
      log(`pw.use.${key}`);
      if (USE_FX[key]) ctx.emit({ type: 'fx', fx: USE_FX[key], to: me.id });
      return { data: { used: d.name } };
  }
}

const USE_FX: Record<string, string> = { 'staff-of-birdcalls': 'staff_birdcalls', 'staff-of-flowers': 'staff_flowers' };

/** Wand of Wonder: a d100; the spells go through the spell engine (DC 15), the rest is logged for the DM. */
function wonder(ctx: Ctx, c: Character, me: Token, d: ItemDef, targets: Token[], a: Opts, log: (k: string, p?: Record<string, string | number>) => void,
  afflict: (list: Character[], ab: Ability, dc: number, cond: string, left: number) => Record<string, string>, around: (ft: number, foes: boolean) => { t: Token; c: Character }[]): Result {
  const s = ctx.state, t = targets[0];
  if (!t && !a.at) return refuse('err.pickTarget');
  const ft = t ? gap(s, me, t) : pointFt(s, me, a.at!);
  if (ft > 120) return refuse('err.tooFarFor', { d: ft, what: d.name, ft: 120 });
  const n = rollEv(ctx, name(c), `${d.name}: d100`, '1d100').total;
  const [, id, spell, how, pick] = WONDER.find(w => n <= w[0])!;
  log('pw.wonder', { n, _what: `pw.wonder.${id}` });
  if (spell) {
    const at: [number, number] | undefined = a.at || (t ? [t.x, t.y] : undefined);
    const tl = how === 'self' ? [me] : how === 'tgt' && t ? [t] : [];
    const r = castSpell(ctx, c, me, spell, tl, { at: how === 'at' ? at : undefined, pick, fromItem: { level: 0, dc: 15 } });
    if (!isRefusal(r)) return { data: { roll: n, outcome: id, ...(r as { data?: object }).data } };
    ctx.log('act', msg('pw.wonderDm', { _sp: `sp.${spell}` }), { secret: true }); // out of the spell's reach: the DM places it
    return { data: { roll: n, outcome: id, dm: true } };
  }
  if (id === 'stun') {
    // you are stunned until the start of your next turn
    addCond(c, 'stunned', ctx);
    (c.timed ??= []).push({ cond: 'stunned', end: 'start', of: c.id, set: stamp(s) });
  } else if (id === 'shimmer') {
    // you and each creature within 30 ft that can see: CON save DC 15 or blinded for a minute
    afflict([c, ...around(30, false).filter(b => boxesSee(scene(s), b.t, me)).map(b => b.c)], 'con', 15, 'blinded', 10);
  } else ctx.log('act', msg('pw.wonderDm', { _sp: `pw.wonder.${id}` }), { secret: true });
  return { data: { roll: n, outcome: id } };
}
