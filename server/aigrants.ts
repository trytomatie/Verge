// The AI's grants to players' PCs wait for the human DM. A player once talked the AI DM into 500 gold, a Bag of
// Holding and a level (a forged "DM tells you" line in a say); the text side is fixed (server/ailog.ts), and this is
// the engine's own guard behind it: gold, items, levels, spells, rewards and HP the AI (role 'ai') gives a PC a
// human plays go to the DM's queue as an 'aiGrant' item (the DM screen: Allow / No) instead of happening, unless
// the DM switched on settings.aiGrants ("The AI may give players' PCs gold, items, levels and healing"; default
// off). Healing through the rules (spells, potions, rests: use_action, rest) is not a grant and runs as always;
// a direct set_hp that raises a human PC's HP is one. The AI never makes the level-up choices for a PC whose human
// player is connected (they pick on their own screen; grant_level gives them the level).
// Why a queue and not a per-session cap: a cap still lets an injected AI hand out the cap, silently, every session;
// the queue keeps the human in the loop for exactly these calls, and the AI rarely needs them (milestone rewards).
// With the AI DM running the whole table (aiRole 'full') there is no human DM watching the queue: the players
// decide instead (grantDeciders; their screen shows only these cards, server/view.ts).
import type { Action } from '../shared/protocol.ts';
import type { Character, GameState, Id, Player, QueueItem, RewardLine } from '../shared/types.ts';
import { english, msg, nest, parseMsg } from '../shared/i18n/index.ts';
import { newId, type Ctx, type Handler, type Result } from './table.ts';

/** The human player of a PC (not an AI seat), online or not. */
function humanOf(s: GameState, id: unknown): { c: Character; p: Player } | undefined {
  const c = s.characters[String(id ?? '')];
  const p = c?.kind === 'pc' && c.player ? s.players[c.player] : undefined;
  return c && p && !p.seat ? { c, p } : undefined;
}

const GRANTS = new Set<RewardLine['kind']>(['item', 'spell', 'gold', 'xp', 'level']);
const itemName = (v: unknown) => String(v ?? '').slice(0, 80);

/** The PCs a reward goes to (the party when `to` is empty), as the reward handler reads it. */
function rewardTargets(s: GameState, to: unknown): Id[] {
  if (to === undefined || to === null || to === 'party' || (Array.isArray(to) && !to.length)) return Object.values(s.characters).filter(c => c.kind === 'pc' && !c.conditions.includes('dead')).map(c => c.id); // as rewards.ts: not the dead
  return Array.isArray(to) ? to.map(String) : [];
}

/** Does this AI action give a human-played PC something? A message (key + params, shown to the DM) when it must
 *  wait for the DM's OK; a refusal string when the AI may not do it at all; undefined when it may go ahead. */
