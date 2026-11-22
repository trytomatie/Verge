// The DM's screen ("GM screen", wireframe B): initiative and the needs-attention queue on the left,
// the map in the middle with the log, dice and narration under it, info cards on the right.
// Clicking anything (token, tracker row, log line, queue item, NPC) opens its card; cards can be pinned.
import { useEffect, useState } from 'react';
import type { GameState, Id, LogEntry, QueueItem } from '../../../shared/types.ts';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { charOfToken, CharCard, currentTokenId, Dice, HpBar, LogList, Portrait, Section, send, Toasts, tokensOf } from '../ui.tsx';
import { ConnectAi } from './ConnectAi.tsx';

export type CardRef = { kind: 'token' | 'char' | 'npc' | 'scene' | 'queue'; id: Id } | { kind: 'log'; n: number };
const keyOf = (c: CardRef) => `${c.kind}:${'id' in c ? c.id : c.n}`;

function usePins() {
  const [pins, setPins] = useState<CardRef[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('verge.pins') || '[]');
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('verge.pins', JSON.stringify(pins));
    } catch {}
  }, [pins]);
  return [pins, setPins] as const;
}

export function DmView({ state, me }: { state: GameState; me: Me }) {
  const [focus, setFocus] = useState<CardRef | null>(null);
  const [pins, setPins] = usePins();
  const [selected, setSelected] = useState<Id | null>(null);
  const open = (c: CardRef) => {
    setFocus(c);
    if (c.kind === 'token') setSelected(c.id);
  };
  const pinned = (c: CardRef) => pins.some(p => keyOf(p) === keyOf(c));
  const togglePin = (c: CardRef) => setPins(pinned(c) ? pins.filter(p => keyOf(p) !== keyOf(c)) : [...pins, c]);

  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateColumns: '290px minmax(0, 1fr) 360px', gap: 10, padding: 10 }}>
      <div className="col" style={{ gap: 10 }}>
        <Initiative state={state} open={open} />
        <Queue state={state} open={open} />
      </div>

      <div className="col" style={{ gap: 10 }}>
        <TopBar state={state} />
        <div className="win grow" style={{ padding: 0, overflow: 'hidden', position: 'relative' }}>
          <MapView state={state} me={me} send={send} selected={selected} onSelect={id => (setSelected(id), id && open({ kind: 'token', id }))} />
        </div>
        <div className="win row" style={{ height: 150, alignItems: 'stretch', gap: 12 }}>
          <div className="col grow">
            <span className="ttl">Log</span>
            <LogList entries={state.log.slice(-80)} onPick={e => open({ kind: 'log', n: e.n })} />
          </div>
          <div style={{ width: 2, background: 'var(--edge-in)' }} />
          <div className="col" style={{ width: 430, gap: 6 }}>
            <span className="ttl">Dice</span>
            <Dice />
            <Narrate state={state} selected={selected} />
          </div>
        </div>
      </div>

      <div className="col scroll" style={{ gap: 10 }}>
        {focus && !pinned(focus) && <CardWin state={state} card={focus} pinned={false} onPin={() => togglePin(focus)} onClose={() => setFocus(null)} open={open} />}
        {pins.map(p => <CardWin key={keyOf(p)} state={state} card={p} pinned onPin={() => togglePin(p)} onClose={() => togglePin(p)} open={open} />)}
        <Browse state={state} open={open} />
      </div>
      <Toasts />
    </div>
  );
}

/* ------------------------------------------------------------------- left rail */

