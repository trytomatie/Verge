// What an AI player seat sees, in words (the seat's `look` tool, server/seat-mcp.ts). Built only from
// viewFor(state, player) — the same filtered state that player's browser gets — so hidden tokens, NPC stats,
// DM notes, areas, secret rolls and memories other than the PC's own never reach it. Distances, reach and cover
// come from the engine functions the rules use (server/rules/core.ts), run on that filtered state.
import type { Character, GameState, Id, LogEntry, Token } from '../shared/types.ts';
import type { HotbarEntry } from '../shared/rules-api.ts';
import { entrySpell, hotbarOf, turnInfo } from '../shared/hotbar.ts';
import { NOTE_ENTRIES, noteAsk } from '../shared/spells/notes.ts';
import { en } from '../shared/i18n/en.ts';
import { boxesSee } from '../shared/vision.ts';
import { cellFeet, isFine } from '../shared/grid.ts';
import { acOf, moveSpeed, statsOf } from '../shared/spells.ts';
import { memKey } from '../shared/memory.ts';
import { tagList } from './memory.ts';
import { hdText, hitDice } from '../shared/hitdice.ts';
import { adjFt, coverAc, gap } from './rules/core.ts';
import { reachOf } from './rules/opportunity.ts';
import { viewFor } from './view.ts';
import { aiName, flat, said } from '../shared/safetext.ts';
import { logText, sayLine } from './ailog.ts';

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);
const mod = (n: number) => { const m = Math.floor((n - 10) / 2); return m >= 0 ? `+${m}` : String(m); };
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** A log line as the player reads it (no AI or secret markers: players never get secret lines). Other players'
 *  text on one line, quoted and labelled (server/ailog.ts), so a human can't pass for the DM to an AI seat. */
export function logLine(e: LogEntry, s?: Pick<GameState, 'players'>): string {
  if (e.kind === 'say') return sayLine(s, e.who, e.text, e.pl);
  if (e.kind === 'narr') return `DM (narration): ${flat(e.text)}`;
  const who = e.who ? aiName(e.who, 80) : '', text = logText(e);
  if (e.kind === 'roll' && e.key && e.key !== 'log.roll') return `${who ? who + ': ' : ''}${text}`;
  if (e.kind === 'roll') return `${who} rolled ${text}`;
  return `${who ? who + ' ' : ''}${text}`;
}

/** The player's view, their PC and its token. */
export function seatView(s: GameState, pid: Id) {
  const v = viewFor(s, { role: 'player', id: pid });
  const charId = v.players[pid]?.charId;
  const me = charId ? v.characters[charId] : undefined;
  const sc = v.scenes[v.activeScene];
  const tok = me && sc ? Object.values(sc.tokens).find(t => t.charId === me.id) : undefined;
  return { v, me, sc, tok };
}

function entryText(e: HotbarEntry): string {
  const bits: string[] = [];
  if (e.hit !== undefined) bits.push(`+${e.hit} to hit`);
  if (e.save) bits.push(`${e.save.ability.toUpperCase()} save DC ${e.save.dc}`);
  if (e.damage) bits.push(e.damage);
  if (e.rangeFt) bits.push(`${e.rangeFt} ft`);
  if (e.area) bits.push(`${e.area.sizeFt} ft ${e.area.shape}, aim with at=[x,y]`);
  else if (e.target === 'token') bits.push(e.count && e.count > 1 ? `up to ${e.count} targets` : e.ally ? 'target an ally' : 'target a creature');
  if (e.slot) bits.push(`${ORD[e.slot] || e.slot + 'th'} level slot`);
  if (e.uses) bits.push(`${e.uses.left}/${e.uses.max} uses`);
  if (e.conc) bits.push('concentration');
  if (e.options?.length) bits.push(`item: ${e.options.map(o => o.name).join(' / ')}`);
  if (e.picks?.length) bits.push(`pick: ${e.picks.map(p => p.id).join(' / ')}`);
  const ask = e.kind === 'spell' ? noteAsk(entrySpell(e.id)) : NOTE_ENTRIES[e.id] ? noteAsk(NOTE_ENTRIES[e.id]) : undefined; // open-ended spells: say what it does (cast note=)
  if (ask) bits.push(`note: ${en[ask]}`);
  return `${e.name}${bits.length ? ` (${bits.join(', ')})` : ''}${e.disabled ? ` [not now: ${cut(e.disabled, 60)}]` : ''}`;
}