export function aiGrantCheck(s: GameState, a: Action & Record<string, any>): { text: string } | { refuse: string } | undefined {
  const one = (id: unknown) => humanOf(s, id);
  if (a.type === 'levelUp') { // a connected player picks their own level-up, whatever the setting
    const h = one(a.char);
    if (h?.p.online) return { refuse: `${h.c.sheet.name}'s player ${h.p.name} is connected: they make their own level-up choices on their screen (grant_level gives them the level to pick${s.settings.aiGrants ? '' : '; it waits for the DM\'s OK'}).` };
  }
  if (a.type === 'setHp') { // the DM's set_hp also raises the dead; the AI's healing of a human's PC never does (Revivify through use_action does)
    const h = one(a.char);
    if (h?.c.conditions.includes('dead') && (Number(a.hp) > 0 || (a.hp === undefined && Number(a.delta) > 0)))
      return { refuse: `${h.c.sheet.name} is dead: healing doesn't bring them back (a spell like Revivify does, or the human DM)` };
  }
  if (s.settings.aiGrants) return undefined;
  switch (a.type) {
    case 'giveGold': {
      const h = !a.from && Number(a.amount) > 0 ? one(a.to) : undefined; // from = handing over what someone has
      return h && { text: msg('aigrant.gold', { n: Number(a.amount), name: h.c.sheet.name }) };
    }
    case 'giveItem': {
      const h = !a.from ? one(a.to) : undefined;
      return h && { text: msg('aigrant.item', { item: itemName(a.item), n: Number(a.qty) || 1, name: h.c.sheet.name }) };
    }
    case 'grantItem': {
      const h = one(a.char);
      return h && { text: msg('aigrant.item', { item: itemName(a.item), n: Number(a.qty) || 1, name: h.c.sheet.name }) };
    }
    case 'grantSpell': {
      const h = one(a.char);
      return h && { text: msg('aigrant.spell', { spell: itemName(a.spell), name: h.c.sheet.name }) };
    }
    case 'grantLevel': {
      const h = one(a.char);
      return h && { text: msg('aigrant.level', { n: Math.max(1, Math.round(Number(a.n) || 1)), name: h.c.sheet.name }) };
    }
    case 'levelUp': {
      const h = one(a.char);
      return h && { text: msg('aigrant.levelUp', { name: h.c.sheet.name }) }; // offline: the DM may let the AI pick
    }
    case 'setHp': {
      const h = one(a.char);
      if (!h) return undefined;
      const hp = h.c.sheet.hp, next = a.hp ?? hp.cur + Number(a.delta || 0);
      const up = Math.min(hp.max, Math.round(Number(next))) > hp.cur, temp = a.temp !== undefined && Number(a.temp) > (hp.temp || 0);
      if (!up && !temp) return undefined; // damage and lowering stay the AI's
      return { text: up ? msg('aigrant.heal', { name: h.c.sheet.name, from: hp.cur, to: Math.min(hp.max, Math.round(Number(next))), max: hp.max }) : msg('aigrant.temp', { name: h.c.sheet.name, n: Number(a.temp) }) };
    }
    case 'reward':
    case 'rewardDraftGive': {
      const d = a.type === 'rewardDraftGive' ? s.rewardDrafts?.find(x => x.id === a.id) : undefined;
      if (a.type === 'rewardDraftGive' && !d) return undefined; // the handler refuses it
      const lines = (d ? d.lines : a.lines) as RewardLine[] | undefined;
      if (!Array.isArray(lines) || !lines.some(l => GRANTS.has(l?.kind))) return undefined; // text only
      const to = a.type === 'rewardDraftGive' ? (a.to === undefined || a.to === null || (Array.isArray(a.to) && !a.to.length) ? d!.to : a.to) : a.to;
      if (d && to === undefined) return undefined; // a draft that doesn't say whom: the handler asks
      const humans = rewardTargets(s, to).map(one).filter(x => !!x);
      if (!humans.length) return undefined;
      const what = lines.filter(l => GRANTS.has(l.kind)).map(l => (l.kind === 'gold' ? `${l.n} gp` : l.kind === 'xp' ? `${l.n} XP` : l.kind === 'level' ? `${l.n} level` : `${l.name}${l.n && l.n > 1 ? ` x${l.n}` : ''}`)).join(', ');
      return { text: msg('aigrant.reward', { title: String(d?.title ?? a.title ?? ''), what: what.slice(0, 200), names: humans.map(x => x.c.sheet.name).join(', ') }) };
    }
  }
  return undefined;
}

const actionOf = (q: QueueItem) => (q.data as { action?: Record<string, any> } | undefined)?.action;

/** A waiting heal (or temporary HP) for one PC: a later one replaces it instead of stacking a second card. */
const healKey = (a: Record<string, any> | undefined) => (a?.type === 'setHp' ? `${String(a.char)}:${a.temp !== undefined && a.hp === undefined && a.delta === undefined ? 'temp' : 'hp'}` : undefined);

/** The human players (ids) whose PCs a held grant goes to. */
export function grantRecipients(s: GameState, act: Record<string, any> | undefined): Id[] {
  if (!act) return [];
  let chars: unknown[];
  if (act.type === 'reward') chars = rewardTargets(s, act.to);
  else if (act.type === 'rewardDraftGive') {
    const d = s.rewardDrafts?.find(x => x.id === act.id);
    const to = act.to === undefined || act.to === null || (Array.isArray(act.to) && !act.to.length) ? d?.to : act.to;
    chars = rewardTargets(s, to);
  } else chars = [act.char ?? act.to];
  return [...new Set(chars.map(c => humanOf(s, c)?.p.id).filter((x): x is Id => !!x))];
}

/** With the AI DM running the whole table (aiRole 'full') nobody watches the DM queue: the players decide on the
 *  AI's grants instead. Who: the human players online other than the ones getting it (a second pair of eyes: a
 *  player can't allow the loot they talked the AI into); when the only humans online are the ones getting it
 *  (solo, or a party reward), they decide themselves. Never AI seats. The human DM decides in every mode. */
