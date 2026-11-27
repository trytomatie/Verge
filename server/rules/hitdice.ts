// Spending hit dice (pool and healing math: shared/hitdice.ts).
//
// A short rest (combat.ts `rest`) calls restDice: creatures no human plays (unclaimed PCs, NPC companions, AI
// player seats) spend at once, one die at a time until the next die would overheal by more than half a die;
// every creature an online player holds that is hurt and has dice left gets a card (client/src/restcard.tsx), and
// the rest stays open in `GameState.rest` until each of them pressed Done (or has nothing left to spend), the DM
// ends it (`restEnd`), a fight starts or another rest is called. Players spend only inside that window, for
// creatures they hold; the DM side (and the AI's spend_hit_dice) may spend for anyone any time out of a fight.
// Song of Rest: a resting bard's die (shared/classes/bard.ts songDie, the best singer's) goes once to each creature
// that spends at least one die in that short rest. A long rest gives back half the total (at least 1).
import { songDie } from '../../shared/classes/bard.ts';
import { dieHeal, dieRange, hitDice } from '../../shared/hitdice.ts';
import { hasFeature, holderOf } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Character, GameState, Id } from '../../shared/types.ts';
import { controls, isDmSide, refuse, type Ctx, type Handler } from '../table.ts';
import { has, heal, isOut, name, rollEv } from './core.ts';

export type Spent = { dice: number; hp: number };

/** An online human (not an AI seat, not in the lobby) holds this creature: they spend with the card. */
export function playerSpends(s: GameState, c: Character): boolean {
  const pid = holderOf(s, c), p = pid ? s.players[pid] : undefined;
  return !!p && !!p.online && !p.lobby && !p.seat;
}

const hurt = (c: Character) => c.sheet.hp.cur < c.sheet.hp.max - (c.resources?.woundHp || 0);
/** Has dice left, is hurt and alive. */
export const canSpend = (s: GameState, c: Character) => !has(c, 'dead') && hurt(c) && !!hitDice(s, c)?.left;

/** Rolls `n` dice (and the song die once, if given) and heals; returns what it spent and healed. No log line. */
function roll(ctx: Ctx, c: Character, n: number, song: number): Spent & { song: number } {
  const one = dieHeal(c);
  let gain = 0;
  for (let i = 0; i < n; i++) {
    const p = hitDice(ctx.state, c)!; // multiclassed: the die size can change from one die to the next
    gain += one(rollEv(ctx, name(c), 'Hit die', `1d${p.die}`).total);
    c.sheet.hitDiceUsed = p.used + 1;
  }
  const hp = heal(ctx, c, gain, 'hit dice', true);
  const sang = song ? heal(ctx, c, rollEv(ctx, name(c), 'Song of Rest', `1d${song}`).total, 'Song of Rest', true) : 0;
  return { dice: n, hp: hp + sang, song: sang };
}

function logSpent(ctx: Ctx, c: Character, r: Spent & { song: number }) {
  const p = { name: name(c), n: r.dice, hp: r.hp, cur: c.sheet.hp.cur, max: c.sheet.hp.max };
  ctx.log('act', msg(r.dice === 1 ? 'log.hd.spend1' : 'log.hd.spend', p));
  if (r.song) ctx.log('act', msg('log.hd.song', { name: name(c), n: r.song }));
}

/** The song die this rest, if `c` gets it now (spent its first die in the window). */
function songFor(s: GameState, c: Character): number {
  const w = s.rest;
  if (!w?.song || w.sang.includes(c.id)) return 0;
  w.sang.push(c.id);
  return w.song;
}

/** Spends dice one at a time while the next one (on average) overheals by at most half a die. */
function autoSpend(ctx: Ctx, c: Character, song: number): Spent | undefined {
  const s = ctx.state;
  let dice = 0, hp = 0, sang = 0;
  for (;;) {
    const p = hitDice(s, c);
    if (!p?.left || !canSpend(s, c)) break;
    const missing = c.sheet.hp.max - (c.resources?.woundHp || 0) - c.sheet.hp.cur;
    if (dieRange(c, p.die).avg - missing > p.die / 2) break;
    const r = roll(ctx, c, 1, dice ? 0 : song);
    dice++, hp += r.hp, sang += r.song;
  }
  if (!dice) return;
  logSpent(ctx, c, { dice, hp, song: sang });
  return { dice, hp };
}

/** The rest's part for hit dice: a long rest gives back half; a short one auto-spends for creatures no human plays
 *  and opens the window for the rest. Returns what was spent and who still spends. */