/** What a reaction offer is about, in one line. */
export function askLine(c: Character): string {
  const a = c.ask;
  if (!a) return '';
  const what = a.oa ? `an opportunity attack on ${a.byName}, who is leaving your reach` : a.counter ? `${a.spell || a.feature || 'a reaction'} against ${a.byName}'s spell` : `${a.spell || a.feature || 'a reaction'} against ${a.byName}${a.total !== undefined ? ` (attack roll ${a.total} vs your AC ${a.ac ?? acOf(c)})` : ''}${a.hit ? ` (${a.hit.damage} damage coming)` : ''}`;
  return `Reaction offered: ${what}. Answer with react use=true or use=false.`;
}

/** Lines about the creatures this player sees, nearest first. */
function creatureLines(v: GameState, me: Character, tok: Token): string[] {
  const sc = v.scenes[v.activeScene];
  const near = adjFt(v), reach = Math.max(near, reachOf(me));
  const out: string[] = [];
  const others = Object.values(sc.tokens).filter(t => t.id !== tok.id && t.charId && v.characters[t.charId]).map(t => ({ t, c: v.characters[t.charId!], d: gap(v, tok, t) })).sort((a, b) => a.d - b.d);
  for (const { t, c, d } of others) {
    const pc = c.kind === 'pc';
    const side = pc ? 'ally PC' : c.side === 'party' ? 'ally' : c.side === 'enemy' ? 'enemy' : 'neutral';
    const holder = pc && c.player ? v.players[c.player] : undefined;
    const hp = pc || (v.settings.enemyHp === 'full' && c.sheet.hp.max) ? `HP ${c.sheet.hp.cur}/${c.sheet.hp.max}` : c.sheet.hp.max ? `HP ${c.sheet.hp.cur}%` : '';
    const bits = [`${c.sheet.name} (${side}${holder ? `, played by ${holder.name}` : ''})`, `at (${t.x},${t.y})`, `${d} ft away`];
    if (d <= near) bits.push('next to you');
    else if (d <= reach) bits.push('in your reach');
    if (hp) bits.push(hp);
    if (c.conditions.length) bits.push(`[${c.conditions.filter(x => !x.startsWith('mark:')).join(', ')}]`);
    if (!boxesSee(sc, tok, t)) bits.push('no line of sight');
    else {
      const cover = coverAc(v, me, tok, c, t);
      if (cover) bits.push(cover >= 5 ? 'three-quarters cover from you' : 'half cover from you');
    }
    out.push('- ' + bits.join(', '));
  }
  return out;
}