function Initiative({ state, open }: { state: GameState; open: (c: CardRef) => void }) {
  const cur = currentTokenId(state);
  const curChar = charOfToken(state, cur);
  const rows = state.combat ? state.combat.order : [];
  return (
    <div className="win col" style={{ flex: '1 1 55%', minHeight: 0 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{state.combat ? `Initiative · Rd ${state.combat.round}` : 'Initiative'}</span>
        {state.combat
          ? <button className="chip" onClick={() => send({ type: 'endCombat' })}>End fight</button>
          : <button className="chip" onClick={() => send({ type: 'startCombat' })}>Start fight</button>}
      </div>
      <div className="col scroll grow" style={{ gap: 3 }}>
        {rows.map(r => {
          const c = charOfToken(state, r.tokenId);
          if (!c) return null;
          return (
            <button key={r.tokenId} className="row" onClick={() => open({ kind: 'token', id: r.tokenId })}
              style={{ background: r.tokenId === cur ? '#2a3aa8' : 'transparent', border: 0, borderRadius: 3, padding: 4, cursor: 'pointer', textAlign: 'left' }}>
              <span className="ttl" style={{ width: 22 }}>{r.init}</span>
              <Portrait c={c} size={30} />
              <div className="col grow" style={{ gap: 2 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className={r.tokenId === cur ? 'cursor' : ''}>{c.sheet.name}</span>
                  <span className="dim">{c.sheet.hp.cur}/{c.sheet.hp.max}</span>
                </div>
                <HpBar c={c} />
                {c.conditions.length > 0 && <span className="dim" style={{ fontSize: 11 }}>{c.conditions.join(', ')}</span>}
              </div>
            </button>
          );
        })}
        {!state.combat && <span className="dim">No fight. "Start fight" rolls initiative for everyone on the map.</span>}
      </div>
      {state.combat && (
        <div className="row">
          <button className="btn grow" onClick={() => send({ type: 'nextTurn' })}>Next turn ▸</button>
          {curChar?.kind === 'npc' && <button className="btn gold" onClick={() => send({ type: 'monsterTurn' })}>Engine plays</button>}
        </div>
      )}
    </div>
  );
}

function Queue({ state, open }: { state: GameState; open: (c: CardRef) => void }) {
  return (
    <div className="win col" style={{ flex: '1 1 45%', minHeight: 0 }}>
      <span className="ttl">Needs attention · {state.queue.length}</span>
      <div className="col scroll grow">
        {state.queue.map(q => <QueueCard key={q.id} state={state} q={q} onOpen={() => open({ kind: 'queue', id: q.id })} />)}
        {!state.queue.length && <span className="dim">Nothing waiting.</span>}
      </div>
    </div>
  );
}

function QueueCard({ state, q, onOpen }: { state: GameState; q: QueueItem; onOpen?: () => void }) {
  const [dc, setDc] = useState('12');
  const [skill, setSkill] = useState('');
  const players = Object.values(state.players);
  return (
    <div className="card">
      <span onClick={onOpen} style={{ cursor: onOpen ? 'pointer' : 'default' }}>
        {q.from && <b>{q.from}: </b>}{q.kind === 'creative' ? 'creative action' : q.kind}
      </span>
      <span className="dim">{q.text}</span>
      {q.kind === 'creative' || q.kind === 'ruling' ? (
        <div className="row wrap" style={{ gap: 4 }}>
          <input className="field" style={{ width: 96 }} placeholder="check: dex" value={skill} onChange={e => setSkill(e.target.value)} aria-label="Check (skill or ability)" />
          <input className="field" style={{ width: 44 }} value={dc} onChange={e => setDc(e.target.value)} aria-label="DC" />
          <button className="chip" onClick={() => send({ type: 'rule', queue: q.id, allow: true, check: skill ? { skill, dc: Number(dc) } : undefined })}>Allow</button>
          <button className="chip" onClick={() => send({ type: 'rule', queue: q.id, allow: false })}>No</button>
        </div>
      ) : q.kind === 'join' ? (
        <div className="row wrap" style={{ gap: 4 }}>
          {players.map(p => <span key={p.id} className="dim">{p.name}</span>)}
          <button className="chip" onClick={() => send({ type: 'queueDone', id: q.id })}>OK</button>
        </div>
      ) : (
        <button className="chip" onClick={() => send({ type: 'queueDone', id: q.id })}>Done</button>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------- centre */

function TopBar({ state }: { state: GameState }) {
  const scenes = Object.values(state.scenes);
  const online = Object.values(state.players).filter(p => p.online);
  return (
    <div className="win row" style={{ gap: 10 }}>
      <select className="field" value={state.activeScene} onChange={e => send({ type: 'scene', id: e.target.value })} aria-label="Scene">
        {scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <span className="dim">{online.length ? `Online: ${online.map(p => p.name).join(', ')}` : 'No players online'}</span>
      <span className="grow" />
      <span className="dim" style={{ color: state.settings.aiRole === 'off' ? undefined : '#9cf09c' }}>AI: {state.settings.aiRole}</span>
      <button className="chip" onClick={() => send({ type: 'undo' })} title="Undo the last change">Undo</button>
    </div>
  );
}

function Narrate({ state, selected }: { state: GameState; selected: Id | null }) {
  const [text, setText] = useState('');
  const speaker = charOfToken(state, selected);
  const go = (type: 'narrate' | 'say') => {
    if (!text.trim()) return;
    send(type === 'narrate' ? { type, text, banner: true } : { type, text, token: selected || undefined });
    setText('');
  };
  return (
    <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), go(speaker ? 'say' : 'narrate'))}>
      <input className="field grow" placeholder={speaker ? `${speaker.sheet.name} says…` : 'Narrate…'} value={text} onChange={e => setText(e.target.value)} aria-label="Narration or speech" />
      <button type="button" className="chip" onClick={() => go('narrate')}>Banner</button>
      <button type="button" className="chip" disabled={!speaker} onClick={() => go('say')}>Say</button>
    </form>
  );
}

/* ---------------------------------------------------------------- right rail */

function CardWin({ state, card, pinned, onPin, onClose, open }: { state: GameState; card: CardRef; pinned: boolean; onPin: () => void; onClose: () => void; open: (c: CardRef) => void }) {
  const [shut, setShut] = useState(false);
  let title = '';
  let body: React.ReactNode = null;
  if (card.kind === 'token' || card.kind === 'char') {
    const c = card.kind === 'token' ? charOfToken(state, card.id) : state.characters[card.id];
    const t = card.kind === 'token' ? state.scenes[state.activeScene]?.tokens[card.id] : undefined;
    title = c?.sheet.name || t?.name || 'Gone';
    body = c ? <CharCard state={state} c={c} dm secret /> : t ? <span className="dim">A marker.</span> : <span className="dim">Not on this map.</span>;
  } else if (card.kind === 'npc') {
    const n = state.library[card.id];
    title = n?.sheet.name || 'Gone';
    body = n && (
      <div className="col">
        <button className="btn gold" onClick={() => placeNear(state, card.id)}>Place on map</button>
        {n.description && <span className="dim" style={{ whiteSpace: 'pre-line' }}>{n.description}</span>}
        {n.secrets && <Section title="Secrets"><span className="dim">{n.secrets}</span></Section>}
        <CharCard state={state} c={{ id: n.id, kind: 'npc', side: n.side, sheet: n.sheet, conditions: [] }} dm />
      </div>
    );
  } else if (card.kind === 'queue') {
    const q = state.queue.find(x => x.id === card.id);
    title = 'Needs attention';
    body = q ? <QueueCard state={state} q={q} /> : <span className="dim">Handled.</span>;
  } else if (card.kind === 'log') {
    const e = state.log.find(x => x.n === card.n);
    title = 'Log';
    body = e ? <LogDetail state={state} e={e} open={open} /> : <span className="dim">Too old.</span>;
  } else if (card.kind === 'scene') {
    const s = state.scenes[card.id];
    title = s?.name || 'Gone';
    body = s && <SceneCard state={state} id={s.id} />;
  }
  return (
    <div className="win col" style={{ flex: 'none' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{title}</span>
        <span className="row" style={{ gap: 0 }}>
          <button className="icon-btn" onClick={() => setShut(!shut)} aria-label={shut ? 'Expand' : 'Collapse'}>{shut ? '▸' : '▾'}</button>
          <button className="icon-btn" onClick={onPin} aria-label={pinned ? 'Unpin' : 'Pin'}>{pinned ? 'Unpin' : 'Pin'}</button>
          {!pinned && <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>}
        </span>
      </div>
      {!shut && body}
    </div>
  );
}

function LogDetail({ state, e, open }: { state: GameState; e: LogEntry; open: (c: CardRef) => void }) {
  const c = e.who ? Object.values(state.characters).find(x => x.sheet.name === e.who) : undefined;
  const t = c && tokensOf(state).find(x => x.charId === c.id);
  return (
    <div className="col">
      <span className="dim">{new Date(e.t).toLocaleTimeString()} · {e.kind}{e.ai ? ' · by the AI' : ''}{e.secret ? ' · secret' : ''}</span>
      <span>{e.who && <b>{e.who}: </b>}{e.text}</span>
      {t && <button className="chip" onClick={() => open({ kind: 'token', id: t.id })}>Open {c!.sheet.name}</button>}
    </div>
  );
}

function SceneCard({ state, id }: { state: GameState; id: Id }) {
  const s = state.scenes[id];
  const [notes, setNotes] = useState(s.notes || '');
  return (
    <div className="col">
      <span className="dim">{s.grid.cols} x {s.grid.rows} squares · {Object.keys(s.tokens).length} tokens</span>
      {state.activeScene !== id && <button className="btn" onClick={() => send({ type: 'scene', id })}>Switch to this scene</button>}
      <textarea className="field" rows={4} value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => notes !== (s.notes || '') && send({ type: 'notes', scene: id, text: notes })} aria-label="Scene notes" />
    </div>
  );
}

/** Puts a library NPC on the first free square near the middle of the map; the DM drags it from there. */
function placeNear(state: GameState, libraryId: Id) {
  const sc = state.scenes[state.activeScene];
  const taken = new Set(Object.values(sc.tokens).map(t => `${t.x},${t.y}`));
  const cx = Math.floor(sc.grid.cols / 2), cy = Math.floor(sc.grid.rows / 2);
  for (let r = 0; r < Math.max(sc.grid.cols, sc.grid.rows); r++)
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows && !taken.has(`${x},${y}`)) return send({ type: 'placeToken', libraryId, x, y });
      }
}

function Browse({ state, open }: { state: GameState; open: (c: CardRef) => void }) {
  const [tab, setTab] = useState<'npcs' | 'scenes' | 'party' | 'notes' | 'ai' | 'settings'>('npcs');
  const [notes, setNotes] = useState(state.notes || '');
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  return (
    <div className="win col" style={{ flex: 'none' }}>
      <div className="row wrap" style={{ gap: 0 }}>
        {(['npcs', 'scenes', 'party', 'notes', 'ai', 'settings'] as const).map(t => <button key={t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {tab === 'npcs' && (
        <div className="col">
          {Object.values(state.library).map(n => (
            <button key={n.id} className="row chip" onClick={() => open({ kind: 'npc', id: n.id })} style={{ textAlign: 'left' }}>
              <span className="grow">{n.sheet.name}</span><span className="dim">{n.side}</span>
            </button>
          ))}
        </div>
      )}
      {tab === 'scenes' && (
        <div className="col">
          {Object.values(state.scenes).map(s => (
            <button key={s.id} className={`row chip ${s.id === state.activeScene ? 'on' : ''}`} onClick={() => open({ kind: 'scene', id: s.id })}>{s.name}</button>
          ))}
        </div>
      )}
      {tab === 'party' && (
        <div className="col">
          {pcs.map(c => {
            const t = tokensOf(state).find(x => x.charId === c.id);
            return (
              <div key={c.id} className="row">
                <Portrait c={c} size={30} onClick={() => open(t ? { kind: 'token', id: t.id } : { kind: 'char', id: c.id })} />
                <span className="grow">{c.sheet.name}</span>
                <select className="field" value={c.player || ''} aria-label={`Player of ${c.sheet.name}`} onChange={e => {
                  const pid = e.target.value;
                  if (pid) send({ type: 'assign', player: pid, char: c.id });
                  else if (c.player) send({ type: 'assign', player: c.player });
                }}>
                  <option value="">{c.ai ? 'AI' : 'unclaimed'}</option>
                  {Object.values(state.players).map(p => <option key={p.id} value={p.id}>{p.name}{p.online ? '' : ' (offline)'}</option>)}
                </select>
                {!t && <button className="chip" onClick={() => send({ type: 'placeToken', charId: c.id, x: 0, y: 0 })}>Place</button>}
              </div>
            );
          })}
        </div>
      )}
      {tab === 'notes' && (
        <textarea className="field" rows={12} value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => notes !== (state.notes || '') && send({ type: 'notes', text: notes })} aria-label="Campaign notes" />
      )}
      {tab === 'ai' && <ConnectAi state={state} />}
      {tab === 'settings' && <SettingsPanel state={state} />}
    </div>
  );
}

function SettingsPanel({ state }: { state: GameState }) {
  const st = state.settings;
  const set = (patch: Partial<GameState['settings']>) => send({ type: 'settings', patch });
  const [plain, setPlain] = useState(() => document.documentElement.classList.contains('plain-font'));
  return (
    <div className="col">
      <label className="row">Creative actions per fight <input className="field" type="number" min={0} max={9} style={{ width: 56 }} value={st.creativeCharges} onChange={e => set({ creativeCharges: Number(e.target.value) })} /></label>
      <label className="row"><input type="checkbox" checked={st.dmCalcs} onChange={e => set({ dmCalcs: e.target.checked })} /> DM rules on hits and saves (instead of the engine)</label>
      <label className="row">Walk animation per square (ms) <input className="field" type="number" min={0} max={300} step={10} style={{ width: 64 }} value={st.animMs} onChange={e => set({ animMs: Number(e.target.value) })} /></label>
      <label className="row"><input type="checkbox" checked={plain} onChange={e => (document.documentElement.classList.toggle('plain-font', e.target.checked), setPlain(e.target.checked))} /> Plain font (easier to read)</label>
    </div>
  );
}
