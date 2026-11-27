// Reward popups: the DM (or the AI) shows PCs what they got ("You found: Flame Tongue", "Quest complete: 50 gp
// and the Elder's Amulet"). The rewards are granted through the existing actions (giveItem, giveGold,
// grantSpell, grantLevel) when the popup is shown; with `choose` each PC picks n of the lines and gets them
// on rewardTake. Each PC in `to` gets every line (one shared item: send it to the PC who takes it).
// The DM can prepare rewards as drafts (`rewardDrafts`, DM-only) and give them later (rewardDraftGive).
// Refusals people see are keyed; DM-only ones stay English (see HANDOFF, Languages).
import { msg } from '../shared/i18n/index.ts';
import { levelForXp } from '../shared/create.ts';
import { SPELLS, spellKey, title } from '../shared/spells.ts';
import { holderOf } from '../shared/hotbar.ts';
import type { GameState, Id, Reward, RewardDraft, RewardLine } from '../shared/types.ts';
import type { Who } from './auth.ts';
import { createHandlers } from './rules/create.ts';
import { shopHandlers } from './shop.ts';
import { controls, isDmSide, newId, refuse, type Ctx, type Handler } from './table.ts';

const KEEP = 50; // older rewards drop off
const MAX_LINES = 12;
const MAX_DRAFTS = 100;
const KINDS = new Set<RewardLine['kind']>(['item', 'spell', 'gold', 'xp', 'level', 'text']);

/** The lines cleaned: known kinds, names trimmed, counts clamped; a string names the first bad one.
 *  `draft`: no lines yet is fine (a prepared reward still being filled). */
function cleanLines(list: unknown, draft = false): RewardLine[] | string {
  if (draft && (list === undefined || list === null)) return [];
  if (!Array.isArray(list) || (!list.length && !draft)) return 'A reward needs at least one line';
  if (list.length > MAX_LINES) return `At most ${MAX_LINES} reward lines`;
  const out: RewardLine[] = [];
  for (const raw of list as Partial<RewardLine>[]) {
    const kind = raw?.kind;
    if (!kind || !KINDS.has(kind)) return `Unknown reward kind: ${String(kind)}`;
    const name = String(raw.name ?? '').trim().slice(0, 120);
    const n = Number(raw.n ?? 1);
    if (kind === 'item' || kind === 'text' || kind === 'spell') {
      if (!name) return `A ${kind} line needs a name`;
      if (kind === 'spell' && !SPELLS[spellKey(name)]) return `No such spell: ${name}`;
      if (kind === 'item' && !(Number.isInteger(n) && n >= 1 && n <= 999)) return `Bad count for ${name}`;
      if (kind === 'spell') {
        const sp: RewardLine = { kind, name: title(spellKey(name)) };
        if (raw.per !== undefined && raw.per !== null) {
          if (!(Number.isInteger(raw.per) && raw.per >= 0 && raw.per <= 9)) return `Bad uses per rest for ${name}`;
          sp.per = raw.per;
        }
        out.push(sp);
      } else out.push(kind === 'item' ? { kind, name, n } : { kind, name });
    } else {
      const max = kind === 'level' ? 19 : 1e6;
      if (!(n > 0 && n <= max)) return `Bad amount for ${kind}`;
      out.push({ kind, n: kind === 'gold' ? Math.round(n * 100) / 100 : Math.round(n) });
    }
  }
  return out;
}

/** Grants one line to a PC through the existing actions, with the DM's authority (the DM made the reward, a
 *  player only takes a pick of it); a string refuses (the whole action rolls back). */
