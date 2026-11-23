// What a spellcasting creature casts on its turn (monsterTurn, server/rules/monster.ts). It looks at its own
// action bar (shared/hotbar.ts buildEntries: slots, innate uses and preparation are already checked there) and
// rates every castable spell from where it stands: damage by average dice and the share likely to land, areas by
// the foes inside minus the allies, healing when an ally is at half HP or less, control (save + condition) most
// in the first rounds. A running concentration spell is kept unless the new one is of a higher level.
// shortcut: buffs, marks, summons, teleports and utility spells are never picked, no upcasting, and it only casts
// from where it stands (no walking into range first); add them when monsters need them.
import type { Character, Economy, Token } from '../../shared/types.ts';
import { buildEntries } from '../../shared/hotbar.ts';
import { SPELLS, avgDice, rangeOf, spellCount, spellDice, statsOf, type SpellDef } from '../../shared/spells.ts';
import { boxesSee } from '../../shared/vision.ts';
import { scene, type Ctx } from '../table.ts';
import { bodies, ftPer, gap, has, hostile, inArea, isOut } from './core.ts';
import { activeOf, concOf } from './spells.ts';

export interface SpellPlan {
  key: string;
  targets: Token[];
  at?: [number, number];
  value: number; // expected damage-like worth, comparable with a weapon's average damage x HIT
  cost: 'action' | 'bonus';
}
export interface SpellTactics {
  spells?: boolean; // "spells first": spells count half again
  support?: boolean; // "heal allies": healing counts double and starts earlier
}

/** The chance an attack or a save goes the caster's way (a rough 5e average). */
export const HIT = 0.65;
const CONTROL = 12; // worth of taking a foe out of the fight for a while (a few rounds of its damage)

/** The best spell to cast now, or undefined (nothing castable worth it). `foes` = the targets it may pick. */
export function pickSpell(ctx: Ctx, c: Character, me: Token, foes: Token[], tac: SpellTactics, eco?: Economy): SpellPlan | undefined {
  const s = ctx.state, st = statsOf(c), sc = scene(s);
  const run = concOf(c);
  const round = s.combat?.round || 1;
  const all = bodies(s).filter(b => !has(b.c, 'dead'));
  const foeChars = new Set(foes.map(t => t.charId));
  const allies = all.filter(b => b.c.side === c.side && !hostile(c, b.c));
  let best: SpellPlan | undefined;
  const offer = (p: SpellPlan) => {
    p.value *= tac.spells ? 1.5 : 1;
    if (p.value > 0 && (!best || p.value > best.value)) best = p;
  };
  for (const e of buildEntries(c, s)) {
    if (e.kind !== 'spell' || e.disabled || (e.cost !== 'action' && e.cost !== 'bonus')) continue;
    if (eco && !eco[e.cost]) continue;
    const key = e.id.slice(6), sp = SPELLS[key];
    if (!sp || sp.noFirst || sp.again || sp.special) continue;
    if (sp.conc && run && SPELLS[run.spell] && SPELLS[run.spell].lvl >= sp.lvl) continue; // keep the running one
    if (sp.rounds && activeOf(c, key)) continue;
    const range = rangeOf(c, key) || 5;
    const dmg = avgDice(spellDice(sp, sp.lvl, st.castLevel)) + (sp.mod ? st.castMod : 0);
    const n = spellCount(sp, sp.lvl, st.castLevel);
    const cost = e.cost;
    const inReach = foes.filter(t => gap(s, me, t) <= range && boxesSee(sc, me, t)).sort((a, b) => gap(s, me, a) - gap(s, me, b));
    const condWorth = (sp: SpellDef, t: Token) => {
      const x = t.charId ? s.characters[t.charId] : undefined;
      if (!sp.cond || !x || sp.cond.split(',').every(k => has(x, k))) return 0;
      return CONTROL * (round <= 2 ? 1 : 0.5);
    };
    switch (sp.kind) {
      case 'atk':
        if (inReach[0]) offer({ key, targets: [inReach[0]], value: dmg * n * HIT + condWorth(sp, inReach[0]) * HIT, cost });
        break;
      case 'auto':
        if (inReach[0]) offer({ key, targets: [inReach[0]], value: dmg * n, cost });
        break;
      case 'save': {
        const list = inReach.filter(t => dmg || condWorth(sp, t)).slice(0, n);
        const value = list.reduce((v, t) => v + dmg * (sp.half ? 0.8 : HIT) + condWorth(sp, t) * HIT, 0);
        if (list.length) offer({ key, targets: list, value, cost });
        break;
      }
      case 'area': {
        const self = sp.origin === 'self' && sp.shape === 'circle';
        const points: [number, number][] = self ? [[me.x, me.y]] : foes
          .filter(t => (sp.origin === 'point' ? Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y)) * ftPer(s) <= (sp.range || 0) : gap(s, me, t) <= (sp.size || 0)))
          .map(t => [t.x, t.y]);
        const pool = sp.pool ? avgDice(spellDice(sp, sp.lvl, st.castLevel)) : 0;
        for (const at of points) {
          const inside = all.filter(b => inArea(s, sp.shape!, sp.size!, sp.origin!, me, at, b.t) && (!sp.foes || hostile(c, b.c)));
          let value = 0;
          for (const b of inside) {
            const foe = foeChars.has(b.c.id) && !isOut(b.c);
            const each = sp.pool ? (b.c.sheet.hp.cur <= pool ? CONTROL : 0) : dmg * (sp.save ? (sp.half ? 0.8 : HIT) : 1) + condWorth(sp, b.t) * HIT;
            if (foe) value += each;
            else if (!hostile(c, b.c)) value -= each * 1.5; // friendly fire hurts more than it helps
          }
          if (inside.some(b => foeChars.has(b.c.id))) offer({ key, targets: [], at, value, cost });
        }
        break;
      }
      case 'heal': {
        const low = allies
          .filter(b => b.c.sheet.hp.cur <= b.c.sheet.hp.max * (tac.support ? 0.75 : 0.5) && (b.t.id === me.id || gap(s, me, b.t) <= range))
          .sort((a, b) => a.c.sheet.hp.cur / a.c.sheet.hp.max - b.c.sheet.hp.cur / b.c.sheet.hp.max)
          .slice(0, n);
        if (!low.length) break;
        const amount = dmg + (sp.noMod ? 0 : st.castMod);
        const value = low.reduce((v, b) => v + Math.min(amount, b.c.sheet.hp.max - b.c.sheet.hp.cur) + (isOut(b.c) ? 10 : 0), 0) * (tac.support ? 3 : 1.5);
        offer({ key, targets: low.map(b => b.t), value, cost });
        break;
      }
    }
  }
  return best;
}