export function restDice(ctx: Ctx, rested: Character[], kind: 'short' | 'long'): { spent: Record<string, Spent>; waiting: string[] } {
  const s = ctx.state;
  delete s.rest;
  const spent: Record<string, Spent> = {};
  if (kind === 'long') {
    for (const c of rested) {
      const p = hitDice(s, c);
      if (p) c.sheet.hitDiceUsed = Math.max(0, p.used - Math.max(1, Math.floor(p.total / 2)));
    }
    return { spent, waiting: [] };
  }
  const singers = rested.filter(b => !isOut(b) && hasFeature(b, 'song-of-rest'));
  const song = Math.max(0, ...singers.map(b => songDie(statsOf(b).level)));
  const waiting = rested.filter(c => playerSpends(s, c) && canSpend(s, c));
  for (const c of rested) {
    if (waiting.includes(c)) continue;
    const r = autoSpend(ctx, c, song);
    if (r) spent[name(c)] = r;
  }
  if (waiting.length) {
    s.rest = { kind: 'short', chars: waiting.map(c => c.id), done: [], song, sang: rested.filter(c => !waiting.includes(c) && spent[name(c)]).map(c => c.id), spent: {}, startedAt: Date.now() };
    ctx.log('sys', msg('log.hd.waiting', { names: waiting.map(name).join(', ') }));
  }
  return { spent, waiting: waiting.map(name) };
}

/** Marks a creature done; the last one closes the window. */
function finish(ctx: Ctx, id: Id) {
  const w = ctx.state.rest;
  if (!w) return;
  if (!w.done.includes(id)) w.done.push(id);
  if (w.chars.every(x => w.done.includes(x))) {
    delete ctx.state.rest;
    ctx.log('sys', msg('log.hd.over'));
  }
}

/** For the AI (look_at_table, rest): the open short rest, or ''. */
export function restLine(s: GameState): string {
  const w = s.rest;
  if (!w) return '';
  const nm = (id: Id) => s.characters[id]?.sheet.name || id;
  const spent = Object.entries(w.spent).map(([id, x]) => `${nm(id)} ${x.dice} (+${x.hp} HP)`);
  const wait = w.chars.filter(id => !w.done.includes(id)).map(nm);
  return `Short rest open: players spend hit dice on their card; waiting for ${wait.join(', ') || 'nobody'}${spent.length ? `; spent so far: ${spent.join(', ')}` : ''} (it closes when they press Done; rest kind=end closes it now)`;
}

const charOf = (ctx: Ctx, id?: Id) =>
  id ? ctx.state.characters[id] : ctx.actor.role === 'player' ? ctx.state.characters[ctx.state.players[ctx.actor.id]?.charId || ''] : undefined;

export const hitDiceHandlers: Record<string, Handler> = {
  /** Spend `n` hit dice (default 1) for a creature: a player for one they hold inside the short rest window,
   *  the DM side for anyone out of a fight. */
  spendHitDice(ctx, a: { char?: Id; n?: number }) {
    const s = ctx.state;
    const c = charOf(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (s.combat) return refuse('err.hd.fight');
    const inWindow = !!s.rest?.chars.includes(c.id) && !s.rest.done.includes(c.id);
    if (!isDmSide(ctx.actor) && !inWindow) return refuse('err.hd.noRest');
    const p = hitDice(s, c);
    if (!p) return refuse('err.hd.none', { name: name(c) });
    if (has(c, 'dead')) return refuse('err.hd.dead', { name: name(c) });
    if (!hurt(c)) return refuse('err.hd.full', { name: name(c) });
    const n = Math.floor(Number(a.n ?? 1));
    if (!(n >= 1)) return refuse('err.hd.count');
    if (!p.left) return refuse('err.hd.out', { name: name(c) });
    if (n > p.left) return refuse('err.hd.left', { name: name(c), n: p.left });
    const r = roll(ctx, c, n, songFor(s, c));
    logSpent(ctx, c, r);
    if (s.rest && inWindow) {
      const was = s.rest.spent[c.id] || { dice: 0, hp: 0 };
      s.rest.spent[c.id] = { dice: was.dice + r.dice, hp: was.hp + r.hp };
      if (!canSpend(s, c)) finish(ctx, c.id);
    }
    const left = hitDice(s, c)!;
    return { data: { char: name(c), dice: r.dice, hp: r.hp, song: r.song || undefined, cur: c.sheet.hp.cur, max: c.sheet.hp.max, left: left.left, total: left.total, die: left.die } };
  },

  /** A player (or the DM for them) is done spending in the short rest. */
  restDone(ctx, a: { char?: Id }) {
    const s = ctx.state;
    const c = charOf(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (!s.rest?.chars.includes(c.id)) return refuse('err.hd.noRest');
    finish(ctx, c.id);
  },

  /** DM side: close the short rest's hit dice moment now. */
  restEnd(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ends a rest';
    if (!ctx.state.rest) return refuse('err.hd.noRest');
    delete ctx.state.rest;
    ctx.log('sys', msg('log.hd.over'));
  },
};