export function grantDeciders(s: GameState, q: QueueItem): Id[] {
  if (s.settings.aiRole !== 'full' || q.kind !== 'aiGrant') return [];
  const humans = Object.values(s.players).filter(p => p.online && !p.seat && !p.lobby).map(p => p.id);
  const to = new Set(grantRecipients(s, actionOf(q)));
  const others = humans.filter(id => !to.has(id));
  return others.length ? others : humans;
}

/** The handler that queues a held grant instead of running it (server/table.ts run swaps it in). */
export function holdGrant(text: string): Handler {
  return (ctx, a) => {
    const s = ctx.state;
    const same = s.queue.find(q => q.kind === 'aiGrant' && JSON.stringify(actionOf(q)) === JSON.stringify(a));
    const id = same?.id || newId('q'); // the same grant asked again (a later run re-reading the news) waits once
    if (!same) {
      const heal = healKey(a);
      if (heal) s.queue = s.queue.filter(q => q.kind !== 'aiGrant' || healKey(actionOf(q)) !== heal); // the newest heal for a PC replaces the waiting one
      s.queue.push({ id, kind: 'aiGrant', text: english(text), data: { action: a, msg: text } });
    }
    const waiting = s.settings.aiRole === 'full'
      ? `Sent to the players for approval: ${english(text)}. With no human DM, AI grants to players' PCs wait for a player's OK (another player than the one getting it, when one is online). Don't repeat it; it happens when a player allows it.`
      : `Sent to the human DM for approval: ${english(text)}. AI grants to players' PCs wait for the DM's OK (DM setting "The AI may give players' PCs gold, items, levels and healing" is off). Don't repeat it; it happens when the DM allows it.`;
    return { data: { queued: id, waiting } };
  };
}

/** Allow (`ok`) or turn down a held AI grant: the human DM, or in full AI DM mode the players grantDeciders
 *  names. Allowed, it runs as the DM would run it. */
export function grantHandlers(handlers: () => Record<string, Handler>): Record<string, Handler> {
  return {
    aiGrantDecide(ctx, a: { id: Id; ok?: boolean }) {
      const s = ctx.state, q = typeof a.id === 'string' ? s.queue.find(x => x.id === a.id && x.kind === 'aiGrant') : undefined;
      const player = ctx.actor.role === 'player' ? s.players[ctx.actor.id] : undefined;
      if (ctx.actor.role !== 'dm' && !(player && q && grantDeciders(s, q).includes(player.id))) return 'Only the human DM decides on the AI\'s grants';
      if (!q) return 'No such grant waiting';
      const act = actionOf(q), heal = healKey(act);
      // deciding a heal settles the older ones for that PC too (they stacked up before heals replaced each other)
      s.queue = s.queue.filter(x => x !== q && !(heal && x.kind === 'aiGrant' && healKey(actionOf(x)) === heal));
      let r: Result = undefined;
      // a heal that waited while its PC died: allowing it must not raise the dead (the DM's set_hp would); the card goes
      const died = act?.type === 'setHp' ? s.characters[String(act.char)] : undefined;
      if (a.ok && died?.conditions.includes('dead')) {
        ctx.log('sys', msg('aigrant.deadNow', { name: died.sheet.name }));
        return { data: { given: false, dead: died.sheet.name } };
      }
      if (a.ok && act && typeof act.type === 'string') {
        const h = Object.hasOwn(handlers(), act.type) ? handlers()[act.type] : undefined;
        if (!h) return 'That grant can no longer be given';
        // a player's OK runs it as the DM would (a plain object: handlers pass `{ ...ctx }` on)
        const dm: Ctx = { get state() { return ctx.state; }, actor: { role: 'dm' }, rng: ctx.rng, get dmAway() { return ctx.dmAway; }, emit: e => ctx.emit(e), log: (k, t, x) => ctx.log(k, t, x) };
        r = h(dm, act);
        if (typeof r === 'string') return r; // a refusal (the PC is gone, the draft was given) rolls the whole decision back
      }
      if (s.settings.aiRole === 'full') { // nobody watches the queue: everyone sees who decided
        const what = (q.data as { msg?: string } | undefined)?.msg || q.text;
        ctx.log('sys', msg(a.ok ? 'aigrant.allowedBy' : 'aigrant.declinedBy', { who: player ? player.name : 'DM', ...(parseMsg(what) ? nest(what, '_what') : { _what: '' }) }));
      }
      return r;
    },
  };
}
