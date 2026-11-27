// Cleric behaviour (data: shared/classes/cleric.ts). Hooks: server/rules/classes.ts.
// Channel Divinity is one pool (CHANNEL_IDS): every option spends it with spendChannel.
// Levels 13-20: Divine Intervention always answered at 20; Supreme Healing (Life 17: healing dice at their maximum,
// `casting`); Corona of Light (Light 17: condition 'corona', resources._corona counts the minute; foes within 60 ft
// roll saves against fire / radiant spells with disadvantage, `roll`); Improved Duplicity (Trickery 17: four doubles);
// Avatar of Battle (War 17: B/P/S resistance against damage that isn't from a spell, `damaged`).
import { CHANNEL_IDS, STRIKES, destroyCr, strikeDice } from '../../../shared/classes/cleric.ts';
import { CHANNEL as PALADIN_CHANNEL } from '../../../shared/classes/paladin.ts';
import { FEATURES, alwaysPrepared, type Feature } from '../../../shared/classes/index.ts';
import { preparedFull } from '../../../shared/classes/common.ts';
import { pathFeet } from '../../../shared/collision.ts';
import { featuresOf, hasFeature, turnInfo, used, usesLeft, weaponsOf, humanPlays, clsLevel } from '../../../shared/hotbar.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { SKILLS, SPELLS, checkBonus, classSpells, mod, speedOf, spellDice, statsOf, weaponInfo } from '../../../shared/spells.ts';
import { crNum, resisted } from '../../../shared/statblock.ts';
import type { Character, GameState, Id, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { offerReaction, resist, spendUse, type AttackInfo, type AttackedInfo, type CastInfo, type CastingInfo, type DamageInfo, type HitInfo, type RollInfo, type RolledInfo, type UseOpts } from '../classes.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, bodies, dropConds, freeAt, adjFt, ftPer, sizeSq, pointFt, gap, has, heal, hostile, isOut, name, rollEv, route, saveRoll, settle, stamp, walk, forced, type Hit } from '../core.ts';

const ROUNDS = 10; // one minute
const FEAT = new Map(FEATURES.filter(f => f.cls === 'cleric').map(f => [f.id, f]));

/** Spends one Channel Divinity use: counted on every option, so each bar entry shows the shared pool. A cleric /
 *  paladin has one pool (PHB p. 164: the uses of one class, every effect): the paladin's options count it too. */
function spendChannel(c: Character) {
  const r = (c.resources ??= {});
  for (const id of CHANNEL_IDS) r[id] = (r[id] || 0) + 1;
  for (const f of featuresOf(c)) if (f.id === PALADIN_CHANNEL || (f.cls === 'paladin' && f.sub && f.rest === 'short')) r[f.id] = (r[f.id] || 0) + 1;
}

const kindOf = (s: GameState, c: Character) => `${(c.libraryId && s.library[c.libraryId]?.type) || ''} ${c.sheet.race || ''} ${c.sheet.name}`.toLowerCase();
const UNDEAD = /undead|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|specter|spectre|banshee|revenant/;
const BEAST = /beast|plant|wolf|bear|boar|\brat\b|spider|snake|serpent|hawk|eagle|owl|raven|horse|pony|mule|\bdog\b|mastiff|\bcat\b|panther|lion|tiger|\bbat\b|crocodile|\bape\b|\belk\b|deer|frog|toad|badger|shrub|blight|vine|treant|fungus|myconid/;
export const isUndead = (s: GameState, c: Character) => UNDEAD.test(kindOf(s, c));
export const isBeastOrPlant = (s: GameState, c: Character) => !isUndead(s, c) && BEAST.test(kindOf(s, c));
const unhealable = (s: GameState, c: Character) => isUndead(s, c) || /construct|golem|animated/.test(kindOf(s, c));

/** Can this creature still react (in a fight: the reaction is unspent)? */
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
/** An online player is asked; NPCs and AI-played PCs decide in the hook. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
const res = (ok: boolean) => (ok ? 'frag.cleric.saved' : 'frag.cleric.failed');
const dupId = (c: Character, n = 1) => (n === 1 ? `dup-${c.id}` : `dup-${c.id}-${n}`);
/** The cleric's illusory doubles on the map (one; up to four with Improved Duplicity). */
const dupsOf = (s: GameState, c: Character): Token[] => {
  const sc = scene(s);
  return sc ? [1, 2, 3, 4].map(n => sc.tokens[dupId(c, n)]).filter((t): t is Token => !!t) : [];
};
const feetTo = (s: GameState, a: { x: number; y: number; size: number }, b: [number, number]) => pointFt(s, a, b);

/** The highest a dice expression can roll ("2d8+3" -> 19). */
export const maxOf = (expr: string) =>
  [...expr.replace(/\s+/g, '').matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/g)].reduce((n, m) => n + (m[1] === '-' ? -1 : 1) * (m[3] ? (Number(m[2]) || 1) * Number(m[3]) : Number(m[4])), 0);