function grant(playerCtx: Ctx, char: Id, l: RewardLine): string | undefined {
  const ctx: Ctx = { ...playerCtx, actor: { role: 'dm' } };
  const c = ctx.state.characters[char];
  let r: ReturnType<Handler> = undefined;
  if (l.kind === 'item') r = shopHandlers.giveItem(ctx, { to: char, item: l.name, qty: l.n });
  else if (l.kind === 'gold') r = shopHandlers.giveGold(ctx, { to: char, amount: l.n });
  else if (l.kind === 'level') r = c.sheet.classId ? createHandlers.grantLevel(ctx, { char, n: l.n }) : undefined; // classless sheets: shown only
  else if (l.kind === 'spell') r = createHandlers.grantSpell(ctx, { char, spell: l.name!, per: l.per });
  else if (l.kind === 'xp') {
    // the PC's XP total (Sheet.xp); crossing a PHB threshold grants the level (the player takes it on the level-up screen).
    // A table that levels by milestone keeps working: only an XP level above the PC's level (and granted ones) grants.
    const before = c.sheet.xp || 0;
    c.sheet.xp = before + l.n!;
    ctx.log('act', msg('log.rewardXp', { name: c.sheet.name, n: l.n!, total: c.sheet.xp }));
    const has = c.sheet.level + (c.levelUps || 0);
    const up = Math.min(levelForXp(c.sheet.xp) - Math.max(levelForXp(before), has), 20 - has);
    if (up > 0 && c.sheet.classId) r = createHandlers.grantLevel(ctx, { char, n: up });
  }
  return typeof r === 'string' ? r : undefined;
}

