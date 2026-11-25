// scaleFight: brings a fight up to the band of the table's difficulty setting (shared/difficulty.ts has the
// rules and the plan) with creatures from the campaign library. The log line at a fight's start is in
// server/rules/difficulty-log.ts.
//   scaleFight {fight?, scene?}: with `fight`, a prepared fight (Scene.encounters) gets more creatures in its
//     groups (more of a creature already in it, or a new group where its closest kin stands); without, the
//     enemies on the active scene (a fight about to start, or going on) get new tokens next to their closest
//     kin: free squares in line of sight of that creature, the party's blind spots first, hidden when it is;
//     during a fight they roll initiative and join it.
import type { GameState, Id, NpcTemplate, PreparedFight, Scene } from '../shared/types.ts';
import { msg } from '../shared/i18n/index.ts';
import { spotsIn } from '../shared/areas.ts';
import { perSquare, sizeCells } from '../shared/grid.ts';
import { sizeSquares } from '../shared/statblock.ts';
import { boxesSee, sees } from '../shared/vision.ts';
import { addsText, difficultyOf, fightFoes, kinOf, partyLevels, planScale, type Plan } from '../shared/difficulty.ts';
import { core, isDmSide, refuse, type Ctx, type Handler } from './table.ts';
import { rulesHandlers } from './rules/index.ts';
import { buffered } from './rules/core.ts';

const MAX_GROUPS = 10, MAX_COUNT = 20; // as server/encounters.ts

const sceneOf = (s: GameState, id?: Id) => s.scenes[id || s.activeScene];

/** A prepared fight's creatures as foes for the rating. */
const groupFoes = (s: GameState, e: PreparedFight) =>
  e.groups.flatMap(g => Array.from({ length: g.count }, () => ({ name: s.library[g.libraryId]?.sheet.name || '?', cr: s.library[g.libraryId]?.cr, libraryId: g.libraryId })));

/** Adds the plan's creatures to a prepared fight's groups. */
function scalePrepared(s: GameState, e: PreparedFight, adds: NpcTemplate[]): PreparedFight {
  const groups = e.groups.map(g => ({ ...g }));
  for (const t of adds) {
    const same = groups.find(g => g.libraryId === t.id && g.count < MAX_COUNT);
    if (same) { same.count++; continue; }
    if (groups.length >= MAX_GROUPS) break;
    // stands where its closest kin stands
    const near = groups.reduce((a, g) => (kinOf(t, [s.library[g.libraryId]].filter(Boolean)) > kinOf(t, [s.library[a.libraryId]].filter(Boolean)) ? g : a), groups[0]);
    groups.push({ libraryId: t.id, count: 1, ...(near.area ? { area: near.area } : { cells: near.cells }) });
  }
  return { ...e, groups };
}

/** Places the plan's creatures next to their closest kin among the enemies on the active scene. */
function scaleLive(ctx: Ctx, sc: Scene, adds: NpcTemplate[]): Id[] | string {
  const s = ctx.state;
  const foes = fightFoes(s).map(f => ({ f, t: sc.tokens[f.tokenId!], tpl: f.libraryId ? s.library[f.libraryId] : undefined }));
  const pcs = Object.values(sc.tokens).flatMap(t => {
    const c = t.charId ? s.characters[t.charId] : undefined;
    return c && c.kind === 'pc' && c.side === 'party' && c.sheet.hp.cur > 0 ? [{ c, t }] : [];
  });
  const taken = Object.values(sc.tokens).map(t => ({ x: t.x, y: t.y, size: t.size }));
  const k = perSquare(sc.grid), R = 3 * k;
  const placed: Id[] = [];
  for (const tpl of adds) {
    const size = sizeCells(sizeSquares(tpl.size), sc.grid);
    const anchor = foes.reduce((a, b) => (kinOf(tpl, b.tpl ? [b.tpl] : [], [b.f.name]) > kinOf(tpl, a.tpl ? [a.tpl] : [], [a.f.name]) ? b : a), foes[0]).t;
    const cells: { k: string; seen: boolean; d: number }[] = [];
    for (let y = anchor.y - R; y <= anchor.y + anchor.size + R - 1; y += k) {
      for (let x = anchor.x - R; x <= anchor.x + anchor.size + R - 1; x += k) {
        if (x < 0 || y < 0 || x + size > sc.grid.cols || y + size > sc.grid.rows) continue;
        const box = { x, y, size };
        if (!boxesSee(sc, anchor, box)) continue; // the same room: not through a wall
        cells.push({ k: `${x},${y}`, seen: pcs.some(p => sees(s, p.c, p.t, box)), d: Math.hypot(x - anchor.x, y - anchor.y) });
      }
    }
    cells.sort((a, b) => Number(a.seen) - Number(b.seen) || a.d - b.d); // the party's blind spots first
    const [p] = spotsIn(sc, cells.length ? cells.map(c => c.k) : [`${anchor.x},${anchor.y}`], [size], taken, true);
    const r = core.placeToken(ctx, { libraryId: tpl.id, x: p.x, y: p.y, hidden: anchor.hidden || undefined });
    if (typeof r === 'string') return r;
    const id = (r as { data: { token: Id } }).data.token;
    if (s.combat && anchor.hidden) rulesHandlers.joinFight(ctx, { token: id }); // visible ones joined on placing
    taken.push({ ...p, size });
    placed.push(id);
  }
  return placed;
}

export const difficultyHandlers: Record<string, Handler> = {
  scaleFight: buffered((ctx, a: { fight?: Id; scene?: Id }) => {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const s = ctx.state, setting = difficultyOf(s), levels = partyLevels(s);
    if (!levels.length) return refuse('err.scale.noParty');
    const sc = sceneOf(s, a.scene);
    if (!sc) return 'No such scene';
    let plan: Plan, what: string;
    let tokens: Id[] = [];
    if (a.fight) {
      const e = sc.encounters?.find(x => x.id === a.fight);
      if (!e) return refuse('err.fight.none', { name: String(a.fight) });
      plan = planScale(levels, groupFoes(s, e), Object.values(s.library), setting);
      if (plan.adds.length) sc.encounters = sc.encounters!.map(x => (x === e ? scalePrepared(s, e, plan.adds) : x));
      what = e.name;
    } else {
      if (sc.id !== s.activeScene) return refuse('err.fight.otherScene', { name: sc.name });
      const foes = fightFoes(s);
      if (!foes.length) return refuse('err.scale.noFoes');
      plan = planScale(levels, foes, Object.values(s.library), setting);
      const r = plan.adds.length ? scaleLive(ctx, sc, plan.adds) : [];
      if (typeof r === 'string') return r;
      tokens = r;
      what = '';
    }
    const out = { added: plan.adds.length, adds: addsText(plan.adds), before: plan.before.adjusted, after: plan.after.adjusted, rating: plan.after.rating, lo: plan.target.lo, hi: plan.target.hi, reached: plan.reached, tokens };
    if (!plan.adds.length) return plan.reached ? refuse('err.scale.onTarget', { _setting: `diff.set.${setting}`, adjusted: out.before, lo: out.lo }) : refuse('err.scale.noFit');
    ctx.log('sys', msg('log.scaled', { what: what || sc.name, adds: out.adds, before: out.before, after: out.after, _rating: `diff.${out.rating}` }), { secret: true });
    return { data: out };
  }),
};
