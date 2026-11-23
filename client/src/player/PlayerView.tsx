// The player's screen: the map fills the screen; on top the turn order and under it the status bar
// (name, HP, conditions); at the bottom the BG3-like bar: portrait with HP, tabs (Custom, Actions, Bonus,
// Free, Reactions; the economy gems on theirs) over a fixed 3 x 10 slot grid, Custom arranged by drag & drop; the log is a tab on the right that opens on hover; the
// sheet (C) and the inventory (I) are drawers; the options menu (Esc) sits top right.
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { add, arrange, type Bar, COLS, loadBar, loadHidden, loadTab, page, place, remove, saveBar, saveHidden, saveTab, type Tab, TABS } from './barLayout.ts';
import { diceRange, splitDamage } from './dice.ts';
import uiElements from '../../../assets/ui/elements.json';
import { hotbarOf } from '../../../shared/hotbar.ts';
import { t, tm } from '../../../shared/i18n/index.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import type { Aim, AimResult } from '../map/api.ts';
import { FontPicker } from '../fonts.tsx';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { iconFor } from '../icons.ts';
import { charOfToken, CharCard, condName, currentTokenId, HpBar, Inventory, LangPicker, LogList, Portrait, send, skillLabel, Toasts, tokenOfChar, TurnStrip } from '../ui.tsx';

/** A hotbar entry's name in the player's language (spell and weapon names stay as they are). */
const nameOf = (e: HotbarEntry) => (e.nameMsg ? tm(e.nameMsg) : e.name);

