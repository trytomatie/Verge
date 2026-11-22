// The player's screen: the map fills the screen; on top the turn order and under it the status bar
// (name, HP, conditions); at the bottom a small icon grid (3 rows) with tooltips; the log is a tab on the
// right that opens on hover; the sheet is a slide-in drawer (C).
import { useEffect, useMemo, useState } from 'react';
import { hotbarOf } from '../../../shared/hotbar.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import type { Aim, AimResult } from '../map/api.ts';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { iconFor } from '../icons.ts';
import { charOfToken, CharCard, currentTokenId, HpBar, LogList, Portrait, send, Toasts, tokenOfChar, TurnStrip } from '../ui.tsx';

export function PlayerView({ state, me }: { state: GameState; me: Me }) {
  const mine = Object.values(state.characters).find(c => c.kind === 'pc' && c.player === me.id);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<Id | null>(null);
  const [aim, setAim] = useState<(Aim & { entry: HotbarEntry }) | null>(null);
  const myToken = mine && tokenOfChar(state, mine.id);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'c' || e.key === 'C') setSheetOpen(o => !o);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  if (!mine) return <Claim state={state} />;

  const startAim = (e: HotbarEntry) => {
    if (!myToken) return;
    if (e.target === 'token') setAim({ kind: 'token', from: myToken.id, count: e.count || 1, rangeFt: e.rangeFt, label: e.name, entry: e });
    else if (e.target === 'area' && e.area) setAim({ kind: 'area', from: myToken.id, shape: e.area.shape, sizeFt: e.area.sizeFt, rangeFt: e.rangeFt || 0, label: e.name, entry: e });
    else send({ type: 'use', char: mine.id, action: e.id });
  };
  const onAim = (r: AimResult) => {
    const e = aim?.entry;
    setAim(null);
    if (r && e) send({ type: 'use', char: mine.id, action: e.id, ...r });
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <MapView state={state} me={me} myToken={myToken?.id} send={send} selected={selected} onSelect={setSelected}
        aim={aim} onAim={onAim} hint={aim ? id => hitHint(state, aim.entry, id) : undefined} />

      <div className="col" style={{ position: 'absolute', left: '50%', top: 8, transform: 'translateX(-50%)', alignItems: 'center', gap: 6 }}>
        <div className="win" style={{ padding: '5px 10px' }}><TurnStrip state={state} size={34} onPick={setSelected} /></div>
        <StatusBar state={state} c={charOfToken(state, currentTokenId(state)) || mine} onClick={() => setSheetOpen(o => !o)} />
      </div>

      {sheetOpen && (
        <div className="win col scroll" style={{ position: 'absolute', left: 8, top: 8, bottom: 150, width: 'min(340px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">Character</span><span className="row" style={{ gap: 0 }}><button className="icon-btn" onClick={() => send({ type: 'release' })}>Switch character</button><button className="icon-btn" onClick={() => setSheetOpen(false)}>Close (C)</button></span></div>
          <CharCard state={state} c={mine} />
        </div>
      )}
      {selected && selected !== myToken?.id && charOfToken(state, selected) && (
        <div className="win col" style={{ position: 'absolute', right: 8, top: 8, width: 260, zIndex: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">Look</span><button className="icon-btn" onClick={() => setSelected(null)}>✕</button></div>
          <CharCard state={state} c={charOfToken(state, selected)!} readOnly />
        </div>
      )}

      {state.talk && <TalkPanel state={state} mine={mine} />}
      <ActionBar state={state} mine={mine} aim={aim?.entry.id} onPick={startAim} onCancel={() => setAim(null)} onSheet={() => setSheetOpen(o => !o)} />

      <div className="logtab">
        <span className="win ttl logtab-handle">Log</span>
        <div className="win col logtab-panel">
          <LogList entries={state.log.slice(-60)} />
          <SayBox />
        </div>
      </div>
      <Toasts />
    </div>
  );
}

function hitHint(state: GameState, e: HotbarEntry, tokenId: Id) {
  const c = charOfToken(state, tokenId);
  if (!c) return undefined;
  if (e.hit !== undefined && c.sheet.ac) {
    const need = c.sheet.ac - e.hit; // d20 roll needed
    const pct = Math.max(5, Math.min(95, (21 - need) * 5));
    return `${c.sheet.name}: ${pct}% to hit`;
  }
  return e.save ? `${c.sheet.name}: ${e.save.ability.toUpperCase()} save DC ${e.save.dc}` : c.sheet.name;
}

/** Name, HP and conditions of the character whose turn it is (or yours); click opens your sheet. */
function StatusBar({ state, c, onClick }: { state: GameState; c: Character; onClick: () => void }) {
  const hp = c.sheet.hp;
  const enemy = c.kind === 'npc';
  return (
    <button className="win row statusbar" onClick={onClick} title="Your sheet (C)">
      <b>{c.sheet.name}</b>
      <HpBar c={c} width={110} />
      <span className="dim">{enemy ? `${hp.cur}%` : `${hp.cur}/${hp.max}`}</span>
      {c.conditions.map(x => <span key={x} className="pip" style={{ background: '#5a3a8a' }}>{x}</span>)}
      {state.combat && !enemy && c.sheet.ac > 0 && <span className="dim">AC {c.sheet.ac}</span>}
    </button>
  );
}

function ActionBar({ state, mine, aim, onPick, onCancel }: { state: GameState; mine: Character; aim?: string; onPick: (e: HotbarEntry) => void; onCancel: () => void; onSheet: () => void }) {
  const hb = useMemo(() => hotbarOf(state, mine.id), [state, mine.id]);
  const eco = hb.economy;
  const s = mine.sheet;
  const [creative, setCreative] = useState('');
  const [askCreative, setAskCreative] = useState(false);
  const [tip, setTip] = useState<HotbarEntry | null>(null);

  return (
    <div className="win row" style={{ position: 'absolute', left: '50%', bottom: 8, transform: 'translateX(-50%)', gap: 10, maxWidth: 'calc(100vw - 16px)', alignItems: 'center', padding: '6px 8px' }}>
      {tip && <Tooltip e={tip} />}
      {hb.down ? (
        <div className="col" style={{ gap: 6 }}>
          <span className="ttl">You are down · saves {hb.down.ok} ✓ {hb.down.fail} ✗</span>
          <button className="btn gold" disabled={!hb.myTurn} onClick={() => send({ type: 'deathSave', char: mine.id })}>Roll death save</button>
        </div>
      ) : (
        <div className="col grow" style={{ gap: 6 }}>
          {eco && (
            <div className="row wrap" style={{ gap: 6 }}>
              <span className={`pip ${eco.action ? '' : 'off'}`} style={{ background: 'var(--ok)' }}>● Action</span>
              <span className={`pip ${eco.bonus ? '' : 'off'}`} style={{ background: 'var(--warn)' }}>▲ Bonus</span>
              <span className={`pip ${eco.reaction ? '' : 'off'}`} style={{ background: '#7a5ad8' }}>◆ Reaction</span>
              <span className="dim">{Math.max(0, s.speed * (mine.conditions.includes('dashing') ? 2 : 1) - eco.moved)} ft left</span>
              {hb.slots.map(sl => <span key={sl.level} className="dim">L{sl.level} {'◆'.repeat(sl.left)}{'◇'.repeat(Math.max(0, sl.max - sl.left))}</span>)}
              {!hb.myTurn && <span className="dim">(not your turn)</span>}
            </div>
          )}
          <div className="icongrid">
            {hb.entries.map((e, i) => (
              <button key={e.id} className={`islot ${aim === e.id ? 'on' : ''} ${e.disabled ? 'off' : ''}`} aria-label={e.name}
                onMouseEnter={() => setTip(e)} onMouseLeave={() => setTip(t => (t === e ? null : t))}
                onPointerUp={ev => {
                  // touch: the first tap shows the tooltip, the second uses it; mouse: a click uses it
                  if (ev.pointerType === 'touch' && tip?.id !== e.id) return setTip(e);
                  setTip(null);
                  if (e.disabled) return;
                  aim === e.id ? onCancel() : onPick(e);
                }}>
                <img src={iconFor(e)} alt="" draggable={false} />
                {i < 9 && <span className="k">{i + 1}</span>}
                {e.uses && <span className="n">{e.uses.left}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="col" style={{ gap: 6, flex: 'none' }}>
        <button className="btn gold" disabled={!state.combat || !eco?.creative} onClick={() => setAskCreative(true)} title="Gambit: try anything that isn't on the bar; the DM rules on it">Gambit · {eco?.creative ?? state.settings.creativeCharges}</button>
        <button className="btn" disabled={!state.combat || !hb.myTurn} onClick={() => send({ type: 'nextTurn' })}>End turn</button>
      </div>
      {askCreative && (
        <form className="win col" style={{ position: 'absolute', bottom: '100%', right: 0, marginBottom: 10, width: 320 }} onSubmit={e => {
          e.preventDefault();
          if (creative.trim()) send({ type: 'creative', char: mine.id, text: creative.trim() });
          setCreative('');
          setAskCreative(false);
        }}>
          <span className="ttl">Gambit</span>
          <input className="field" autoFocus placeholder="Throw flour in the kobold's eyes" value={creative} onChange={e => setCreative(e.target.value)} />
          <div className="row"><button className="btn gold grow">Ask the DM</button><button type="button" className="btn" onClick={() => setAskCreative(false)}>Cancel</button></div>
        </form>
      )}
      <HotkeyBar entries={hb.entries} onPick={onPick} />
    </div>
  );
}

function Tooltip({ e }: { e: HotbarEntry }) {
  const cost = { action: 'Action', bonus: 'Bonus action', reaction: 'Reaction', free: 'Free' }[e.cost];
  const lines = [
    e.rangeFt ? (e.rangeFt <= 5 ? 'Melee' : `Range ${e.rangeFt} ft`) : undefined,
    e.area ? `${e.area.sizeFt} ft ${e.area.shape}` : undefined,
    e.hit !== undefined ? `+${e.hit} to hit` : undefined,
    e.save ? `${e.save.ability.toUpperCase()} save DC ${e.save.dc}` : undefined,
    e.damage,
    e.count && e.count > 1 ? `${e.count} targets` : undefined,
    e.uses ? `${e.uses.left}/${e.uses.max} left` : undefined,
  ].filter(Boolean);
  return (
    <div className="win col tip">
      <div className="row" style={{ justifyContent: 'space-between', gap: 12 }}><b>{e.name}</b><span className="dim">{cost}{e.slot ? ` · level ${e.slot}` : ''}</span></div>
      {lines.length > 0 && <span className="dim">{lines.join(' · ')}</span>}
      {e.text && <span className="dim">{e.text}</span>}
      {e.disabled && <span style={{ color: '#ff9a8a' }}>{e.disabled}</span>}
    </div>
  );
}

/** Number keys 1-9 pick hotbar entries; Esc is handled by the map (cancels aiming). */
function HotkeyBar({ entries, onPick }: { entries: HotbarEntry[]; onPick: (e: HotbarEntry) => void }) {
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest('input, textarea, select')) return;
      const e = entries[Number(ev.key) - 1];
      if (e && !e.disabled) onPick(e);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [entries, onPick]);
  return null;
}

function SayBox() {
  const [text, setText] = useState('');
  return (
    <form className="row" style={{ gap: 4 }} onSubmit={e => {
      e.preventDefault();
      const t = text.trim();
      if (!t) return;
      const m = /^\/r(?:oll)?\s+(.+)$/i.exec(t); // "/r 1d20+5" rolls
      send(m ? { type: 'roll', expr: m[1] } : { type: 'say', text: t });
      setText('');
    }}>
      <input className="field grow" placeholder="Say… (/r 1d20+3 rolls)" value={text} onChange={e => setText(e.target.value)} aria-label="Say something" />
    </form>
  );
}

function TalkPanel({ state, mine }: { state: GameState; mine: Character }) {
  const t = state.talk!;
  const [own, setOwn] = useState('');
  const forMe = !t.to || t.to === mine.id;
  return (
    <div className="win col" style={{ position: 'absolute', left: '50%', bottom: 150, transform: 'translateX(-50%)', width: 'min(560px, calc(100vw - 16px))', zIndex: 6 }}>
      <span className="ttl">{t.npc}</span>
      <span style={{ fontSize: 17 }}>"{t.line}"</span>
      {forMe && t.options.map((o, i) => (
        <button key={i} className="chip cursor" style={{ textAlign: 'left' }} onClick={() => send({ type: 'talkReply', choice: i })}>
          {o.skill && <span className="ttl" style={{ fontSize: 10 }}>[{o.skill}{o.dc ? ` DC ${o.dc}` : ''}] </span>}{o.text}
        </button>
      ))}
      {!forMe && <span className="dim">{state.characters[t.to!]?.sheet.name} is answering…</span>}
      <form className="row" onSubmit={e => (e.preventDefault(), own.trim() && send({ type: 'talkReply', text: own.trim() }), setOwn(''))}>
        <input className="field grow" placeholder="Or say it in your own words…" value={own} onChange={e => setOwn(e.target.value)} />
        <button className="chip">Say</button>
      </form>
    </div>
  );
}

function Claim({ state }: { state: GameState }) {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  return (
    <div className="row" style={{ height: '100%', justifyContent: 'center', padding: 16 }}>
      <div className="win col" style={{ width: 'min(520px, 100%)', gap: 10 }}>
        <span className="ttl" style={{ fontSize: 15 }}>Pick your character</span>
        {pcs.map(c => (
          <button key={c.id} className="row chip" disabled={!!c.player && !!state.players[c.player]?.online} onClick={() => send({ type: 'claim', char: c.id })} style={{ textAlign: 'left', padding: 6 }}>
            <Portrait c={c} size={40} />
            <div className="col grow" style={{ gap: 1 }}><b>{c.sheet.name}</b><span className="dim">{[c.sheet.race, c.sheet.cls].filter(Boolean).join(' ')}</span></div>
            {c.player && <span className="dim">{state.players[c.player]?.online ? `played by ${state.players[c.player]?.name}` : `${state.players[c.player]?.name} (offline): take over`}</span>}
            {!c.player && <span className="dim">{c.ai ? 'the AI plays it now' : 'free'}</span>}
          </button>
        ))}
        <Toasts />
      </div>
    </div>
  );
}
