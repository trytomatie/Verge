// What a spellcasting creature casts on its turn (monsterTurn, server/rules/monster.ts). It looks at its own
// action bar (shared/hotbar.ts buildEntries: slots, innate uses and preparation are already checked there) and
// rates every castable spell, at every slot level it could spend, from a given square: damage by average dice
// and the share likely to land (capped by the target's HP, a kill counts a bit more), areas by the foes inside
// minus the allies, healing when an ally is at half HP or less, control (save + condition) most in the first
// rounds and on the most dangerous foe not already out of the fight. Spending a slot costs worth (higher slots
// are scarcer), so cantrips win against weak targets and upcasting only happens when it pays. A running
// concentration spell is kept unless the new one is of a higher level.
// shortcut: buffs, marks, summons, teleports and utility spells are never picked; add them when monsters need them.
import type { Character, Economy, Token } from '../../shared/types.ts';
import { buildEntries, slotFor, spellBlock } from '../../shared/hotbar.ts';
import { SPELLS, avgDice, avgHit, innateOf, rangeOf, spellCount, spellDice, statsOf } from '../../shared/spells.ts';
import { boxesSee, seesCreature } from '../../shared/vision.ts';
import { scene, type Ctx } from '../table.ts';
import { bodies, gap, has, hostile, inArea, isOut, pointFt } from './core.ts';
import { activeOf, concOf } from './spells.ts';

export interface SpellPlan {
  key: string;
  targets: Token[];
  at?: [number, number];
  slot?: number; // the slot level to spend (a leveled spell cast from slots)
  value: number; // expected damage-like worth, comparable with a weapon's average damage x HIT
  cost: 'action' | 'bonus';
}
export interface SpellTactics {
  spells?: boolean; // "spells first": spells count half again, slots cost half
  support?: boolean; // "heal allies": healing counts double and starts earlier
  boss?: boolean; // "boss": daily spells and slots cost half, control stays worth it after round 2
}

/** The chance an attack or a save goes the caster's way (a rough 5e average). */
export const HIT = 0.65;
const CONTROL = 12; // worth of taking a foe out of the fight for a while (a few rounds of its damage)
const OUT = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'asleep', 'incapacitated', 'down'];

/** How dangerous a creature is: its level, its best weapon's average damage, 2 per spell slot level. */
export function threatOf(x: Character) {
  const st = statsOf(x);
  return st.level + Math.max(0, ...x.sheet.attacks.map(a => avgHit(a.damage))) + 2 * st.slotsMax.filter(n => n > 0).length;
}

/** The best spell to cast from `me` (its square), or undefined (nothing castable worth it). `foes` = the targets
 *  it may pick; `only` limits it to action or bonus-action spells. */