/** Saves for everyone in `list`; a failed save gets `cond` for a minute (counted in resources[counter]). */
function massSave(ctx: Ctx, c: Character, list: { c: Character }[], cond: string, counter: string, logKey: string) {
  const dc = statsOf(c).spellDc, out: Character[] = [];
  for (const b of list) {
    const sv = saveRoll(ctx, b.c, 'wis', [cond], dc);
    const ok = sv >= dc;
    ctx.log('roll', msg(logKey, { target: name(b.c), sv, dc, _res: res(ok) }), { who: name(c) });
    if (ok || !addCond(b.c, cond, ctx)) continue;
    (b.c.resources ??= {})[counter] = ROUNDS;
    out.push(b.c);
  }
  return out;
}

/** A creature's challenge rating from its stat block (undefined when it has none). */
const crOf = (s: GameState, c: Character) => {
  const cr = c.libraryId ? s.library[c.libraryId]?.cr : undefined;
  return cr === undefined || cr === '' ? undefined : crNum(cr);
};

/** Destroy Undead: turned undead of a low enough CR are destroyed instead (no CR known: only turned). */
function destroyUndead(ctx: Ctx, c: Character, turned: Character[]) {
  const max = destroyCr(clsLevel(c, 'cleric')), s = ctx.state;
  const list = max ? turned.filter(x => (crOf(s, x) ?? Infinity) <= max) : [];
  for (const x of list) {
    dropConds(x, k => k === 'turned');
    delete x.resources!._turned;
    ctx.log('act', msg('log.cleric.destroyed', { name: name(x) }), { who: name(c) });
  }
  if (list.length) settle(ctx, `${name(c)}: Destroy Undead`, list.map(x => ({ char: x.id, damage: x.sheet.hp.cur + x.sheet.hp.temp, by: c.id })));
  return list;
}

/** Pushes a Large or smaller creature straight away from `from`, up to `ft`, stopping at walls and creatures. */
function pushAway(ctx: Ctx, from: Token, t: Token, ft: number) {
  const s = ctx.state;
  if (sizeSq(s, t) > 2) return 0;
  const dx = Math.sign(t.x - from.x), dy = Math.sign(t.y - from.y);
  let moved = 0;
  for (let i = 0; i < Math.round(ft / ftPer(s)) && (dx || dy); i++) {
    if (!freeAt(s, t.x + dx, t.y + dy, t.size, t.id)) break;
    forced(ctx, t, t.x + dx, t.y + dy);
    moved += ftPer(s);
  }
  return moved;
}

/** Thunderbolt Strike: `c` dealt lightning damage to `tc`: pushed 10 ft away. */
function thunderbolt(ctx: Ctx, c: Character, tc: Character) {
  const me = tokenOfChar(ctx.state, c.id), t = tokenOfChar(ctx.state, tc.id);
  if (!me || !t || tc.id === c.id || has(tc, 'dead')) return;
  const ft = pushAway(ctx, me, t, 10);
  if (ft) ctx.log('act', msg('log.cleric.thunderbolt', { target: name(tc), ft }), { who: name(c) });
}