export const rewardHandlers: Record<string, Handler> = {
  /** A reward popup: {title, text?, lines, to?: PC ids (unset = the party), choose?}. Without choose every
   *  line is granted to every PC in `to` at once. */
  reward(ctx, a: { title?: string; text?: string; lines?: unknown; to?: unknown; choose?: number }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM gives rewards';
    const s = ctx.state;
    const lines = cleanLines(a.lines);
    if (typeof lines === 'string') return lines;
    const party = a.to === undefined || a.to === null || (Array.isArray(a.to) && !a.to.length);
    const to = party ? Object.values(s.characters).filter(c => c.kind === 'pc' && !c.conditions.includes('dead')).map(c => c.id) /* the dead get no share */ : Array.isArray(a.to) ? [...new Set(a.to.map(String))] : null;
    if (!to) return 'to is a list of PC ids';
    const bad = to.find(id => s.characters[id]?.kind !== 'pc');
    if (bad !== undefined) return `No such PC: ${bad}`;
    if (!to.length) return 'There are no PCs to reward';
    let choose: number | undefined;
    if (a.choose !== undefined && a.choose !== null) {
      choose = Math.round(Number(a.choose));
      const pickable = lines.filter(l => l.kind !== 'text').length;
      if (!(choose >= 1 && choose < pickable)) return `choose picks fewer than the ${pickable} pickable lines (items, spells, gold, xp, levels)`;
    }
    const rw: Reward = { id: newId('rw'), title: String(a.title || '').trim().slice(0, 80) || 'Reward', lines, to, t: Date.now() };
    const text = String(a.text ?? '').trim().slice(0, 1000);
    if (text) rw.text = text;
    if (party) rw.party = true;
    if (choose) rw.choose = choose;
    const names = to.map(id => s.characters[id].sheet.name).join(', ');
    ctx.log('act', msg(choose ? 'log.rewardChoose' : 'log.reward', { names, title: rw.title, n: choose || 0 }));
    if (!choose) for (const id of to) for (const l of lines) {
      const r = grant(ctx, id, l);
      if (r) return r;
    }
    (s.rewards ??= []).push(rw);
    if (s.rewards.length > KEEP) s.rewards.splice(0, s.rewards.length - KEEP);
    return { data: { id: rw.id } };
  },

  /** A PC takes its pick of a choice reward: {id, char, picks: line indexes}. Its player, or the DM/AI. */
  rewardTake(ctx, a: { id: Id; char: Id; picks?: unknown }) {
    const s = ctx.state, rw = s.rewards?.find(x => x.id === a.id);
    if (!rw || !rw.choose) return refuse('err.rw.none');
    const c = s.characters[a.char];
    if (!c || !rw.to.includes(c.id)) return refuse('err.rw.notYours');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (rw.taken?.[c.id]) return refuse('err.rw.taken');
    const picks = Array.isArray(a.picks) ? [...new Set(a.picks.map(Number))] : [];
    if (picks.length !== rw.choose || picks.some(i => !rw.lines[i] || rw.lines[i].kind === 'text')) return refuse('err.rw.pick', { n: rw.choose });
    (rw.taken ??= {})[c.id] = picks;
    ctx.log('act', msg('log.rewardTake', { name: c.sheet.name, title: rw.title }));
    for (const i of picks) {
      const r = grant(ctx, c.id, rw.lines[i]);
      if (r) return r;
    }
  },

  rewardRemove(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes rewards';
    const s = ctx.state;
    if (!s.rewards?.some(x => x.id === a.id)) return 'No such reward';
    s.rewards = s.rewards.filter(x => x.id !== a.id);
  },

  /** Prepares a reward without giving it (DM-only, players never see drafts): {id? (edits that draft), title,
   *  text?, lines (may be empty for now), to?: 'party' | PC ids (unset = asked when giving), choose?}. */
  rewardDraft(ctx, a: { id?: Id; title?: string; text?: string; lines?: unknown; to?: unknown; choose?: number }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM prepares rewards';
    const s = ctx.state, list = (s.rewardDrafts ??= []);
    const at = a.id ? list.findIndex(x => x.id === a.id) : -1;
    if (a.id && at < 0) return 'No such draft';
    if (!a.id && list.length >= MAX_DRAFTS) return `At most ${MAX_DRAFTS} prepared rewards`;
    const lines = cleanLines(a.lines, true);
    if (typeof lines === 'string') return lines;
    let to: RewardDraft['to'];
    if (a.to === 'party') to = 'party';
    else if (Array.isArray(a.to) && a.to.length) {
      to = [...new Set(a.to.map(String))];
      const bad = to.find(id => s.characters[id]?.kind !== 'pc');
      if (bad !== undefined) return `No such PC: ${bad}`;
    } else if (a.to !== undefined && a.to !== null && !Array.isArray(a.to)) return 'to is "party" or a list of PC ids';
    const d: RewardDraft = { id: a.id || newId('rd'), title: String(a.title || '').trim().slice(0, 80) || 'Reward', lines };
    const text = String(a.text ?? '').trim().slice(0, 1000);
    if (text) d.text = text;
    if (to) d.to = to;
    if (a.choose !== undefined && a.choose !== null && Number(a.choose)) {
      const choose = Math.round(Number(a.choose)), pickable = lines.filter(l => l.kind !== 'text').length;
      if (!(choose >= 1) || (pickable && choose >= pickable)) return `choose picks fewer than the ${pickable} pickable lines (items, spells, gold, xp, levels)`;
      d.choose = choose;
    }
    if (at >= 0) list[at] = d;
    else list.push(d);
    return { data: { id: d.id } };
  },

  rewardDraftRemove(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes rewards';
    const s = ctx.state;
    if (!s.rewardDrafts?.some(x => x.id === a.id)) return 'No such draft';
    s.rewardDrafts = s.rewardDrafts.filter(x => x.id !== a.id);
  },

  /** Gives a prepared reward through `reward` and drops the draft: {id, to?: 'party' | PC ids} (needed when the
   *  draft leaves it open, else it overrides the draft's). */
  rewardDraftGive(ctx, a: { id: Id; to?: unknown }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM gives rewards';
    const s = ctx.state, d = s.rewardDrafts?.find(x => x.id === a.id);
    if (!d) return 'No such draft';
    const to = a.to === undefined || a.to === null || (Array.isArray(a.to) && !a.to.length) ? d.to : a.to;
    if (to === undefined) return 'Say who the reward is for: the party or PC ids';
    const r = rewardHandlers.reward(ctx, { title: d.title, text: d.text, lines: d.lines, to: to === 'party' ? undefined : to, choose: d.choose });
    if (typeof r === 'string') return r;
    s.rewardDrafts = s.rewardDrafts!.filter(x => x.id !== d.id);
    return r;
  },
};

/** The rewards a player may see: made for the party or for a PC they play; other PCs' names and picks left out. */
export function playerRewards(s: GameState, who: Who): Reward[] | undefined {
  if (!s.rewards || who.role !== 'player') return undefined;
  const mine = (id: Id) => holderOf(s, s.characters[id]) === who.id; // the PCs they play now (battle extras too, like controls())
  return s.rewards
    .filter(r => r.party || r.to.some(mine))
    .map(r => {
      const to = r.to.filter(mine);
      const taken = r.taken && Object.fromEntries(Object.entries(r.taken).filter(([id]) => mine(id)));
      return { ...r, to, taken };
    });
}