export function PlayerView({ state, me }: { state: GameState; me: Me }) {
  const mine = Object.values(state.characters).find(c => c.kind === 'pc' && c.player === me.id);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<Id | null>(null);
  const [aim, setAim] = useState<(Aim & { entry: HotbarEntry }) | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [invOpen, setInvOpen] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [diceOpen, setDiceOpen] = useState(false);
  const [talkTo, setTalkTo] = useState<{ id: Id; name: string } | null>(null);
  const aimRef = useRef(aim);
  aimRef.current = aim;
  const panelsRef = useRef(false);
  panelsRef.current = sheetOpen || invOpen || optsOpen;
  const myToken = mine && tokenOfChar(state, mine.id);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'c' || e.key === 'C') setSheetOpen(o => !o);
      if (e.key === 'i' || e.key === 'I') setInvOpen(o => !o);
      // Esc: the map cancels aiming first; otherwise it closes the open drawers, or opens the options
      if (e.key === 'Escape' && !aimRef.current) {
        if (panelsRef.current) (setSheetOpen(false), setInvOpen(false), setOptsOpen(false));
        else setOptsOpen(true);
      }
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
    if (!r || !e) return;
    void send({ type: 'use', char: mine.id, action: e.id, ...r }).then(res => {
      // Talk: the engine noted who we address; now let the player say it
      const d = res.data as { talkTo?: Id; name?: string } | undefined;
      if (res.ok && e.id === 'act:talk' && d?.talkTo) {
        setTalkTo({ id: d.talkTo, name: d.name || '' });
        setChatOpen(true);
        setTimeout(() => document.getElementById('say-box')?.focus());
      }
    });
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      {state.settings.prep || !state.scenes[state.activeScene] ? (
        <div className="curtain"><span className="win ttl">{t('pl.preparing')}</span></div>
      ) : (
        <MapView state={state} me={me} myToken={myToken?.id} send={send} selected={selected} onSelect={setSelected}
          aim={aim} onAim={onAim} hint={aim ? id => hitHint(state, aim.entry, id) : undefined} />
      )}

      <div className="col" style={{ position: 'absolute', left: '50%', top: 8, transform: 'translateX(-50%)', alignItems: 'center', gap: 6 }}>
        {state.combat && <div className="win" style={{ padding: '5px 10px' }}><TurnStrip state={state} size={34} onPick={setSelected} /></div>}
        <StatusBar state={state} c={charOfToken(state, currentTokenId(state)) || mine} onClick={() => setSheetOpen(o => !o)} />
      </div>

      {sheetOpen && (
        <div className="win col scroll" style={{ position: 'absolute', left: 8, top: 8, bottom: 150, width: 'min(340px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.character')}</span><button className="icon-btn" onClick={() => setSheetOpen(false)}>{t('pl.closeC')}</button></div>
          <CharCard state={state} c={mine} />
        </div>
      )}
      {invOpen && (
        <div className="win col scroll" aria-label={t('pl.inventory')} style={{ position: 'absolute', left: sheetOpen ? 356 : 8, top: 8, bottom: 150, width: 'min(300px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.inventory')}</span><button className="icon-btn" onClick={() => setInvOpen(false)}>{t('pl.closeI')}</button></div>
          <Inventory state={state} c={mine} />
        </div>
      )}
      <button className="btn optbtn" onClick={() => setOptsOpen(o => !o)} title={t('pl.optionsTip')} aria-expanded={optsOpen}>{t('pl.menu')}</button>
      <button className="btn dicebtn" onClick={() => setDiceOpen(o => !o)} title={t('pl.diceTip')} aria-expanded={diceOpen}>{t('pl.dice')}</button>
      {diceOpen && <DiceTray onClose={() => setDiceOpen(false)} />}
      {optsOpen && (
        <div className="win col" style={{ position: 'absolute', right: 8, top: 52, width: 240, zIndex: 7, gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.options')}</span><button className="icon-btn" onClick={() => setOptsOpen(false)}>{t('pl.closeEsc')}</button></div>
          <LangPicker />
          <FontPicker />
          <button className="btn" onClick={() => (setOptsOpen(false), send({ type: 'release' }))}>{t('pl.switch')}</button>
        </div>
      )}
      {selected && selected !== myToken?.id && charOfToken(state, selected) && (
        <div className="win col scroll" style={{ position: 'absolute', right: 8, top: 52, width: 260, maxHeight: 'calc(100vh - 210px)', zIndex: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.look')}</span><button className="icon-btn" onClick={() => setSelected(null)} aria-label={t('ui.close')}>✕</button></div>
          <CharCard state={state} c={charOfToken(state, selected)!} readOnly />
        </div>
      )}

      {state.talk && <TalkPanel state={state} mine={mine} />}
      <ActionBar key={mine.id} state={state} mine={mine} aim={aim?.entry.id} onPick={startAim} onCancel={() => setAim(null)} onSheet={() => setSheetOpen(o => !o)} onInventory={() => setInvOpen(o => !o)} />

      <div className={`logtab ${chatOpen ? 'open' : ''}`} onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && setChatOpen(false)}>
        <span className="win ttl logtab-handle">{t('dm.log')}</span>
        <div className="win col logtab-panel">
          <LogList entries={state.log.slice(-60)} />
          <SayBox talkTo={talkTo} onDone={() => setTalkTo(null)} />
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
      {c.conditions.map(x => {
        const id = `icon_cond_${x.split(':')[0]}`; // 'concentrating:Hex' -> concentrating
        return uiHave.has(id)
          ? <img key={x} className="cond" src={`/assets/ui/1x/${id}.png`} alt={condName(x)} title={condName(x)} />
          : <span key={x} className="pip" style={{ background: '#5a3a8a' }}>{condName(x)}</span>;
      })}
      {state.combat && !enemy && c.sheet.ac > 0 && <span className="dim">{t('pl.ac', { ac: c.sheet.ac })}</span>}
    </button>
  );
}

/** What a dragged bar icon carries: the entry, and its Custom slot when it comes from the Custom page. */
type Drag = { id: string; from?: number };
const dragOf = (ev: DragEvent): Drag | undefined => {
  try {
    const d = JSON.parse(ev.dataTransfer.getData('text/plain'));
    return typeof d?.id === 'string' ? d : undefined;
  } catch {
    return undefined;
  }
};

function ActionBar({ state, mine, aim, onPick, onCancel, onSheet, onInventory }: { state: GameState; mine: Character; aim?: string; onPick: (e: HotbarEntry) => void; onCancel: () => void; onSheet: () => void; onInventory: () => void }) {
  const hb = useMemo(() => hotbarOf(state, mine.id), [state, mine.id]);
  const eco = hb.economy;
  const s = mine.sheet;
  const [creative, setCreative] = useState('');
  const [askCreative, setAskCreative] = useState(false);
  const [tip, setTip] = useState<HotbarEntry | null>(null);
  const [tab, setTabState] = useState<Tab>(() => loadTab(mine.id));
  const setTab = (x: Tab) => (setTabState(x), saveTab(mine.id, x));
  const [saved, setSaved] = useState<Bar | undefined>(() => loadBar(mine.id));
  const bar = useMemo(() => arrange(saved, hb.entries.map(e => e.id)), [saved, hb]);
  const commit = (next: Bar) => (setSaved(next), saveBar(mine.id, next));
  const custom = tab === 'custom';
  // retractable (H or the handle): slides down leaving the handle; comes back up when the turn is yours
  const [hidden, setHiddenState] = useState(() => loadHidden(mine.id));
  const setHidden = (h: boolean) => (setHiddenState(h), saveHidden(mine.id, h));
  // --bar-h on :root: how much of the screen bottom the bar covers, so toasts and dice sit just above it
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--bar-h', `${hidden ? 24 : el.offsetHeight + 8}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--bar-h');
    };
  }, [hidden]);
  const myTurnNow = !!state.combat && hb.myTurn;
  useEffect(() => {
    if (myTurnNow) setHidden(false);
  }, [myTurnNow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest('input, textarea, select') || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if (ev.key === 'h' || ev.key === 'H') setHiddenState(h => (saveHidden(mine.id, !h), !h));
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [mine.id]);
  const slots = useMemo(() => {
    const byId = new Map(hb.entries.map(e => [e.id, e]));
    return (tab === 'custom' ? bar.slots : page(hb.entries, tab)).map(id => (id ? byId.get(id) : undefined));
  }, [bar, hb, tab]);
  // only the Custom page takes drops; its icons leave it when dropped anywhere else or right-clicked
  const accept = (ev: DragEvent) => (ev.preventDefault(), (ev.dataTransfer.dropEffect = 'move'));
  const dropZone = (i: number) => (custom ? {
    onDragOver: accept,
    onDrop: (ev: DragEvent) => {
      ev.preventDefault();
      const d = dragOf(ev);
      if (d && d.from !== i) commit(place(bar, d.id, i));
    },
  } : {});

  return (
    <div ref={barRef} className={`win row actionbar ${hidden ? 'down' : ''}`}>
      <button className="bartab barhandle" onClick={() => setHidden(!hidden)} aria-expanded={!hidden} aria-label={t(hidden ? 'pl.barShow' : 'pl.barHide')} title={t(hidden ? 'pl.barShow' : 'pl.barHide')}>{hidden ? '▲' : '▼'}</button>
      {tip && !hidden && <Tooltip e={tip} />}
      <button className="col barpor" onClick={onSheet} title={t('pl.sheetTip')} aria-label={`${s.name} · ${t('pl.sheetTip')}`}>
        <Portrait c={mine} size={72} /* + the 2x frame inset (4 px a side) = 80 = the 20 px frame at 4x */ />
        <HpBar c={mine} width={72} />
        <span className="hpn">{s.hp.cur}/{s.hp.max}</span>
      </button>
      <SpellSlots c={mine} />
      {hb.down ? (
        <div className="col" style={{ gap: 6 }}>
          <span className="ttl">{t('pl.down', { ok: hb.down.ok, fail: hb.down.fail })}</span>
          <button className="btn gold" disabled={!hb.myTurn} onClick={() => send({ type: 'deathSave', char: mine.id })}>{t('pl.deathSave')}</button>
        </div>
      ) : (
        <div className="col grow" style={{ gap: 6 }}>
          <div className="row wrap" style={{ gap: 4 }} role="tablist" aria-label={t('pl.bar')}>
            {TABS.map(x => {
              const gem = x !== 'custom' && x !== 'free';
              const lit = !gem || !eco || eco[x]; // out of combat nothing is spent
              return (
                <button key={x} role="tab" aria-selected={tab === x} className={`bartab ${tab === x ? 'on' : ''}`} onClick={() => setTab(x)}
                  title={x === 'custom' ? t('pl.tabCustomTip') : `${t(`pl.tab.${x}`)}${lit ? '' : ` ${t('pl.spent')}`}`}
                  {...(x === 'custom' ? { onDragOver: accept, onDrop: (ev: DragEvent) => { ev.preventDefault(); const d = dragOf(ev); if (d) commit(add(bar, d.id)); } } : {})}>
                  {gem && <img className="gem" src={`/assets/ui/1x/pip_${x}${lit ? '' : '_off'}.png`} alt="" draggable={false} />}
                  {t(`pl.tab.${x}`)}
                </button>
              );
            })}
          </div>
          {eco && (
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="dim">{t('pl.ftLeft', { ft: Math.max(0, s.speed * (mine.conditions.includes('dashing') ? 2 : 1) - eco.moved) })}</span>
              {hb.slots.map(sl => <span key={sl.level} className="dim">{t('pl.slotLevel', { level: sl.level })} {'◆'.repeat(sl.left)}{'◇'.repeat(Math.max(0, sl.max - sl.left))}</span>)}
              {!hb.myTurn && <span className="dim">{t('pl.notYourTurn')}</span>}
            </div>
          )}
          <div className="icongrid" role="tabpanel" aria-label={t(`pl.tab.${tab}`)}>
            {slots.map((e, i) => {
              const k = i < COLS ? <span className="k">{(i + 1) % 10}</span> : null; // the first row: keys 1-9, 0
              if (!e) return <div key={`empty${i}`} className="islot empty" data-slot={i} {...dropZone(i)}>{k}</div>;
              return (
                <button key={e.id} data-slot={i} draggable aria-label={nameOf(e)}
                  className={`islot ${aim === e.id ? 'on' : ''} ${e.disabled ? 'off' : ''}`}
                  {...dropZone(i)}
                  onDragStart={ev => {
                    setTip(null);
                    ev.dataTransfer.setData('text/plain', JSON.stringify(custom ? { id: e.id, from: i } : { id: e.id }));
                    ev.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={ev => custom && ev.dataTransfer.dropEffect === 'none' && commit(remove(bar, i))}
                  onContextMenu={ev => custom && (ev.preventDefault(), commit(remove(bar, i)))}
                  onMouseEnter={() => setTip(e)} onMouseLeave={() => setTip(x => (x === e ? null : x))}
                  onPointerUp={ev => {
                    // touch: the first tap shows the tooltip, the second uses it; mouse: a click uses it
                    if (ev.pointerType === 'touch' && tip?.id !== e.id) return setTip(e);
                    setTip(null);
                    if (e.disabled) return;
                    aim === e.id ? onCancel() : onPick(e);
                  }}>
                  {(ic => <img src={ic.src} className={ic.big ? 'big' : ''} alt="" draggable={false} />)(iconFor(e))}
                  {k}
                  {e.uses && <span className="n">{e.uses.left}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="col" style={{ gap: 6, flex: 'none' }}>
        {/* out of a fight a gambit is free: always there, no charges */}
        <button className="btn gold" disabled={!!state.combat && !eco?.creative} onClick={() => setAskCreative(true)} title={t('pl.gambitTip')}>{state.combat ? t('pl.gambitN', { count: eco?.creative ?? state.settings.creativeCharges }) : t('pl.gambit')}</button>
        <button className="btn" disabled={!state.combat || !hb.myTurn} onClick={() => send({ type: 'nextTurn' })}>{t('pl.endTurn')}</button>
        <button className="btn" onClick={onInventory} title={t('pl.inventoryTip')}>{t('pl.inventory')}</button>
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
      <HotkeyBar row={slots.slice(0, COLS)} onPick={onPick} />
    </div>
  );
}

const uiHave = new Set(Object.keys((uiElements as { elements: Record<string, unknown> }).elements));
/** A small stat symbol from our pixel kit, or nothing while it isn't drawn yet. */
const Sym = ({ id }: { id: string }) => (uiHave.has(id) ? <img className="sym" src={`/assets/ui/1x/${id}.png`} alt="" /> : null);
const typeName = (ty: string) => (s => (s === `dmg.${ty}` ? ty : s))(t(`dmg.${ty}`));

/** The BG3-like description window: name, category, damage range, dice, text, stats, cost. */
function Tooltip({ e }: { e: HotbarEntry }) {
  const cat = e.kind === 'weapon' ? t('tip.cat.weapon') : e.kind === 'spell' ? (e.slot ? t('tip.cat.spell', { level: e.slot }) : t('tip.cat.cantrip')) : t(`tip.cat.${e.kind}`);
  const dmg = e.damage ? splitDamage(e.damage) : undefined;
  const range = dmg && diceRange(dmg.expr);
  const stats: [string, string][] = [];
  if (e.rangeFt) stats.push(['icon_stat_range', e.rangeFt <= 5 ? t('tip.meleeFt', { ft: e.rangeFt }) : t('tip.rangeFt', { ft: e.rangeFt })]);
  if (e.hit !== undefined) stats.push(['icon_stat_attack', t('tip.toHit', { hit: e.hit })]);
  if (e.save) stats.push(['icon_stat_save', t('tip.save', { _ab: `ab.${e.save.ability}`, dc: e.save.dc })]);
  if (e.area) stats.push(['icon_stat_area', t('tip.area', { size: e.area.sizeFt, _shape: `shape.${e.area.shape}` })]);
  if (e.count && e.count > 1) stats.push(['', t('tip.targets', { count: e.count })]);
  if (e.uses) stats.push(['', t('tip.uses', { left: e.uses.left, max: e.uses.max })]);
  const text = e.textMsg ? tm(e.textMsg) : e.text; // shortcut: spell descriptions (shared/spells.ts) stay English for now
  const why = e.disabledMsg ? tm(e.disabledMsg) : e.disabled;
  const ic = iconFor(e);
  return (
    <div className="win col tip">
      <img className={`tip-icon ${ic.big ? 'big' : ''}`} src={ic.src} alt="" />
      <b>{nameOf(e)}</b>
      <span className="tip-cat">{cat}</span>
      {range && <span className="tip-big">{t(dmg.type === 'healing' ? 'tip.healRange' : 'tip.dmgRange', range)}</span>}
      {dmg && (
        <span className="row tip-row"><Sym id="icon_stat_dice" />{dmg.expr}{dmg.type && <><Sym id={`icon_dmg_${dmg.type}`} />{typeName(dmg.type)}</>}</span>
      )}
      {text && <span>{text}</span>}
      {stats.length > 0 && <span className="row wrap tip-row">{stats.map(([id, s]) => <span key={s} className="row" style={{ gap: 4 }}>{id && <Sym id={id} />}{s}</span>)}</span>}
      <span className="col tip-foot">
        <span className="row" style={{ gap: 6 }}>{e.cost !== 'free' && <img className="sym" src={`/assets/ui/1x/pip_${e.cost}.png`} alt="" />}{t(`tip.cost.${e.cost}`)}</span>
        {!!e.slot && <span className="row" style={{ gap: 6 }}><Sym id="icon_stat_slot" />{t('tip.slotCost', { level: e.slot })}</span>}
        {why && <span style={{ color: '#ff9a8a' }}>{why}</span>}
      </span>
    </div>
  );
}

/** Number keys 1-9 and 0 pick the first row's slots by position; Esc is handled by the map (cancels aiming). */
function HotkeyBar({ row, onPick }: { row: (HotbarEntry | undefined)[]; onPick: (e: HotbarEntry) => void }) {
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest('input, textarea, select') || !/^[0-9]$/.test(ev.key)) return;
      const e = row[(Number(ev.key) + 9) % 10];
      if (e && !e.disabled) onPick(e);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [row, onPick]);
  return null;
}

/** The player's own dice: click a die to add one (right click removes), a modifier, advantage /
 *  disadvantage on a d20, then Roll. Rolls are public and go through the engine like every roll. */
function DiceTray({ onClose }: { onClose: () => void }) {
  const DICE = [4, 6, 8, 10, 12, 20, 100];
  const [n, setN] = useState<Record<number, number>>({});
  const [mod, setMod] = useState(0);
  const [adv, setAdv] = useState(0);
  const expr = DICE.filter(d => n[d]).map(d => `${n[d]}d${d}`).join('+') + (mod ? (mod > 0 ? `+${mod}` : `${mod}`) : '');
  const add = (d: number, k: number) => setN(p => ({ ...p, [d]: Math.max(0, Math.min(20, (p[d] || 0) + k)) }));
  return (
    <div className="win col dicetray" role="dialog" aria-label={t('pl.dice')}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.dice')}</span><button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button></div>
      <div className="row wrap" style={{ gap: 6 }}>
        {DICE.map(d => (
          <button key={d} className={`chip die ${n[d] ? 'on' : ''}`} onClick={() => add(d, 1)} onContextMenu={e => (e.preventDefault(), add(d, -1))} title={t('pl.dieTip')}>
            {n[d] ? `${n[d]}×` : ''}d{d}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="chip" onClick={() => setMod(m => m - 1)} aria-label={t('pl.modMinus')}>−</button>
        <span className="dim" style={{ minWidth: 42, textAlign: 'center' }}>{mod >= 0 ? `+${mod}` : mod}</span>
        <button className="chip" onClick={() => setMod(m => m + 1)} aria-label={t('pl.modPlus')}>+</button>
        <button className={`chip ${adv > 0 ? 'on' : ''}`} onClick={() => setAdv(a => (a > 0 ? 0 : 1))}>{t('dm.adv')}</button>
        <button className={`chip ${adv < 0 ? 'on' : ''}`} onClick={() => setAdv(a => (a < 0 ? 0 : -1))}>{t('dm.dis')}</button>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <span className="dim grow">{expr || t('pl.pickDice')}</span>
        <button className="chip" onClick={() => (setN({}), setMod(0), setAdv(0))}>{t('pl.clear')}</button>
        <button className="btn gold" disabled={!expr || !DICE.some(d => n[d])} onClick={() => send({ type: 'roll', expr, adv: n[20] ? adv : 0 })}>{t('pl.roll')}</button>
      </div>
    </div>
  );
}

/** Spell slots by level: a lit gem per slot left, a dark one per slot spent. */
function SpellSlots({ c }: { c: Character }) {
  const max = c.sheet.slots || [];
  if (!max.some(Boolean)) return null;
  return (
    <div className="col slots" aria-label={t('pl.slots')}>
      {max.map((m, i) => {
        if (!m) return null;
        const left = Math.max(0, m - (c.resources?.[`slot${i + 1}`] || 0));
        return (
          <div key={i} className="row slotrow" title={t('pl.slotsTip', { lvl: i + 1, left, max: m })}>
            <span className="lvl">{i + 1}</span>
            {Array.from({ length: m }, (_, k) => <i key={k} className={k < left ? 'on' : ''} />)}
          </div>
        );
      })}
    </div>
  );
}

function SayBox({ talkTo, onDone }: { talkTo: { id: Id; name: string } | null; onDone: () => void }) {
  const [text, setText] = useState('');
  return (
    <form className="row" style={{ gap: 4 }} onSubmit={e => {
      e.preventDefault();
      const s = text.trim();
      (e.currentTarget.elements.namedItem('say') as HTMLInputElement | null)?.blur(); // back to the game keys (WASD)
      if (!s) return;
      const m = /^\/r(?:oll)?\s+(.+)$/i.exec(s); // "/r 1d20+5" rolls
      send(m ? { type: 'roll', expr: m[1] } : { type: 'say', text: s, to: talkTo?.id });
      setText('');
      onDone();
    }}>
      <input id="say-box" name="say" className="field grow" placeholder={talkTo ? t('pl.talkTo', { name: talkTo.name }) : t('pl.sayPh')} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Escape' && (e.currentTarget.blur(), onDone())} aria-label={t('pl.sayLabel')} />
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
