// The player's screen: the map fills the screen; on top the turn order and under it the status bar
// (name, HP, conditions); at the bottom a small icon grid (3 rows) with tooltips; the log is a tab on the
// right that opens on hover; the sheet is a slide-in drawer (C).
import { useEffect, useMemo, useRef, useState } from 'react';
import { hotbarOf } from '../../../shared/hotbar.ts';
import { t, tm } from '../../../shared/i18n/index.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import type { Aim, AimResult } from '../map/api.ts';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { iconFor } from '../icons.ts';
import { charOfToken, CharCard, condName, currentTokenId, HpBar, LangPicker, LogList, Portrait, send, skillLabel, Toasts, tokenOfChar, TurnStrip } from '../ui.tsx';

/** A hotbar entry's name in the player's language (spell and weapon names stay as they are). */
const nameOf = (e: HotbarEntry) => (e.nameMsg ? tm(e.nameMsg) : e.name);

export function PlayerView({ state, me }: { state: GameState; me: Me }) {
  const mine = Object.values(state.characters).find(c => c.kind === 'pc' && c.player === me.id);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<Id | null>(null);
  const [aim, setAim] = useState<(Aim & { entry: HotbarEntry }) | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const aimRef = useRef(aim);
  aimRef.current = aim;
  const myToken = mine && tokenOfChar(state, mine.id);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'c' || e.key === 'C') setSheetOpen(o => !o);
      // Enter opens the chat (unless aiming: then the map uses Enter to confirm the targets)
      if (e.key === 'Enter' && !aimRef.current) {
        e.preventDefault();
        setChatOpen(true); // the Say box lives in the log tab, hidden until it opens
        setTimeout(() => document.getElementById('say-box')?.focus());
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  if (!mine) return <Claim state={state} />;

  const startAim = (e: HotbarEntry) => {
    if (!myToken) return;
    if (e.target === 'token') setAim({ kind: 'token', from: myToken.id, count: e.count || 1, rangeFt: e.rangeFt, label: nameOf(e), entry: e });
    else if (e.target === 'area' && e.area) setAim({ kind: 'area', from: myToken.id, shape: e.area.shape, sizeFt: e.area.sizeFt, rangeFt: e.rangeFt || 0, label: nameOf(e), entry: e });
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
        {state.combat && <div className="win" style={{ padding: '5px 10px' }}><TurnStrip state={state} size={34} onPick={setSelected} /></div>}
        <StatusBar state={state} c={charOfToken(state, currentTokenId(state)) || mine} onClick={() => setSheetOpen(o => !o)} />
      </div>

      {sheetOpen && (
        <div className="win col scroll" style={{ position: 'absolute', left: 8, top: 8, bottom: 150, width: 'min(340px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.character')}</span><span className="row" style={{ gap: 0 }}><button className="icon-btn" onClick={() => send({ type: 'release' })}>{t('pl.switch')}</button><button className="icon-btn" onClick={() => setSheetOpen(false)}>{t('pl.closeC')}</button></span></div>
          <CharCard state={state} c={mine} />
          <LangPicker />
        </div>
      )}
      {selected && selected !== myToken?.id && charOfToken(state, selected) && (
        <div className="win col" style={{ position: 'absolute', right: 8, top: 8, width: 260, zIndex: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.look')}</span><button className="icon-btn" onClick={() => setSelected(null)} aria-label={t('ui.close')}>✕</button></div>
          <CharCard state={state} c={charOfToken(state, selected)!} readOnly />
        </div>
      )}

      {state.talk && <TalkPanel state={state} mine={mine} />}
      <ActionBar state={state} mine={mine} aim={aim?.entry.id} onPick={startAim} onCancel={() => setAim(null)} onSheet={() => setSheetOpen(o => !o)} />

      <div className={`logtab ${chatOpen ? 'open' : ''}`} onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && setChatOpen(false)}>
        <span className="win ttl logtab-handle">{t('dm.log')}</span>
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
    return t('pl.toHit', { name: c.sheet.name, pct });
  }
  return e.save ? t('pl.saveHint', { name: c.sheet.name, _ab: `ab.${e.save.ability}`, dc: e.save.dc }) : c.sheet.name;
}

/** Name, HP and conditions of the character whose turn it is (or yours); click opens your sheet. */
function StatusBar({ state, c, onClick }: { state: GameState; c: Character; onClick: () => void }) {
  const hp = c.sheet.hp;
  const enemy = c.kind === 'npc';
  return (
    <button className="win row statusbar" onClick={onClick} title={t('pl.sheetTip')}>
      <b>{c.sheet.name}</b>
      <HpBar c={c} width={110} />
      <span className="dim">{enemy ? `${hp.cur}%` : `${hp.cur}/${hp.max}`}</span>
      {c.conditions.map(x => <span key={x} className="pip" style={{ background: '#5a3a8a' }}>{condName(x)}</span>)}
      {state.combat && !enemy && c.sheet.ac > 0 && <span className="dim">{t('pl.ac', { ac: c.sheet.ac })}</span>}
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
          <span className="ttl">{t('pl.down', { ok: hb.down.ok, fail: hb.down.fail })}</span>
          <button className="btn gold" disabled={!hb.myTurn} onClick={() => send({ type: 'deathSave', char: mine.id })}>{t('pl.deathSave')}</button>
        </div>
      ) : (
        <div className="col grow" style={{ gap: 6 }}>
          {eco && (
            <div className="row wrap" style={{ gap: 6 }}>
              <img className="gem" src={`/assets/ui/1x/pip_action${eco.action ? '' : '_off'}.png`} alt={t('pl.action')} title={t('pl.action')} />
              <img className="gem" src={`/assets/ui/1x/pip_bonus${eco.bonus ? '' : '_off'}.png`} alt={t('pl.bonus')} title={t('pl.bonus')} />
              <img className="gem" src={`/assets/ui/1x/pip_reaction${eco.reaction ? '' : '_off'}.png`} alt={t('pl.reaction')} title={t('pl.reaction')} />
              <span className="dim">{t('pl.ftLeft', { ft: Math.max(0, s.speed * (mine.conditions.includes('dashing') ? 2 : 1) - eco.moved) })}</span>
              {hb.slots.map(sl => <span key={sl.level} className="dim">{t('pl.slotLevel', { level: sl.level })} {'◆'.repeat(sl.left)}{'◇'.repeat(Math.max(0, sl.max - sl.left))}</span>)}
              {!hb.myTurn && <span className="dim">{t('pl.notYourTurn')}</span>}
            </div>
          )}
          <div className="icongrid">
            {hb.entries.map((e, i) => (
              <button key={e.id} className={`islot ${aim === e.id ? 'on' : ''} ${e.disabled ? 'off' : ''}`} aria-label={nameOf(e)}
                onMouseEnter={() => setTip(e)} onMouseLeave={() => setTip(x => (x === e ? null : x))}
                onPointerUp={ev => {
                  // touch: the first tap shows the tooltip, the second uses it; mouse: a click uses it
                  if (ev.pointerType === 'touch' && tip?.id !== e.id) return setTip(e);
                  setTip(null);
                  if (e.disabled) return;
                  aim === e.id ? onCancel() : onPick(e);
                }}>
                {(ic => <img src={ic.src} className={ic.big ? 'big' : ''} alt="" draggable={false} />)(iconFor(e))}
                {i < 9 && <span className="k">{i + 1}</span>}
                {e.uses && <span className="n">{e.uses.left}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="col" style={{ gap: 6, flex: 'none' }}>
        {/* out of a fight a gambit is free: always there, no charges */}
        <button className="btn gold" disabled={!!state.combat && !eco?.creative} onClick={() => setAskCreative(true)} title={t('pl.gambitTip')}>{state.combat ? t('pl.gambitN', { count: eco?.creative ?? state.settings.creativeCharges }) : t('pl.gambit')}</button>
        <button className="btn" disabled={!state.combat || !hb.myTurn} onClick={() => send({ type: 'nextTurn' })}>{t('pl.endTurn')}</button>
      </div>
      {askCreative && (
        <form className="win col" style={{ position: 'absolute', bottom: '100%', right: 0, marginBottom: 10, width: 320 }} onSubmit={e => {
          e.preventDefault();
          if (creative.trim()) send({ type: 'creative', char: mine.id, text: creative.trim() });
          setCreative('');
          setAskCreative(false);
        }}>
          <span className="ttl">{t('pl.gambit')}</span>
          <input className="field" autoFocus placeholder={t('pl.gambitPh')} value={creative} onChange={e => setCreative(e.target.value)} />
          <div className="row"><button className="btn gold grow">{t('pl.askDm')}</button><button type="button" className="btn" onClick={() => setAskCreative(false)}>{t('pl.cancel')}</button></div>
        </form>
      )}
      <HotkeyBar entries={hb.entries} onPick={onPick} />
    </div>
  );
}

function Tooltip({ e }: { e: HotbarEntry }) {
  const lines = [
    e.rangeFt ? (e.rangeFt <= 5 ? t('tip.melee') : t('tip.range', { ft: e.rangeFt })) : undefined,
    e.area ? t('tip.area', { size: e.area.sizeFt, _shape: `shape.${e.area.shape}` }) : undefined,
    e.hit !== undefined ? t('tip.toHit', { hit: e.hit }) : undefined,
    e.save ? t('tip.save', { _ab: `ab.${e.save.ability}`, dc: e.save.dc }) : undefined,
    e.damage,
    e.count && e.count > 1 ? t('tip.targets', { count: e.count }) : undefined,
    e.uses ? t('tip.uses', { left: e.uses.left, max: e.uses.max }) : undefined,
  ].filter(Boolean);
  const text = e.textMsg ? tm(e.textMsg) : e.text; // shortcut: spell descriptions (shared/spells.ts) stay English for now
  const why = e.disabledMsg ? tm(e.disabledMsg) : e.disabled;
  return (
    <div className="win col tip">
      <div className="row" style={{ justifyContent: 'space-between', gap: 12 }}><b>{nameOf(e)}</b><span className="dim">{t(`tip.cost.${e.cost}`)}{e.slot ? t('tip.level', { level: e.slot }) : ''}</span></div>
      {lines.length > 0 && <span className="dim">{lines.join(' · ')}</span>}
      {text && <span className="dim">{text}</span>}
      {why && <span style={{ color: '#ff9a8a' }}>{why}</span>}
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
      const s = text.trim();
      (e.currentTarget.elements.namedItem('say') as HTMLInputElement | null)?.blur(); // back to the game keys (WASD)
      if (!s) return;
      const m = /^\/r(?:oll)?\s+(.+)$/i.exec(s); // "/r 1d20+5" rolls
      send(m ? { type: 'roll', expr: m[1] } : { type: 'say', text: s });
      setText('');
    }}>
      <input id="say-box" name="say" className="field grow" placeholder={t('pl.sayPh')} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Escape' && e.currentTarget.blur()} aria-label={t('pl.sayLabel')} />
    </form>
  );
}

function TalkPanel({ state, mine }: { state: GameState; mine: Character }) {
  const tk = state.talk!;
  const [own, setOwn] = useState('');
  const forMe = !tk.to || tk.to === mine.id;
  return (
    <div className="win col" style={{ position: 'absolute', left: '50%', bottom: 150, transform: 'translateX(-50%)', width: 'min(560px, calc(100vw - 16px))', zIndex: 6 }}>
      <span className="ttl">{tk.npc}</span>
      <span style={{ fontSize: 17 }}>"{tk.line}"</span>
      {forMe && tk.options.map((o, i) => (
        <button key={i} className="chip cursor" style={{ textAlign: 'left' }} onClick={() => send({ type: 'talkReply', choice: i })}>
          {o.skill && <span className="ttl" style={{ fontSize: 10 }}>[{skillLabel(o.skill)}{o.dc ? ` ${t('dm.dc')} ${o.dc}` : ''}] </span>}{o.text}
        </button>
      ))}
      {!forMe && <span className="dim">{t('pl.answering', { name: String(state.characters[tk.to!]?.sheet.name) })}</span>}
      <form className="row" onSubmit={e => (e.preventDefault(), own.trim() && send({ type: 'talkReply', text: own.trim() }), setOwn(''))}>
        <input className="field grow" placeholder={t('pl.ownWords')} value={own} onChange={e => setOwn(e.target.value)} />
        <button className="chip">{t('ui.say')}</button>
      </form>
    </div>
  );
}

function Claim({ state }: { state: GameState }) {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  return (
    <div className="row" style={{ height: '100%', justifyContent: 'center', padding: 16 }}>
      <div className="win col" style={{ width: 'min(520px, 100%)', gap: 10 }}>
        <span className="ttl" style={{ fontSize: 15 }}>{t('pl.pick')}</span>
        {pcs.map(c => (
          <button key={c.id} className="row chip" disabled={!!c.player && !!state.players[c.player]?.online} onClick={() => send({ type: 'claim', char: c.id })} style={{ textAlign: 'left', padding: 6 }}>
            <Portrait c={c} size={40} />
            <div className="col grow" style={{ gap: 1 }}><b>{c.sheet.name}</b><span className="dim">{[c.sheet.race, c.sheet.cls].filter(Boolean).join(' ')}</span></div>
            {c.player && <span className="dim">{state.players[c.player]?.online ? t('pl.playedBy', { name: String(state.players[c.player]?.name) }) : t('pl.takeOver', { name: String(state.players[c.player]?.name) })}</span>}
            {!c.player && <span className="dim">{c.ai ? t('pl.aiPlays') : t('pl.free')}</span>}
          </button>
        ))}
        <LangPicker />
        <Toasts />
      </div>
    </div>
  );
}