const strikeOf = (c: Character) => Object.keys(STRIKES).find(id => hasFeature(c, id));
const ELEMENTS = ['cold', 'fire', 'lightning'];
/** Set by `hit` for a Divine Strike of its own damage type, dealt in `attacked` once the hit stands. */
let strikeDue: { att: Id; dice: number; type: string } | undefined;
/** Set by `casting`, read by `cast` (same action): Blessed Healer and Thunderbolt Strike. */
let castDue: { c: Id; others: boolean; hp?: Map<Id, number> } | undefined;

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const s = ctx.state, who = name(c), st = statsOf(c);
  switch (f.id) {
    case 'turn-undead': {
      const list = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && isUndead(s, b.c) && gap(s, me, b.t) <= 30);
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      if (!list.length) ctx.log('act', msg('log.cleric.turnNone'), { who });
      const failed = massSave(ctx, c, list, 'turned', '_turned', 'log.cleric.turnSave');
      const gone = destroyUndead(ctx, c, failed);
      return { data: { turned: failed.filter(x => !gone.includes(x)).map(name), ...(gone.length ? { destroyed: gone.map(name) } : {}) } };
    }
    case 'charm-animals-and-plants': {
      const list = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && isBeastOrPlant(s, b.c) && gap(s, me, b.t) <= 30);
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      if (!list.length) ctx.log('act', msg('log.cleric.charmNone'), { who });
      return { data: { charmed: massSave(ctx, c, list, 'charmed', '_natureCharm', 'log.cleric.charmSave').map(name) } };
    }
    case 'divine-intervention': {
      // the roll is the engine's; what the god does is the DM's (shortcut: the 7 days after a success aren't tracked)
      const roll = rollEv(ctx, who, 'Divine Intervention', '1d100').total;
      const ok = roll <= clsLevel(c, 'cleric') || hasFeature(c, 'divine-intervention-20'); // level 20: always answered
      const ask = String(opts.item || '').trim().slice(0, 200);
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      const p = { roll, L: clsLevel(c, 'cleric'), _res: ok ? 'frag.cleric.answered' : 'frag.cleric.unanswered' };
      ctx.log('act', ask ? msg('log.cleric.interveneAsk', { ...p, ask }) : msg('log.cleric.intervene', p), { who });
      return { data: { roll, success: ok, ...(ask ? { ask } : {}) } };
    }
    case 'read-thoughts': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.cleric.notSelf');
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
      const read = massSave(ctx, c, [r], 'read-thoughts', '_thoughts', 'log.cleric.readSave').length > 0;
      return { data: { target: name(r.c), read } };
    }
    case 'read-thoughts-suggest': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (!has(r.c, 'read-thoughts')) return refuse('err.cleric.notRead', { name: name(r.c) });
      // shortcut: Suggestion as "charmed until hurt or a rest", no concentration link; the DM plays the course of action
      dropConds(r.c, k => k === 'read-thoughts');
      delete r.c.resources!._thoughts;
      if (addCond(r.c, 'charmed', ctx)) r.c.resources!._suggested = 1;
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: r.t.id });
      ctx.log('act', msg('log.cleric.suggest', { target: name(r.c) }), { who });
      return { data: { target: name(r.c) } };
    }
    case 'cloak-of-shadows-trickery':
      addCond(c, 'invisible');
      (c.resources ??= {})._shadowCloak = 2; // until the end of your next turn
      spendChannel(c);
      ctx.log('act', msg('log.cleric.cloak'), { who });
      return { data: { done: f.id } };
    case 'war-gods-blessing': {
      // a toggle: ready now, the Channel Divinity and the reaction go when an attack needs it (rolled)
      const r = (c.resources ??= {});
      if (r._wgb) {
        delete r._wgb;
        ctx.log('act', msg('log.cleric.wgbOff'), { who });
        return { data: { ready: false } };
      }
      r._wgb = 1;
      ctx.log('act', msg('log.cleric.wgbReady'), { who });
      return { data: { ready: true } };
    }
    case 'preserve-life': {
      // the chosen creatures (else every non-hostile one) within 30 ft; nobody healed above half its maximum
      const picked = targets.length ? targets.flatMap(t => { const x = charOfToken(s, t.id); return x ? [{ t, c: x }] : []; }) : bodies(s).filter(b => !hostile(c, b.c));
      const cap = (x: Character) => Math.max(0, Math.floor(x.sheet.hp.max / 2) - x.sheet.hp.cur);
      const list = picked.filter(b => !has(b.c, 'dead') && !unhealable(s, b.c) && gap(s, me, b.t) <= 30 && cap(b.c) > 0)
        .sort((a, b) => a.c.sheet.hp.cur / a.c.sheet.hp.max - b.c.sheet.hp.cur / b.c.sheet.hp.max);
      if (!list.length) return refuse('err.cleric.noneWounded');
      const give = new Map(list.map(b => [b.c.id, 0]));
      let pool = 5 * clsLevel(c, 'cleric');
      // one point at a time, round robin: an even split, the most wounded first
      while (pool > 0 && list.some(b => give.get(b.c.id)! < cap(b.c))) {
        for (const b of list) if (pool > 0 && give.get(b.c.id)! < cap(b.c)) give.set(b.c.id, give.get(b.c.id)! + 1), pool--;
      }
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.cleric.preserve', { list: list.map(b => `${name(b.c)} +${give.get(b.c.id)}`).join(', ') }), { who });
      for (const b of list) heal(ctx, b.c, give.get(b.c.id)!, f.name);
      return { data: { healed: Object.fromEntries(list.map(b => [name(b.c), give.get(b.c.id)!])) } };
    }
    case 'radiance-of-the-dawn': {
      const dc = st.spellDc;
      const list = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c) && gap(s, me, b.t) <= 30);
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      if (!list.length) {
        ctx.log('act', msg('log.cleric.radianceNone'), { who });
        return { data: { targets: [] } };
      }
      const rolled = rollEv(ctx, who, 'Radiance of the Dawn', `2d10+${clsLevel(c, 'cleric')}`).total;
      const hits: Hit[] = list.map(b => {
        const sv = saveRoll(ctx, b.c, 'con', undefined, dc);
        const ok = sv >= dc;
        const dmg = ok ? Math.floor(rolled / 2) : rolled;
        ctx.log('roll', msg('log.cleric.radiance', { target: name(b.c), sv, dc, _res: res(ok), dmg }), { who });
        return { char: b.c.id, damage: dmg, type: 'radiant', by: c.id };
      });
      settle(ctx, `${who}: Radiance of the Dawn`, hits);
      return { data: { damage: rolled, targets: list.map(b => name(b.c)) } };
    }
    case 'knowledge-of-the-ages': {
      // narrated: the DM rules on the check; the skill named in `item` shows in the log
      const k = String(opts.item || '').trim().toLowerCase().replace(/\s+/g, '_');
      spendChannel(c);
      ctx.log('act', msg('log.cleric.ages', { _skill: SKILLS[k] ? `skill.${k}` : 'cleric.anySkill' }), { who });
      return { data: { done: f.id, ...(SKILLS[k] ? { skill: k } : {}) } };
    }
    case 'destructive-wrath': {
      addCond(c, 'destructive-wrath');
      spendChannel(c);
      const r = (c.resources ??= {});
      for (let l = 1; l <= 9; l++) r[`_dwSlot${l}`] = used(c, `slot${l}`); // tells which slot the next spell spends
      ctx.log('act', msg('log.cleric.wrath'), { who });
      return { data: { done: f.id } };
    }
    case 'guided-strike':
      addCond(c, 'guided-strike');
      spendChannel(c);
      ctx.log('act', msg('log.cleric.guided'), { who });
      return { data: { done: f.id } };
    case 'war-priest': {
      if (s.combat && c.resources?._attacked !== stamp(s)) return refuse('err.cleric.attackFirst');
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      const list = weaponsOf(c), want = String(opts.item || '').toLowerCase();
      const armed = list.filter(x => !/unarmed/i.test(x.name));
      const w = list.find((x, i) => want === `w:${i}` || (!!want && x.name.toLowerCase() === want)) || armed.find(x => gap(s, me, r.t) <= weaponInfo(x).reach) || armed[0] || list[0];
      spendUse(c, f);
      return weaponAttack(ctx, c, me, w, r.t);
    }
    case 'wrath-of-the-storm': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      const d = gap(s, me, r.t);
      if (d > 5) return refuse('err.cleric.tooFar', { d, ft: 5 });
      spendUse(c, f);
      return { data: storm(ctx, c, r.c, opts.item === 'thunder' ? 'thunder' : 'lightning') };
    }
    case 'blessing-of-the-trickster': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.cleric.notSelf');
      // shortcut: "until you use it again" drops every trickster's blessing, fine while a party has one trickery cleric
      for (const x of Object.values(s.characters)) dropConds(x, k => k === 'trickster');
      addCond(r.c, 'trickster');
      ctx.log('act', msg('log.cleric.trickster', { target: name(r.c) }), { who });
      return { data: { target: name(r.c) } };
    }
    case 'invoke-duplicity': {
      const at = opts.at || (targets[0] ? ([targets[0].x, targets[0].y] as [number, number]) : undefined);
      const sc = scene(s);
      if (!at || !sc) return refuse('err.aim');
      const d = feetTo(s, me, at);
      if (d > 30) return refuse('err.cleric.tooFar', { d, ft: 30 });
      // shortcut: the double is a plain marker token; no concentration link and spells aren't cast from its square
      for (const t of dupsOf(s, c)) delete sc.tokens[t.id];
      const spots: [number, number][] = [at];
      // Improved Duplicity: three more doubles on free squares around the first, each within 30 ft of the cleric
      if (hasFeature(c, 'improved-duplicity')) {
        for (let r = 1; r <= 3 && spots.length < 4; r++) {
          for (let dy = -r; dy <= r && spots.length < 4; dy++) {
            for (let dx = -r; dx <= r && spots.length < 4; dx++) {
              const p: [number, number] = [at[0] + dx * me.size, at[1] + dy * me.size];
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || spots.some(q => q[0] === p[0] && q[1] === p[1])) continue;
              if (freeAt(s, p[0], p[1], me.size, me.id) && feetTo(s, me, p) <= 30) spots.push(p);
            }
          }
        }
      }
      spots.forEach(([x, y], i) => (sc.tokens[dupId(c, i + 1)] = { id: dupId(c, i + 1), name: `${who} (double)`, x, y, size: me.size }));
      (c.resources ??= {})._dup = ROUNDS;
      spendChannel(c);
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.cleric.duplicity'), { who });
      return { data: { at, ...(spots.length > 1 ? { doubles: spots } : {}) } };
    }
    case 'duplicity-move': {
      const dups = dupsOf(s, c), t = dups[0];
      if (!t) return refuse('err.cleric.noDuplicate');
      if (!opts.at) return refuse('err.aim');
      const d = feetTo(s, t, opts.at);
      if (d > 30) return refuse('err.cleric.tooFar', { d, ft: 30 });
      // every double moves the same way (the first one to the aimed square)
      const dx = opts.at[0] - t.x, dy = opts.at[1] - t.y;
      for (const x of dups) walk(ctx, x, x.x + dx, x.y + dy, false);
      ctx.log('act', msg('log.cleric.duplicityMoves'), { who });
      return { data: { at: opts.at } };
    }
    case 'corona-of-light': {
      if (has(c, 'corona')) {
        endCorona(ctx, c);
        return { data: { corona: false } };
      }
      addCond(c, 'corona');
      (c.resources ??= {})._corona = ROUNDS;
      ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
      ctx.log('act', msg('log.cleric.corona'), { who });
      return { data: { corona: true, ft: 60 } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Wrath of the Storm: 2d8 lightning or thunder, DEX save for half (with Destructive Wrath: 16). */
function storm(ctx: Ctx, c: Character, att: Character, type: 'lightning' | 'thunder') {
  const who = name(c), dc = statsOf(c).spellDc;
  const rolled = has(c, 'destructive-wrath') ? 16 : rollEv(ctx, who, 'Wrath of the Storm', '2d8').total;
  const sv = saveRoll(ctx, att, 'dex', undefined, dc);
  const ok = sv >= dc;
  const dmg = ok ? Math.floor(rolled / 2) : rolled;
  const me = tokenOfChar(ctx.state, c.id), them = tokenOfChar(ctx.state, att.id);
  if (me && them) ctx.emit({ type: 'fx', fx: 'witch bolt', from: me.id, to: them.id });
  ctx.log('roll', msg('log.cleric.storm', { target: name(att), sv, dc, _res: res(ok), dmg, type }), { who });
  settle(ctx, `${who}: Wrath of the Storm`, [{ char: att.id, damage: dmg, type, by: c.id }]);
  if (type === 'lightning' && dmg > 0 && hasFeature(c, 'thunderbolt-strike') && !ctx.state.settings.dmCalcs) thunderbolt(ctx, c, att);
  return { target: name(att), damage: dmg, saved: ok };
}

/** Guided Strike (+10), War Priest (remembers the weapon attack), Invoke Duplicity (advantage when you and
 *  your double are both next to the target), Warding Flare (disadvantage, used by itself). */
export function attack(x: AttackInfo) {
  const s = x.ctx.state;
  if (has(x.att, 'guided-strike')) {
    x.bonus += '+10';
    dropConds(x.att, k => k === 'guided-strike');
  }
  if (!x.a.spell && hasFeature(x.att, 'war-priest') && turnInfo(s).charId === x.att.id) (x.att.resources ??= {})._attacked = stamp(s);
  if (x.dist <= adjFt(s) && dupsOf(s, x.att).some(dup => gap(s, dup, x.ttok) <= adjFt(s))) x.adv(1, 'duplicity');
  if (x.att.resources?._shadowCloak) delete x.att.resources._shadowCloak; // attacking ends Cloak of Shadows (the engine drops 'invisible')
  // shortcut: Warding Flare goes off by itself (the roll can't wait for an answer); add an auto/ask setting per player when wanted
  const t = x.tgt, f = FEAT.get('warding-flare')!;
  if (t.id === x.att.id) return;
  const ready = (c: Character) => hasFeature(c, f.id) && canReact(x.ctx, c) && !!usesLeft(c, f);
  // the target's own flare, else Improved Flare: a light cleric within 30 ft of the attacker shields the target
  const by = x.dist <= 30 && ready(t) ? t
    : bodies(s).find(b => b.c.id !== t.id && b.c.id !== x.att.id && hasFeature(b.c, 'improved-flare') && !hostile(b.c, t) && hostile(b.c, x.att) && gap(s, b.t, x.atok) <= 30 && ready(b.c))?.c;
  if (!by) return;
  spendUse(by, f);
  const eco = s.combat?.economy[by.id];
  if (eco) eco.reaction = false;
  x.adv(-1, 'warding flare');
  x.ctx.log('act', msg('log.cleric.flare', { target: name(x.att) }), { who: name(by) });
}

/** Wrath of the Storm: hit from within 5 ft -> an online player is asked, anyone else strikes back at once. */
export function hit(x: HitInfo) {
  divineStrike(x);
  const t = x.tgt, f = FEAT.get('wrath-of-the-storm')!;
  if (t.id === x.att.id || x.dist > 5 || !hasFeature(t, f.id) || !canReact(x.ctx, t) || !usesLeft(t, f)) return;
  if (asks(x.ctx, t)) return void offerReaction(x.ctx, t, f.id, x.att);
  spendUse(t, f);
  const eco = x.ctx.state.combat?.economy[t.id];
  if (eco) eco.reaction = false;
  storm(x.ctx, t, x.att, 'lightning');
}

/** Divine Strike: once on each of your turns (no limit out of a fight), a weapon hit deals 1d8 (2d8 at 14)
 *  more. War: in the weapon's type (added to its roll); the others in their own type, dealt in `attacked`. */
function divineStrike(x: HitInfo) {
  const att = x.att, s = x.ctx.state, id = x.a.spell ? undefined : strikeOf(att);
  strikeDue = undefined;
  if (!id || (s.combat && (turnInfo(s).charId !== att.id || att.resources?._strike === stamp(s)))) return;
  if (s.combat) (att.resources ??= {})._strike = stamp(s);
  const n = strikeDice(clsLevel(att, 'cleric'));
  const kind = STRIKES[id];
  if (kind === 'weapon') return void x.extra(`+${n}d8`, 'divine strike');
  // Nature: cold, fire or lightning, whichever hurts the target most
  const type = kind === 'element' ? ELEMENTS.reduce((a, b) => (resisted(x.tgt.sheet, 10, b) > resisted(x.tgt.sheet, 10, a) ? b : a)) : kind;
  strikeDue = { att: att.id, dice: x.crit ? 2 * n : n, type };
}

/** A Divine Strike of its own type lands once its hit stands (shortcut: lost when the hit waits for a Shield answer). */
export function attacked(x: AttackedInfo) {
  const due = strikeDue;
  if (!due || due.att !== x.att.id) return;
  strikeDue = undefined;
  if (!x.hit || x.out.held || has(x.tgt, 'dead')) return;
  const who = name(x.att);
  const dmg = rollEv(x.ctx, who, 'Divine Strike', `${due.dice}d8`).total;
  x.ctx.log('roll', msg('log.cleric.strike', { target: name(x.tgt), dmg, type: due.type }), { who });
  settle(x.ctx, `${who}: Divine Strike`, [{ char: x.tgt.id, damage: dmg, type: due.type, by: x.att.id }]);
  if (due.type === 'lightning' && hasFeature(x.att, 'thunderbolt-strike') && !x.ctx.state.settings.dmCalcs) thunderbolt(x.ctx, x.att, x.tgt);
}

/** War God's Blessing: an attack by the war cleric or an ally within 30 ft misses by 10 or less -> +10 (the
 *  cleric's reaction and a Channel Divinity). Players ready it from the bar first; NPC and AI clerics by themselves. */
export function rolled(x: RolledInfo) {
  if (x.nat === 1 || x.nat >= x.critOn || x.total >= x.ac || x.total + 10 < x.ac) return;
  const s = x.ctx.state, f = FEAT.get('war-gods-blessing')!;
  const b = bodies(s).find(b => hasFeature(b.c, f.id) && (b.c.resources?._wgb || !asks(x.ctx, b.c)) && !hostile(b.c, x.att) && hostile(b.c, x.tgt)
    && gap(s, b.t, x.atok) <= 30 && canReact(x.ctx, b.c) && !!usesLeft(b.c, f));
  if (!b) return;
  x.total += 10;
  spendChannel(b.c);
  delete b.c.resources!._wgb;
  const eco = s.combat?.economy[b.c.id];
  if (eco) eco.reaction = false;
  x.ctx.log('act', msg('log.cleric.wgb', { target: name(x.att) }), { who: name(b.c) });
}

/** Blessings of Knowledge (expertise) and Acolyte of Nature (proficiency) top a check up to what the pick
 *  gives when the sheet's skill total doesn't include it yet. Blessing of the Trickster: Stealth advantage. */
export function roll(x: RollInfo) {
  if (x.kind === 'save' && corona(x)) x.adv(-1, 'corona');
  if (x.kind !== 'check') return;
  const c = x.c, ch = c.sheet.choices || {};
  if (x.key === 'stealth' && has(c, 'trickster')) x.adv(1, 'trickster');
  const picks = (id: string) => (hasFeature(c, id) ? ([] as string[]).concat(ch[id] || []) : []);
  const prof = statsOf(c).prof;
  const want = picks('blessings-of-knowledge').includes(x.key) ? 2 * prof : picks('acolyte-of-nature').includes(x.key) ? prof : 0;
  if (!want) return;
  const diff = mod(c.sheet.abilities[x.ability]) + want - checkBonus(c.sheet, x.key);
  if (diff > 0) x.bonus += `+${diff}`;
}

/** Corona of Light: a save against a fire or radiant spell by a foe of a shining light cleric within 60 ft. */
function corona(x: RollInfo) {
  const sp = x.spell ? SPELLS[x.spell] : undefined;
  if (!sp?.type || !/fire|radiant/.test(sp.type)) return false;
  const s = x.ctx.state, me = tokenOfChar(s, x.c.id);
  return !!me && bodies(s).some(b => has(b.c, 'corona') && b.c.resources?._corona && !isOut(b.c) && hostile(b.c, x.c) && gap(s, b.t, me) <= 60);
}

function endCorona(ctx: Ctx, c: Character) {
  if (c.resources) delete c.resources._corona;
  if (!has(c, 'corona')) return;
  dropConds(c, k => k === 'corona');
  ctx.log('act', msg('log.cleric.coronaEnds', { name: name(c) }));
}

const BPS = /^(bludgeoning|piercing|slashing)$/;

/** Turned and nature-charmed creatures snap out of it when hurt; Destructive Wrath maxes lightning and thunder;
 *  Avatar of Battle halves B/P/S damage that isn't from a spell (shortcut: magic weapons aren't told apart). */
export function damaged(x: DamageInfo) {
  const c = x.c;
  if (!x.spell && BPS.test(String(x.type || '').toLowerCase()) && hasFeature(c, 'avatar-of-battle')) x.amount = resist(x);
  let n = x.type && /lightning|thunder/.test(x.type) ? wrathMax(x.ctx, c, x.amount, x.type) : x.amount;
  if (n > 0) n = dampen(x.ctx, c, n, x.type);
  if (n > 0 && has(c, 'turned') && c.resources?._turned) endTurned(x.ctx, c);
  if (n > 0 && has(c, 'charmed') && c.resources?._natureCharm) endCharm(x.ctx, c);
  if (n > 0 && has(c, 'charmed') && c.resources?._suggested) endSuggestion(x.ctx, c);
  return n;
}

/** Dampen Elements: a nature cleric within 30 ft (or the creature itself) gives resistance to acid, cold, fire,
 *  lightning or thunder damage with its reaction. shortcut: used by itself (damage can't wait for an answer),
 *  not when the creature already resists the type. */
function dampen(ctx: Ctx, c: Character, n: number, type?: string) {
  const ty = String(type || '').toLowerCase();
  if (!/^(acid|cold|fire|lightning|thunder)$/.test(ty) || resisted(c.sheet, 2, ty) < 2) return n;
  const s = ctx.state, t = tokenOfChar(s, c.id);
  if (!t) return n;
  const b = bodies(s).find(b => hasFeature(b.c, 'dampen-elements') && !hostile(b.c, c) && gap(s, b.t, t) <= 30 && canReact(ctx, b.c));
  if (!b) return n;
  const eco = s.combat?.economy[b.c.id];
  if (eco) eco.reaction = false;
  ctx.log('act', msg('log.cleric.dampen', { name: name(c), type: ty }), { who: name(b.c) });
  return Math.floor(n / 2);
}

/** Destructive Wrath: the primed caster's spell (the latest one in the log) at its maximum; half that when a
 *  half-damage spell was saved against. shortcut: lasts the rest of the turn (a damage-roll hook would end it
 *  after the one roll). */
function wrathMax(ctx: Ctx, tgt: Character, n: number, type: string) {
  const s = ctx.state;
  const last = s.log.at(-1); // the spell's line is logged right before its damage is applied
  if (typeof last?.params?._sp !== 'string') return n;
  const caster = last && Object.values(s.characters).find(c => has(c, 'destructive-wrath') && name(c) === last.who);
  const sp = caster ? SPELLS[String(last.params!._sp).replace(/^sp\./, '')] : undefined;
  if (!caster || !sp?.type || !sp.type.includes(type)) return n;
  let slot = sp.lvl;
  for (let l = Math.max(1, sp.lvl); sp.lvl && l <= 9; l++) if (used(caster, `slot${l}`) > (caster.resources?.[`_dwSlot${l}`] || 0)) { slot = l; break; }
  const st = statsOf(caster);
  const max = maxOf(spellDice(sp, slot, st.level)) + (sp.mod ? st.castMod : 0);
  const mine = [...s.log].reverse().find(e => e.who === last.who && e.params?._sp === last.params!._sp && e.params?.target === name(tgt));
  return mine?.params?._res === 'frag.saved' ? (sp.half ? Math.floor(max / 2) : 0) : max;
}

function endTurned(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'turned');
  if (c.resources) delete c.resources._turned;
  ctx.log('act', msg('log.cleric.turnEnds', { name: name(c) }));
}
function endCharm(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'charmed');
  if (c.resources) delete c.resources._natureCharm;
  ctx.log('act', msg('log.cleric.charmEnds', { name: name(c) }));
}
function endSuggestion(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'charmed');
  if (c.resources) delete c.resources._suggested;
  ctx.log('act', msg('log.cleric.suggestEnds', { name: name(c) }));
}
function endRead(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'read-thoughts');
  if (c.resources) delete c.resources._thoughts;
  ctx.log('act', msg('log.cleric.readEnds', { name: name(c) }));
}
function endCloak(ctx: Ctx, c: Character) {
  if (c.resources) delete c.resources._shadowCloak;
  if (!has(c, 'invisible')) return;
  dropConds(c, k => k === 'invisible');
  ctx.log('act', msg('log.cleric.cloakEnds', { name: name(c) }));
}

