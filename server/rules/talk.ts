// Conversations (BG3-style): an NPC line with answer options; skill options roll against a DC that is
// locked when the line is sent. The AI/DM sends the next line after reading the result.
import type { Character, Id, Talk } from '../../shared/types.ts';
import { skillKey, skillLabel } from '../../shared/spells.ts';
import { actingChar } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import { controls, isDmSide, newId, refuse, sayEmote, sayMs, tokenOf, tokenOfChar, type Ctx, type Handler } from '../table.ts';
import { bodies, checkRoll, gap, name, skillMsg } from './core.ts';
import { metNpc } from '../journal.ts';

function say(ctx: Ctx, who: string, text: string, token?: Id) {
  ctx.emit({ type: 'say', token, who, text, ms: sayMs(text) });
  sayEmote(ctx, token, text);
  ctx.log('say', text, { who });
  metNpc(ctx, token);
}

export const talkHandlers: Record<string, Handler> = {
  talk(ctx, a: { npc: string; token?: Id; line: string; to?: Id; options?: { text: string; skill?: string; dc?: number }[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM speaks for NPCs';
    const s = ctx.state;
    const line = String(a.line || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!line) return 'Give the NPC\'s line';
    const tok = a.token ? tokenOf(s, a.token) : undefined;
    if (a.token && !tok) return 'No such token';
    const npc = String(a.npc || (tok?.charId && s.characters[tok.charId]?.sheet.name) || '').trim() || 'Someone';
    const options: Talk['options'] = [];
    for (const [i, o] of (a.options || []).slice(0, 6).entries()) {
      const text = String(o?.text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      if (!text) return `Option ${i + 1} has no text`;
      const skill = o.skill ? skillKey(o.skill) : undefined;
      if (o.skill && !skill) return `Option ${i + 1}: unknown skill "${o.skill}"`;
      const dc = Math.round(Number(o.dc));
      options.push({ text, ...(skill ? { skill } : {}), ...(skill && dc > 0 ? { dc } : {}) });
    }
    // who answers: the given PC, else the player-run PC nearest the speaker, else the nearest PC
    let to = a.to;
    if (to && !s.characters[to]) return 'No such character';
    if (!to) {
      const pcs = bodies(s).filter(b => b.c.kind === 'pc' && !b.c.conditions.includes('dead'));
      const d = (t: (typeof pcs)[number]['t']) => (tok ? gap(s, tok, t) : 0);
      to = pcs.sort((p, q) => Number(!!q.c.player) - Number(!!p.c.player) || d(p.t) - d(q.t))[0]?.c.id;
    }
    s.talk = { id: newId('k'), npc, tokenId: tok?.id, line, to, options };
    say(ctx, npc, line, tok?.id);
    return { data: { id: s.talk.id, answers: to ? s.characters[to].sheet.name : null, options: options.length } };
  },

  talkReply(ctx, a: { choice?: number; text?: string; char?: Id }) {
    const s = ctx.state, t = s.talk;
    if (!t) return refuse('err.nobodyTalking');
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
      return { data: result };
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
};