/** The seat's `look`: who you are, your bar, what you see, the fight, talk, a reaction offer, the log. */
export function seatLook(s: GameState, pid: Id, label: string): string {
  const { v, me, sc, tok } = seatView(s, pid);
  if (!me) return 'You have no character at the table right now (the DM may have given your PC to someone else).';
  const L: string[] = [];
  const st = statsOf(me);
  const cls = me.sheet.cls || (me.sheet.classId ? `${me.sheet.classId} ${me.sheet.level}` : `level ${me.sheet.level}`);
  L.push(`You are ${me.sheet.name}${me.sheet.race ? `, ${me.sheet.race}` : ''} ${cls}, played by ${label}.${me.sheet.role ? ` ${cut(me.sheet.role, 240)}` : ''}`);
  // the sheet's notes: personality, backstory, how they play (the player's own sheet text, so nothing secret)
  if (me.sheet.notes?.trim()) L.push(`Who you are (your sheet's notes): ${cut(me.sheet.notes.trim().replace(/\s*\n\s*/g, ' '), 900)}`);
  const hp = me.sheet.hp;
  const conds = me.conditions.filter(x => !x.startsWith('mark:'));
  const pool = hitDice(s, me);
  L.push(`HP ${hp.cur}/${hp.max}${hp.temp ? ` +${hp.temp} temp` : ''}${pool ? ` (hit dice ${hdText(pool)}, spent by the engine on a short rest)` : ''}, AC ${acOf(me)}, speed ${me.sheet.speed} ft${conds.length ? `, conditions: ${conds.join(', ')}` : ''}${me.conditions.includes('down') ? ` | DOWN: death saves ${me.deathSaves?.ok || 0} ok / ${me.deathSaves?.fail || 0} failed (death_save on your turn)` : ''}`);
  const ab = me.sheet.abilities;
  L.push(`${(['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).map(k => `${k.toUpperCase()} ${ab[k]} (${mod(ab[k])})`).join(', ')} | proficiency +${st.prof}`);
  const hb = hotbarOf(v, me.id);
  if (hb.slots.length) L.push(`Spell slots: ${hb.slots.map(x => `${ORD[x.level]} ${x.left}/${x.max}`).join(', ')}`);
  const groups: [HotbarEntry['cost'], string][] = [['action', 'Actions'], ['bonus', 'Bonus actions'], ['reaction', 'Reactions'], ['free', 'Free']];
  for (const [cost, title] of groups) {
    const list = hb.entries.filter(e => e.cost === cost);
    if (list.length) L.push(`${title}: ${list.map(entryText).join('; ')}`);
  }
  const inv = me.sheet.inventory;
  if (inv.length || me.sheet.gold) L.push(`Carrying: ${cut(inv.join(', '), 300) || 'nothing'}${me.sheet.gold ? `; ${me.sheet.gold} gp` : ''}`);
  const ask = askLine(me);
  if (ask) L.push(ask);

  if (s.settings.prep || !sc) L.push('The DM is setting up the next scene: nothing to see yet.');
  else {
    const fine = isFine(sc.grid);
    L.push(`Scene: ${sc.name}, ${sc.grid.cols}x${sc.grid.rows} ${fine ? 'cells of 1 ft (a medium creature covers 5x5 cells)' : `squares of ${sc.grid.feet || 5} ft`}; x goes right, y goes down.${sc.light && sc.light !== 'bright' ? ` Light: ${sc.light}.` : ''}`);
    if (tok) {
      L.push(`You stand at (${tok.x},${tok.y}).`);
      const seen = creatureLines(v, me, tok);
      L.push(seen.length ? 'You see:' : 'You see no one else.', ...seen);
      const doors = (sc.doors || []).map(d => ({ d, ft: Math.min(...d.cells.map(k => { const [x, y] = k.split(',').map(Number); return cellFeet(x - tok.x, y - tok.y, sc.grid.feet || 5); })) })).sort((a, b) => a.ft - b.ft).slice(0, 3);
      if (doors.length) L.push(`Doors: ${doors.map(({ d, ft }) => `${d.cells[0]} ${d.open ? 'open' : d.locked ? 'locked' : 'closed'}, ${ft} ft away`).join('; ')}`);
    } else L.push('Your character is not on the map.');
  }

  const cb = v.combat;
  if (cb) {
    const turnId = cb.order[cb.turn]?.tokenId;
    const nm = (tid: Id) => { const t = sc?.tokens[tid]; return (t?.charId && v.characters[t.charId]?.sheet.name) || t?.name || '?'; };
    L.push(`FIGHT, round ${cb.round}. Order: ${cb.order.map(o => `${nm(o.tokenId)} ${o.init}`).join(', ')}.`);
    const mine = turnInfo(s).charId === me.id;
    const eco = cb.economy[me.id];
    if (mine && eco) {
      const speed = moveSpeed(me); // as core move counts it
      L.push(`It is YOUR turn: action ${eco.action ? 'ready' : 'used'}${eco.attacks ? ` (${eco.attacks} more attack${eco.attacks > 1 ? 's' : ''})` : ''}, bonus action ${eco.bonus ? 'ready' : 'used'}, ${Math.max(0, Math.floor(speed - eco.moved))} of ${speed} ft movement left, ${eco.creative} gambits left. End it with end_turn.`);
    } else L.push(`Now: ${turnId ? nm(turnId) : 'someone you cannot see'}'s turn. Not yours: wait.`);
  }
  if (v.talk) {
    const tk = v.talk;
    const forMe = tk.to === me.id && tk.options.length;
    L.push(`Conversation: ${aiName(tk.npc)} says ${said(tk.line, 400)}${tk.to && tk.to !== me.id ? ` (to ${v.characters[tk.to]?.sheet.name || 'someone else'})` : ''}`);
    if (forMe) L.push('Your answers (choose option=N, or say your own words with choose text=...):', ...tk.options.map((o, i) => `  ${i + 1}. "${o.text}"${o.skill ? ` (${o.skill}${o.dc ? ` DC ${o.dc}` : ''} check)` : ''}`));
  }
  if (v.narration?.text) L.push(`Last narration: ${cut(v.narration.text, 400)}`);
  const m = s.memory?.[memKey(me)]; // the PC's own memory only (others' stay DM-only)
  if (m && (m.facts.length || m.summary)) {
    L.push(`Your notes (remember adds one; recall shows all):${m.summary ? ` ${cut(m.summary, 200)}` : ''}`);
    // the newest pinned ones first (promises, debts: kept for good), then the newest others, 6 in all; more pins:
    // their tags, to read with recall tag=
    const all = m.facts.filter(f => f.pin), pins = all.slice(-3), rest = m.facts.filter(f => !f.pin).slice(-Math.max(0, 6 - pins.length));
    for (const f of pins) L.push(`  * ${said(f.text, 160)}`);
    for (const f of rest) L.push(`  - ${said(f.text, 160)}`);
    if (all.length > pins.length) L.push(`  (${all.length} pinned notes; by tag: ${tagList(all)}; recall tag=<tag> reads them)`);
  }
  const recent = v.log.slice(cb ? -15 : -10);
  if (recent.length) L.push('Recent:', ...recent.map(e => '  ' + cut(logLine(e, v), 300)));
  return L.join('\n');
}