/** Potent Spellcasting: WIS onto cleric cantrip damage (a changed copy of the spell for this cast). Remembers
 *  what Blessed Healer and Thunderbolt Strike need to know after the cast. */
export function casting(x: CastingInfo) {
  const c = x.c, sp = x.sp, s = x.ctx.state;
  castDue = undefined;
  const m = mod(c.sheet.abilities.wis);
  if (sp.lvl === 0 && sp.dmg && m > 0 && (hasFeature(c, 'potent-spellcasting') || hasFeature(c, 'potent-spellcasting-light')) && SPELLS[x.key]?.classes.includes('cleric')) {
    x.sp = { ...sp, dmg: `${sp.dmg}+${m}`, ...(sp.hurt ? { hurt: `${sp.hurt}+${m}` } : {}) };
  }
  // Supreme Healing: the healing dice of the cleric's own spells (upcast dice too) count as their maximum
  if (sp.kind === 'heal' && sp.dmg && /d/.test(sp.dmg) && !x.fromItem && hasFeature(c, 'supreme-healing')) {
    x.sp = { ...x.sp, dmg: String(maxOf(sp.dmg)), ...(sp.up?.dmg ? { up: { ...sp.up, dmg: String(maxOf(sp.up.dmg)) } } : {}) };
  }
  const healer = sp.kind === 'heal' && hasFeature(c, 'blessed-healer');
  const bolt = !!sp.type?.includes('lightning') && hasFeature(c, 'thunderbolt-strike') && !s.settings.dmCalcs;
  if (!healer && !bolt) return;
  castDue = {
    c: c.id,
    others: healer && x.targets.some(t => t.charId && t.charId !== c.id),
    ...(bolt ? { hp: new Map(bodies(s).map(b => [b.c.id, b.c.sheet.hp.cur + b.c.sheet.hp.temp])) } : {}),
  };
}

