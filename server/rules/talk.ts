// Conversations (BG3-style): an NPC line with answer options; skill options roll against a DC that is
// locked when the line is sent. The AI/DM sends the next line after reading the result.
import type { Character, Id, Talk } from '../../shared/types.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { skillKey, skillLabel } from '../../shared/spells.ts';
import { actingChar } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import { controls, isDmSide, newId, refuse, sayEmote, sayMs, tokenOf, tokenOfChar, type Ctx, type Handler } from '../table.ts';
import { bodies, checkRoll, gap, isOut, name, skillMsg } from './core.ts';
import { metNpc } from '../journal.ts';

function say(ctx: Ctx, who: string, text: string, token?: Id) {
  const pl = ctx.actor.role === 'player' ? { pl: ctx.actor.id } : {}; // a player's answer: labelled as theirs for the AI (server/ailog.ts)
  ctx.emit({ type: 'say', token, who, text, ms: sayMs(text), ...pl });
  sayEmote(ctx, token, text);
  ctx.log('say', text, { who, ...pl });
  metNpc(ctx, token);
}

/** How long an ending line stays up to be read before the window closes by itself (ms). */
export const readMs = (line: string) => Math.max(4000, Math.min(15000, 2500 + line.length * 55));

/** Ends the conversation (no log line: a closing window is not news worth a DM run) and tells the AI why. */
function close(ctx: Ctx, why: Extract<GameEvent, { type: 'talkEnded' }>['why'], who?: string) {
  const t = ctx.state.talk;
  if (!t) return;
  ctx.state.talk = null;
  ctx.emit({ type: 'talkEnded', npc: t.npc, why, ...(who ? { who } : {}) });
}

/** After every action (server/table.ts): a conversation that can't go on closes by itself: a fight started,
 *  the scene changed, the NPC's token is gone, or the PC it talks to went down. */
export function talkAfter(ctx: Ctx, fightStarted: boolean) {
  const s = ctx.state, t = s.talk;
  if (!t) return;
  const pc = t.to ? s.characters[t.to] : undefined;
  if (fightStarted) close(ctx, 'fight');
  else if (t.scene && t.scene !== s.activeScene) close(ctx, 'scene');
  else if (t.tokenId && !tokenOf(s, t.tokenId)) close(ctx, 'gone');
  else if (pc && isOut(pc)) close(ctx, 'down');
}

export const talkHandlers: Record<string, Handler> = {
  talk(ctx, a: { npc: string; token?: Id; line: string; to?: Id; end?: boolean; options?: { text: string; skill?: string; dc?: number; end?: boolean }[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM speaks for NPCs';
    const s = ctx.state;
    const line = String(a.line || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!line) return 'Give the NPC\'s line';
    const tok = a.token ? tokenOf(s, a.token) : undefined;
    if (a.token && !tok) return 'No such token';
    const npc = String(a.npc || (tok?.charId && s.characters[tok.charId]?.sheet.name) || '').trim() || 'Someone';
    const options: Talk['options'] = [];
    for (const [i, o] of (a.end ? [] : a.options || []).slice(0, 6).entries()) { // a last line takes no answers
      const text = String(o?.text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      if (!text) return `Option ${i + 1} has no text`;
      const skill = o.skill ? skillKey(o.skill) : undefined;
      if (o.skill && !skill) return `Option ${i + 1}: unknown skill "${o.skill}"`;
      const dc = Math.round(Number(o.dc));
      options.push({ text, ...(skill ? { skill } : {}), ...(skill && dc > 0 ? { dc } : {}), ...(o.end ? { end: true } : {}) });
    }
    // who answers: the given PC, else the player-run PC nearest the speaker, else the nearest PC
    let to = a.to;
    if (to && !s.characters[to]) return 'No such character';
    if (!to) {
      const pcs = bodies(s).filter(b => b.c.kind === 'pc' && !b.c.conditions.includes('dead'));
      const d = (t: (typeof pcs)[number]['t']) => (tok ? gap(s, tok, t) : 0);
      to = pcs.sort((p, q) => Number(!!q.c.player) - Number(!!p.c.player) || d(p.t) - d(q.t))[0]?.c.id;
    }
    // conv: one id for the whole conversation (the next line of the same NPC, before it ends); id is per line
    const prev = s.talk, conv = prev && !prev.end && prev.npc.toLowerCase() === npc.toLowerCase() ? prev.conv || prev.id : undefined;
    const id = newId('k');
    s.talk = { id, conv: conv || id, npc, tokenId: tok?.id, line, to, options, scene: s.activeScene, ...(a.end ? { end: true, closeAt: Date.now() + readMs(line) } : {}) };
    say(ctx, npc, line, tok?.id);
    return { data: { id: s.talk.id, answers: to ? s.characters[to].sheet.name : null, options: options.length, ...(a.end ? { ended: true } : {}) } };
  },

  talkReply(ctx, a: { choice?: number; text?: string; char?: Id }) {
    const s = ctx.state, t = s.talk;
    if (!t || t.end) return refuse('err.nobodyTalking');
    const c: Character | undefined = a.char
      ? s.characters[a.char]
      : ctx.actor.role === 'player'
        ? actingChar(s, ctx.actor.id) // with battle extras: the one whose turn it is
        : t.to ? s.characters[t.to] : undefined;
    if (!c) return refuse('err.noCharacter');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const token = tokenOfChar(s, c.id)?.id;
    if (a.choice !== undefined && a.choice !== null) {
      if (t.to && t.to !== c.id) return refuse('err.notYourAnswer', { name: String(s.characters[t.to]?.sheet.name) });
      const o = t.options[Number(a.choice)];
      if (!o) return refuse('err.noAnswer');
      say(ctx, name(c), o.text, token);
      const result: Record<string, unknown> = { npc: t.npc, who: name(c), text: o.text, choice: Number(a.choice) };
      if (o.skill) {
        const total = checkRoll(ctx, c, o.skill, `${skillLabel(o.skill)}${o.dc ? ` (DC ${o.dc})` : ''}`).total;
        Object.assign(result, { skill: skillLabel(o.skill), total });
        if (o.dc) result.success = total >= o.dc;
        const p = { total, _skill: skillMsg(o.skill) };
        ctx.log('roll', o.dc ? msg('log.checkDc', { ...p, dc: o.dc, _res: result.success ? 'frag.success' : 'frag.failure' }) : msg('log.check', p), { who: name(c) });
      }
      t.options = []; // answered: the line stays up until the next one
      if (o.end) close(ctx, 'farewell', name(c)); // a farewell: the conversation is over
      return { data: o.end ? { ...result, ended: true } : result };
    }
    const text = String(a.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!text) return refuse('err.saySomething');
    say(ctx, name(c), text, token);
    // own words from the one asked close the options; anyone else just chimes in
    if (!t.to || t.to === c.id) t.options = [];
    return { data: { npc: t.npc, who: name(c), text, own: true } };
  },

  talkEnd(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ends a conversation';
    if (!ctx.state.talk) return 'Nobody is talking';
    ctx.state.talk = null;
  },

  /** server/app.ts: an ending line was up long enough to read. */
  talkExpire(ctx) {
    const t = ctx.state.talk;
    if (!isDmSide(ctx.actor) || !t?.end || (t.closeAt || 0) > Date.now() + 250) return 'Not yet';
    close(ctx, 'read');
  },
};
