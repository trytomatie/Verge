// The Xanathar's / Tasha's spells that need their own code (data: shared/spells/xge-tce.ts): the weapon cantrips
// Booming Blade and Green-Flame Blade, Booming Blade's thunder when the target walks away, Lightning Lure's pull,
// and Absorb Elements (the reaction to elemental damage; its resistance and rider live in spell-conds.ts and the
// marks). server/rules/spells.ts calls in from castSpell and installs the hooks.
import type { Character, Token } from '../../shared/types.ts';
import { cantripScale, statsOf, title, weaponInfo, type SpellDef } from '../../shared/spells.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import type { Sq } from '../../shared/collision.ts';
import { charOfToken, refuse, tokenOfChar, type Ctx } from '../table.ts';
import { weaponAttack } from './combat.ts';
import { addCond, adjFt, dropConds, ftPer, gap, has, isOut, name, rollEv, settle, signed, spellHooks, type Hit } from './core.ts';

const spKey = (key: string) => `sp.${key}`;
export const ELEMENTS = ['acid', 'cold', 'fire', 'lightning', 'thunder'];

/** The caster's melee weapon that reaches this creature (not an unarmed strike: the blades need a weapon). */
export function bladeWeapon(ctx: Ctx, c: Character, me: Token, t?: Token) {
  const melee = weaponsOf(c).filter(w => weaponInfo(w).reach > 0 && !/unarmed/i.test(w.name));
  return t ? melee.find(w => gap(ctx.state, me, t) <= weaponInfo(w).reach) : melee[0];
}

/** Booming Blade, Green-Flame Blade: one melee weapon attack; on a hit the spell's part. From level 5 the target
 *  takes extra dice (doubled on a crit like the weapon's). Booming: the target is sheathed in thunder until the
 *  caster's next turn; walking away then costs it 1d8 thunder (more dice at 5/11/17). Green-flame: the fire leaps
 *  to a second creature within 5 ft of the first (the second target), the casting modifier in fire damage. */
export function bladeStrike(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, targets: Token[]) {
  const s = ctx.state, t = targets[0], tc = charOfToken(s, t.id)!;
  const w = bladeWeapon(ctx, c, me, t);
  if (!w) return refuse(bladeWeapon(ctx, c, me) ? 'err.outOfReach' : 'err.noMeleeWeapon', { name: name(tc), d: gap(s, me, t), what: title(key), reach: 5 });
  const other = sp.blade === 'leap' ? targets.find(x => x.id !== t.id && x.id !== me.id) : undefined;
  const oc = other && charOfToken(s, other.id);
  if (other && (!oc || has(oc, 'dead'))) return refuse('err.pickLiving');
  if (other && gap(s, t, other) > adjFt(s)) return refuse('err.tooFarFromFirst', { name: name(oc!), ft: 5 });
  ctx.emit({ type: 'fx', fx: key, from: me.id, to: t.id });
  ctx.log('act', msg('log.spOn', { _sp: spKey(key), _up: '', targets: name(tc) }), { who: name(c) });
  const r = weaponAttack(ctx, c, me, w, t);
  if (typeof r === 'string' || !r) return r || refuse('err.pickTarget');
  const d = r.data as { hit: boolean; crit: boolean; damage: number };
  const landed = d.hit && !tc.ask?.hit && !has(tc, 'dead'); // a hit held for Shield: the spell's part is lost
  const st = statsOf(c), more = cantripScale(st.castLevel) - 1, type = sp.type!;
  const out: Record<string, unknown> = { ...d };
  if (!landed) return { data: out, hold: { targets: [] } };
  if (more) {
    const n = Math.max(0, rollEv(ctx, name(c), `${title(key)} ${type}`, `${more}d8`, { crit: d.crit }).total);
    settle(ctx, `${name(c)}: ${title(key)}`, [{ char: tc.id, damage: n, type, by: c.id, spell: true }]);
    out.extra = n;
  }
  if (sp.blade === 'boom' && !isOut(tc) && s.combat) { // out of a fight the caster's next turn is at once: nothing lasts
    if (addCond(tc, 'booming', ctx)) spellHooks.timed?.(ctx, tc, 'booming', { end: 'start', of: c.id });
    ctx.log('act', msg('log.isCond', { name: name(tc), _cond: 'cond.booming' }));
  }
  if (sp.blade === 'leap' && oc) {
    const expr = more ? `${more}d8${st.castMod ? signed(st.castMod) : ''}` : String(Math.max(0, st.castMod));
    const n = Math.max(0, rollEv(ctx, name(c), `${title(key)} leaps`, expr).total);
    ctx.emit({ type: 'fx', fx: key, from: t.id, to: other!.id });
    settle(ctx, `${name(c)}: ${title(key)} -> ${name(oc)}`, [{ char: oc.id, damage: n, type, by: c.id, spell: true }]);
    out.leap = { target: name(oc), damage: n };
  }
  return { data: out, hold: { targets: [] } };
}

/** Booming Blade: a sheathed creature that walks 5 ft or more of its own will takes the thunder, and the spell ends
 *  (pushes and pulls don't count). */
export function boomingMoved(ctx: Ctx, t: Token, path: Sq[], willing?: boolean) {
  const s = ctx.state, c = t.charId ? s.characters[t.charId] : undefined;
  if (willing === false || !c || !has(c, 'booming') || has(c, 'dead')) return;
  let squares = 0;
  for (let i = 1; i < path.length; i++) squares += Math.max(Math.abs(path[i][0] - path[i - 1][0]), Math.abs(path[i][1] - path[i - 1][1]));
  if (squares * ftPer(s) < 5) return;
  const tm = c.timed?.find(x => x.cond === 'booming');
  const x = tm && s.characters[tm.of];
  dropConds(c, k => k === 'booming');
  if (c.timed) c.timed = c.timed.filter(y => y.cond !== 'booming');
  if (c.timed && !c.timed.length) c.timed = undefined;
  if (!x) return;
  const n = Math.max(0, rollEv(ctx, name(x), 'Booming Blade thunder', `${cantripScale(statsOf(x).castLevel)}d8`).total);
  ctx.emit({ type: 'fx', fx: 'booming blade', to: t.id });
  ctx.log('act', msg('log.boomed', { name: name(c) }), { who: name(x) });
  settle(ctx, `${name(x)}: ${title('booming blade')}`, [{ char: c.id, damage: n, type: 'thunder', by: x.id, spell: true }]);
}

/** Lightning Lure: those who fail the STR save are pulled up to 10 ft (saves() does it), then those within 5 ft of
 *  the caster take the lightning. */
export function lureAfter(ctx: Ctx, c: Character, key: string, sp: SpellDef, failed: string[], dice: string) {
  const s = ctx.state, me = tokenOfChar(s, c.id);
  const near = failed.map(id => s.characters[id]).filter(x => {
    const t = x && tokenOfChar(s, x.id);
    return !!me && !!t && !has(x, 'dead') && gap(s, me, t) <= adjFt(s);
  });
  if (!near.length) return 0;
  const n = Math.max(0, rollEv(ctx, name(c), `${title(key)} damage`, dice).total);
  settle(ctx, `${name(c)}: ${title(key)}`, near.map((x): Hit => ({ char: x.id, damage: n, type: sp.type, by: c.id, spell: true })));
  return n;
}