/** After a spell: Cloak of Shadows ends; Blessed Healer heals the caster; Thunderbolt Strike pushes the
 *  creatures its lightning hurt. */
export function cast(x: CastInfo) {
  const c = x.c, due = castDue;
  if (c.resources?._shadowCloak) endCloak(x.ctx, c);
  if (!due || due.c !== c.id) return;
  castDue = undefined;
  if (due.others && x.slot >= 1 && !has(c, 'dead')) heal(x.ctx, c, 2 + x.slot, 'Blessed Healer');
  if (due.hp) for (const b of bodies(x.ctx.state)) if (b.c.id !== c.id && b.c.sheet.hp.cur + b.c.sheet.hp.temp < (due.hp.get(b.c.id) ?? 0)) thunderbolt(x.ctx, c, b.c);
}

function endDuplicity(ctx: Ctx, c: Character) {
  const sc = scene(ctx.state), dups = dupsOf(ctx.state, c);
  if (c.resources) delete c.resources._dup;
  if (!sc || !dups.length) return;
  for (const t of dups) delete sc.tokens[t.id];
  ctx.log('act', msg('log.cleric.duplicityEnds', { name: name(c) }));
}

/** A turned creature spends its turn fleeing: a Dash away from its foes; no action left, no reactions. */
export function turnStart(ctx: Ctx, c: Character) {
  if (!has(c, 'turned') || !c.resources?._turned) return;
  const s = ctx.state, t = tokenOfChar(s, c.id), eco = s.combat?.economy[c.id];
  if (eco) Object.assign(eco, { action: false, reaction: false });
  const foes = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c)).map(b => b.t);
  if (!t || !foes.length) return;
  const step = ftPer(s), budget = Math.floor((speedOf(c) * 2) / step);
  const far = (p: { x: number; y: number }) => Math.min(...foes.map(f => gap(s, { ...p, size: t.size }, f)));
  let best = { x: t.x, y: t.y, d: far(t), path: null as ReturnType<typeof route> };
  for (let dx = -budget; dx <= budget; dx++) {
    for (let dy = -budget; dy <= budget; dy++) {
      const x = t.x + dx, y = t.y + dy, d = far({ x, y });
      if (d <= best.d || !freeAt(s, x, y, t.size, t.id)) continue;
      const path = route(s, t, x, y);
      if (path && pathFeet(path, step) <= budget * step) best = { x, y, d, path };
    }
  }
  if (best.path) walk(ctx, t, best.x, best.y, true, best.path);
  ctx.log('act', msg('log.cleric.turnedFlees', { name: name(c) }));
}