export function pickSpell(ctx: Ctx, c: Character, me: Token, foes: Token[], tac: SpellTactics, eco?: Economy, only?: 'action' | 'bonus'): SpellPlan | undefined {
  const s = ctx.state, st = statsOf(c), sc = scene(s);
  const run = concOf(c);
  const round = s.combat?.round || 1;
  const all = bodies(s).filter(b => !has(b.c, 'dead'));
  const foeChars = new Set(foes.map(t => t.charId));
  const allies = all.filter(b => b.c.side === c.side && !hostile(c, b.c));
  const charOf = (t: Token) => (t.charId ? s.characters[t.charId] : undefined);
  const hpOf = (t: Token) => { const x = charOf(t); return x ? x.sheet.hp.cur + x.sheet.hp.temp : 99; };
  const worth = (t: Token, d: number) => (d >= hpOf(t) ? hpOf(t) + 4 : d); // overkill is wasted, a kill counts a bit more
  const maxThreat = Math.max(1, ...foes.map(t => { const x = charOf(t); return x ? threatOf(x) : 0; }));
  const immune = (x: Character, k: string) => !!(x.libraryId && s.library[x.libraryId]?.condImmune?.includes(k));
  const cheap = tac.boss || tac.spells ? 0.5 : 1;
  let best: SpellPlan | undefined;
  const offer = (p: SpellPlan, spend: number) => {
    p.value = p.value * (tac.spells ? 1.5 : 1) - spend;
    if (p.value > 0 && (!best || p.value > best.value)) best = p;
  };
  for (const e of buildEntries(c, s)) {
    if (e.kind !== 'spell' || e.disabled || (e.cost !== 'action' && e.cost !== 'bonus')) continue;
    if ((eco && !eco[e.cost]) || (only && e.cost !== only)) continue;
    const key = e.id.slice(6), sp = SPELLS[key];
    if (spellBlock(s, c, key, e.cost)) continue; // after a bonus-action spell only a cantrip
    if (!sp || sp.noFirst || sp.again || sp.special) continue;
    if (sp.conc && run && SPELLS[run.spell] && SPELLS[run.spell].lvl >= sp.lvl) continue; // keep the running one
    if (sp.rounds && activeOf(c, key)) continue;
    const range = rangeOf(c, key) || 5;
    const cost = e.cost;
    const per = innateOf(c.sheet, key);
    // innate: its own level, a daily use costs its level (at will: nothing); slots: every free level, cost level squared
    const levels = per !== undefined || !sp.lvl ? [sp.lvl] : e.upcast || [slotFor(c, sp.lvl) || sp.lvl];
    const spendOf = (l: number) => (!sp.lvl || per === 0 ? 0 : (per !== undefined ? l : l * l) * cheap);
    // line of sight; a spell at "a creature you can see" (Hold Person) also needs light, no magical darkness, no invisibility
    const seen = (t: Token) => (sp.sight ? seesCreature(s, c, me, t) : boxesSee(sc, me, t));
    const inReach = foes.filter(t => gap(s, me, t) <= range && seen(t));
    const condWorth = (t: Token) => {
      const x = charOf(t);
      if (!sp.cond || sp.timed || !x || OUT.some(k => has(x, k)) || sp.cond.split(',').every(k => has(x, k) || immune(x, k))) return 0;
      return CONTROL * (round <= 2 || tac.boss ? 1 : 0.5) * (0.75 + (0.5 * threatOf(x)) / maxThreat);
    };
    // the most worth first (control on the dangerous, kills), then the nearest
    const byWorth = (d: number) => inReach.map(t => ({ t, v: worth(t, d), cw: condWorth(t) }))
      .sort((a, b) => b.v + b.cw - (a.v + a.cw) || gap(s, me, a.t) - gap(s, me, b.t));
    for (const lvl of levels) {
      const plan = (p: Omit<SpellPlan, 'key' | 'cost' | 'slot'>) =>
        offer({ key, cost, ...(per === undefined && sp.lvl ? { slot: lvl } : {}), ...p }, spendOf(lvl));
      const dmg = avgDice(spellDice(sp, lvl, st.castLevel)) + (sp.mod ? st.castMod : 0);
      const n = spellCount(sp, lvl, st.castLevel);
      switch (sp.kind) {
        case 'atk':
        case 'auto': {
          const top = byWorth(dmg * n)[0];
          const land = sp.kind === 'atk' ? HIT : 1;
          if (top) plan({ targets: [top.t], value: (top.v + top.cw) * land });
          break;
        }
        case 'save': {
          const list = byWorth(dmg).filter(x => dmg || x.cw).slice(0, n);
          const value = list.reduce((v, x) => v + x.v * (sp.half ? 0.8 : HIT) + x.cw * HIT, 0);
          if (list.length) plan({ targets: list.map(x => x.t), value });
          break;
        }
        case 'area': {
          const self = sp.origin === 'self' && sp.shape === 'circle';
          const points: [number, number][] = self ? [[me.x, me.y]] : foes
            .filter(t => (sp.origin === 'point' ? pointFt(s, me, [t.x, t.y]) <= (sp.range || 0) : gap(s, me, t) <= (sp.size || 0)))
            .map(t => [t.x, t.y]);
          const pool = sp.pool ? avgDice(spellDice(sp, lvl, st.castLevel)) : 0;
          for (const at of points) {
            const inside = all.filter(b => b.c.id !== c.id && inArea(s, sp.shape!, sp.size!, sp.origin!, me, at, b.t, sp.width) && (!sp.foes || hostile(c, b.c)));
            let value = 0;
            for (const b of inside) {
              const foe = foeChars.has(b.c.id) && !isOut(b.c);
              const each = sp.pool ? (b.c.sheet.hp.cur <= pool ? CONTROL : 0) : worth(b.t, dmg) * (sp.save ? (sp.half ? 0.8 : HIT) : 1) + condWorth(b.t) * HIT;
              if (foe) value += each;
              else if (!hostile(c, b.c)) value -= each * 1.5; // friendly fire hurts more than it helps
            }
            if (inside.some(b => foeChars.has(b.c.id))) plan({ targets: [], at, value });
          }
          break;
        }
        case 'heal': {
          const low = allies
            .filter(b => b.c.sheet.hp.cur <= b.c.sheet.hp.max * (tac.support ? 0.75 : 0.5) && (b.t.id === me.id || (gap(s, me, b.t) <= range && (!sp.sight || seesCreature(s, c, me, b.t)))))
            .sort((a, b) => a.c.sheet.hp.cur / a.c.sheet.hp.max - b.c.sheet.hp.cur / b.c.sheet.hp.max)
            .slice(0, n);
          if (!low.length) break;
          const amount = dmg + (sp.noMod ? 0 : st.castMod);
          const value = low.reduce((v, b) => v + Math.min(amount, b.c.sheet.hp.max - b.c.sheet.hp.cur) + (isOut(b.c) ? 10 : 0), 0) * (tac.support ? 3 : 1.5);
          plan({ targets: low.map(b => b.t), value });
          break;
        }
      }
    }
  }
  return best;
}