/** Minute-long effects count down at the end of the creature's turn; primed features end with the turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  dropConds(c, k => k === 'guided-strike' || k === 'destructive-wrath');
  const r = c.resources;
  if (!r) return;
  if (r._turned && --r._turned <= 0) endTurned(ctx, c);
  if (r._natureCharm && --r._natureCharm <= 0) endCharm(ctx, c);
  if (r._dup && --r._dup <= 0) endDuplicity(ctx, c);
  if (r._thoughts && --r._thoughts <= 0) endRead(ctx, c);
  if (r._shadowCloak && --r._shadowCloak <= 0) endCloak(ctx, c);
  if (r._corona && --r._corona <= 0) endCorona(ctx, c);
}

/** Rests end the minute-long effects (shortcut: a fight's end doesn't, the next rest does); a long rest ends the
 *  Trickster's blessing (an hour). */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  dropConds(c, k => k === 'guided-strike' || k === 'destructive-wrath' || (kind === 'long' && k === 'trickster'));
  if (has(c, 'turned') && c.resources?._turned) endTurned(ctx, c);
  if (has(c, 'charmed') && c.resources?._natureCharm) endCharm(ctx, c);
  endDuplicity(ctx, c);
  if (has(c, 'corona')) endCorona(ctx, c);
  if (has(c, 'read-thoughts') && c.resources?._thoughts) endRead(ctx, c);
  if (c.resources?._shadowCloak || hasFeature(c, 'cloak-of-shadows-trickery')) endCloak(ctx, c); // a long rest has cleared the counter already
  if (kind === 'long' && has(c, 'charmed') && c.resources?._suggested) endSuggestion(ctx, c); // Suggestion: 8 hours
  if (c.resources) for (const k of Object.keys(c.resources)) if (k === '_attacked' || k === '_strike' || k === '_wgb' || k.startsWith('_dwSlot')) delete c.resources[k];
}

/** What the spell preparation screen offers a cleric: how many to prepare (WIS mod + level, at least 1), the
 *  domain spells that are always prepared (not counted) and the cleric spells of the levels it has slots for. */
export function preparation(c: Character) {
  const st = statsOf(c);
  const always = alwaysPrepared(c.sheet);
  const options = classSpells('cleric', st.slotsMax.length).filter(k => SPELLS[k].lvl > 0 && !always.includes(k));
  return { count: preparedFull(clsLevel(c, 'cleric'), st.castMod), always, options, prepared: (c.sheet.prepared || []).filter(k => options.includes(k)) };
}
