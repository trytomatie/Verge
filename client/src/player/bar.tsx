// The BG3-like action bar, shared by the player's screen (their own PC) and the DM's (any character the
// DM acts for): portrait with HP, spell-slot gems, tabs with economy gems over a fixed 3 x 10 slot grid,
// tooltip, Gambit / End turn, death saves; plus useAim, which turns a picked entry into map targeting and
// sends the `use` action.
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { add, arrange, type Bar, COLS, loadBar, loadHidden, loadTab, page, place, remove, saveBar, saveHidden, saveTab, type Tab, TABS } from './barLayout.ts';
import { diceRange, splitDamage } from './dice.ts';
import uiElements from '../../../assets/ui/elements.json';
import { READY_TRIGGERS, entrySpell, hotbarOf, readiable } from '../../../shared/hotbar.ts';
import { SPELLS, acOf, moveSpeed } from '../../../shared/spells.ts';
import { NOTE_ENTRIES, NOTE_MAX, noteAsk } from '../../../shared/spells/notes.ts';
import { t, tm } from '../../../shared/i18n/index.ts';
import type { HotbarEntry, Throwable } from '../../../shared/rules-api.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import type { Aim, AimResult } from '../map/api.ts';
import { iconFor, throwIconFor } from '../icons.ts';
import { metaEntry, metaFor, metaSlotOk, pointsLeft, toggleMeta } from './meta.ts';
import { charOfToken, HpBar, Portrait, send, tokenOfChar } from '../ui.tsx';
import { cue } from '../audio/bank.ts';
import { useDeniedShake } from '../uifx/fx.tsx';
import { denied } from '../uifx/denied.ts';

/** A window event the bag sends to pick an entry on the owner's bar ({ char, id }): targeting, "which one?". */
export const USE_EVENT = 'verge-use-entry';

/** A hotbar entry's name in the viewer's language (spell and weapon names stay as they are). */
export const nameOf = (e: HotbarEntry) => (e.nameMsg ? tm(e.nameMsg) : e.name);
const throwName = (o: Throwable) => (o.nameMsg ? tm(o.nameMsg) : o.name);

/** Targeting for a character's bar: `start` aims (or sends right away when the entry needs no target),
 *  `onAim` sends the `use` with what was picked on the map; `after` sees the server's answer. */
export function useAim(state: GameState, charId: Id | undefined, after?: (e: HotbarEntry, res: Awaited<ReturnType<typeof send>>) => void) {
  const [aim, setAim] = useState<(Aim & { entry: HotbarEntry; item?: string; cast?: Cast }) | null>(null);
  /** `o`: the picked thing to throw (Throw): its range, hit and damage go into the aim, its id into `item`;
   *  `cast`: the spell slot picked in the "which level?" menu (or a ritual). */
  const start = (e: HotbarEntry, o?: Throwable, cast?: Cast) => {
    const tok = charId && tokenOfChar(state, charId);
    if (!charId || !tok) return;
    if (o) e = { ...e, rangeFt: o.longFt, hit: o.hit, damage: o.dmg };
    const c = cast ? { cast } : {};
    if (e.target === 'token') setAim({ kind: 'token', from: tok.id, count: e.count || 1, rangeFt: e.rangeFt, label: o ? throwName(o) : nameOf(e), entry: e, ...(o ? { item: o.id } : {}), ...c });
    else if (e.target === 'area' && e.area) setAim({ kind: 'area', from: tok.id, shape: e.area.shape, sizeFt: e.area.sizeFt, ...(e.area.widthFt ? { widthFt: e.area.widthFt } : {}), rangeFt: e.rangeFt || 0, label: nameOf(e), entry: e, ...c });
    else if (e.target === 'area') setAim({ kind: 'area', from: tok.id, shape: 'circle', sizeFt: 0, rangeFt: e.rangeFt || 0, label: nameOf(e), entry: e, ...c }); // Misty Step: a square
    else send({ type: 'use', char: charId, action: e.id, ...cast });
  };
  const onAim = (r: AimResult) => {
    const e = aim?.entry, item = aim?.item, cast = aim?.cast;
    setAim(null);
    if (!r || !e || !charId) return;
    void send({ type: 'use', char: charId, action: e.id, ...r, ...(item ? { item } : {}), ...cast }).then(res => after?.(e, res));
  };
  const hint = aim ? (id: Id) => hitHint(state, aim.entry, id) : undefined;
  return { aim, setAim, start, onAim, hint };
}

function hitHint(state: GameState, e: HotbarEntry, tokenId: Id) {
  const c = charOfToken(state, tokenId);
  if (!c) return undefined;
  if (e.hit !== undefined && c.sheet.ac && state.settings.hitChance !== false) {
    const need = acOf(c) - e.hit; // d20 roll needed (the AC attacks roll against: Defense, Shield...)
    const pct = Math.max(5, Math.min(95, (21 - need) * 5));
    return t('pl.toHit', { name: c.sheet.name, pct });
  }
  return e.save ? t('pl.saveHint', { name: c.sheet.name, _ab: `ab.${e.save.ability}`, dc: e.save.dc }) : c.sheet.name;
}

/** A spell's slot choice: the level to spend, or a ritual (no slot). */
export type Cast = { slot?: number; ritual?: boolean; item?: string; meta?: string[]; note?: string }; // item: a feature menu's pick (Wild Shape form); meta: Metamagic; note: what an open-ended spell makes or does

/** Does picking this spell ask "which level?" first (upcasting, or a ritual out of a fight)? */
export const asksSlot = (e: HotbarEntry, inFight: boolean) => e.kind === 'spell' && (!!e.upcast?.length || (!!e.ritual && !inFight));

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

/** `onInventory` shows the Inventory button (the player's drawer); `onClose` a Close button (the DM's bar). */
export function ActionBar({ state, mine, aim, onPick, onCancel, onSheet, onInventory, onClose, compact }: { state: GameState; mine: Character; compact?: boolean; aim?: string; onPick: (e: HotbarEntry, o?: Throwable, cast?: Cast) => void; onCancel: () => void; onSheet: () => void; onInventory?: () => void; onClose?: () => void }) {
  const hb = useMemo(() => hotbarOf(state, mine.id), [state, mine.id]);
  const eco = hb.economy;
  const s = mine.sheet;
  // the DM's curtain is down (settings.prep): players wait, the bar takes nothing (the server refuses it too);
  // the DM's own compact bar keeps working
  const curtain = !compact && !!state.settings.prep;
  const [creative, setCreative] = useState('');
  const [askCreative, setAskCreative] = useState(false);
  const [tip, setTip] = useState<HotbarEntry | null>(null);
  const [throwing, setThrowing] = useState<HotbarEntry | null>(null); // Throw's "what?" menu
  const [slotting, setSlotting] = useState<HotbarEntry | null>(null); // a spell's "which level?" menu
  const [picking, setPicking] = useState<HotbarEntry | null>(null); // a feature's "which one?" menu (Wild Shape)
  const [meta, setMeta] = useState<string[]>([]); // Metamagic toggled in the cast popover
  const metas = useMemo(() => (slotting ? metaFor(mine, slotting) : []), [slotting, mine]);
  // an open-ended spell (Minor Illusion, Message: shared/spells/notes.ts) asks what it makes or does first
  const [noting, setNoting] = useState<{ e: HotbarEntry; c?: Cast; ask: string } | null>(null);
  const [note, setNote] = useState('');
  const go = (e: HotbarEntry, o?: Throwable, c?: Cast) => {
    const ask = o ? undefined : e.kind === 'spell' ? noteAsk(entrySpell(e.id)) : NOTE_ENTRIES[e.id] ? noteAsk(NOTE_ENTRIES[e.id]) : undefined;
    if (!ask) return onPick(e, o, c);
    setNote('');
    setNoting({ e, c, ask });
  };
  const sendNote = () => {
    const text = note.trim();
    if (!noting || !text) return;
    setNoting(null);
    onPick(noting.e, undefined, { ...noting.c, note: text.slice(0, NOTE_MAX) });
  };
  const cast = (e: HotbarEntry, c: Cast) => (setSlotting(null), go(meta.length ? metaEntry(e, meta) : e, undefined, meta.length ? { ...c, meta } : c));
  // the reaction being offered (Shield while "Cast Shield?" is up): its bar slot answers the prompt, else it
  // would cast a second, useless Shield and the held hit would still land
  const [readying, setReadying] = useState(false); // Ready's "what and when?" form (server/rules/bactions.ts)
  const pick = (e: HotbarEntry) => curtain ? denied() : e.id === 'act:ready' ? setReadying(x => !x) : mine.ask?.spell && e.id === `spell:${mine.ask.spell}` ? void send({ type: 'react', char: mine.id, use: true }) : (e.picks ?setPicking(x => (x ? null : e)) : e.options ? setThrowing(x => (x ? null : e)) : asksSlot(e, !!state.combat) || metaFor(mine, e).length ? (setMeta([]), setSlotting(x => (x ? null : e))) : go(e));
  // the bag's "Use" on an item that needs a target or a pick: picked here like a click on its bar slot
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ char: Id; id: string; done?: boolean }>).detail;
      const e = d?.char === mine.id ? hb.entries.find(x => x.id === d.id) : undefined;
      if (!e || e.disabled) return;
      d.done = true;
      pickRef.current(e);
    };
    addEventListener(USE_EVENT, on);
    return () => removeEventListener(USE_EVENT, on);
  }, [hb, mine.id]);
  const [tab, setTabState] = useState<Tab>(() => loadTab(mine.id));
  const setTab = (x: Tab) => (setTabState(x), saveTab(mine.id, x));
  const [saved, setSaved] = useState<Bar | undefined>(() => loadBar(mine.id));
  const bar = useMemo(() => arrange(saved, hb.entries.map(e => e.id)), [saved, hb]);
  const commit = (next: Bar) => (setSaved(next), saveBar(mine.id, next));
  const custom = tab === 'custom';
  const cols = compact ? 8 : COLS; // the DM's compact bar: 8 columns, two rows in view, keys 1-8
  // retractable (H or the handle): slides down leaving the handle; comes back up when the turn is yours
  const [hidden, setHiddenState] = useState(() => loadHidden(mine.id));
  const setHidden = (h: boolean) => (setHiddenState(h), saveHidden(mine.id, h));
  // --bar-h on :root: how much of the screen bottom the bar covers, so toasts and dice sit just above it
  const barRef = useRef<HTMLDivElement>(null);
  useDeniedShake(barRef); // a refused action or a greyed slot: the bar shakes with a soft tick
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
  const myTurnNow = !!state.combat && hb.myTurn && !curtain;
  // Space ends your turn in a fight (not while typing or aiming; a held key doesn't repeat it)
  useEffect(() => {
    if (!myTurnNow) return;
    const key = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space' || ev.repeat || aim || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if ((ev.target as HTMLElement)?.closest('input, textarea, select, [contenteditable]')) return;
      ev.preventDefault(); // no page scroll, and no click on a focused button
      (document.activeElement as HTMLElement | null)?.blur?.();
      void send({ type: 'nextTurn' });
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [myTurnNow, aim]);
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

  // out of a fight (or not in the running one) a gambit is free: always there, no charges; in a fight only on
  // your turn (the server refuses a player's otherwise; the DM's bar may any time) and while charges are left
  const gambitOff = curtain || (!!eco && (!eco.creative || (!compact && !hb.myTurn)));
  const gambitLabel = eco ? t('pl.gambitN', { count: eco.creative }) : t('pl.gambit');

  return (
    <div ref={barRef} className={`win row actionbar ${compact ? 'compact' : ''} ${hidden ? 'down' : ''} ${curtain ? 'locked' : ''}`}>
      <button className="bartab barhandle" onClick={() => setHidden(!hidden)} aria-expanded={!hidden} aria-label={t(hidden ? 'pl.barShow' : 'pl.barHide')} title={t(hidden ? 'pl.barShow' : 'pl.barHide')}>{hidden ? '▲' : '▼'}</button>
      {/* slid away, the gambit stays on screen next to the handle */}
      {hidden && <button className="bartab bargambit" disabled={gambitOff} onClick={() => setAskCreative(true)} title={t('pl.gambitTip')}>{gambitLabel}</button>}
      {tip && !hidden && <Tooltip e={tip} />}
      <button className="col barpor" onClick={onSheet} title={t('pl.sheetTip')} aria-label={`${s.name} · ${t('pl.sheetTip')}`}>
        <span className="barname" title={s.name}>{s.name.split(' ')[0]}</span>
        <Portrait c={mine} size={compact ? 40 : 72} /* + the 2x frame inset (4 px a side) = 80 = the 20 px frame at 4x */ />
        <HpBar c={mine} width={compact ? 44 : 72} />
        <span className="hpn">{s.hp.cur}/{s.hp.max}</span>
      </button>
      <SpellSlots c={mine} />
      {hb.down ? (
        <div className="col" style={{ gap: 6 }}>
          <span className="ttl">{t('pl.down', { ok: hb.down.ok, fail: hb.down.fail })}</span>
          <button className="btn gold" disabled={!hb.myTurn || curtain} onClick={() => send({ type: 'deathSave', char: mine.id })}>{t('pl.deathSave')}</button>
        </div>
      ) : (
        <div className="col grow barmain" style={{ gap: 6 }}>
          <div className="row wrap bartabs" style={{ gap: 4 }} role="tablist" aria-label={t('pl.bar')}>
            {TABS.map(x => {
              const gem = x !== 'custom' && x !== 'cantrip';
              const lit = !gem || !eco || eco[x]; // out of combat nothing is spent
              return (
                <button key={x} role="tab" aria-selected={tab === x} className={`bartab ${tab === x ? 'on' : ''}`} onClick={() => (tab !== x && cue('ui.click'), setTab(x))}
                  title={x === 'custom' ? t('pl.tabCustomTip') : `${t(`pl.tab.${x}`)}${lit ? '' : ` ${t('pl.spent')}`}`}
                  {...(x === 'custom' ? { onDragOver: accept, onDrop: (ev: DragEvent) => { ev.preventDefault(); const d = dragOf(ev); if (d) commit(add(bar, d.id)); } } : {})}>
                  {gem && <img className="gem" src={`/assets/ui/1x/pip_${x}${lit ? '' : '_off'}.png`} alt="" draggable={false} />}
                  {t(`pl.tab.${x}`)}
                </button>
              );
            })}
          </div>
          {eco && !compact && (
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="dim">{t('pl.ftLeft', { ft: Math.max(0, moveSpeed(mine) - eco.moved) })}</span>
              {hb.slots.map(sl => <span key={sl.level} className="dim">{t('pl.slotLevel', { level: sl.level })} {'◆'.repeat(sl.left)}{'◇'.repeat(Math.max(0, sl.max - sl.left))}</span>)}
              {!hb.myTurn && <span className="dim">{t('pl.notYourTurn')}</span>}
            </div>
          )}
          {curtain && <span className="ttl barwait" role="status">{t('pl.curtainWait')}</span>}
          <div className="icongrid" role="tabpanel" aria-label={t(`pl.tab.${tab}`)}>
            {slots.map((e, i) => {
              const k = i < cols ? <span className="k">{(i + 1) % 10}</span> : null; // the first row: keys 1-9, 0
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
                  onContextMenu={ev => ev.preventDefault()} // removing is drag-off only: a stray right-click must not lose a slot
                  onMouseEnter={() => setTip(e)} onMouseLeave={() => setTip(x => (x === e ? null : x))}
                  onPointerUp={ev => {
                    // touch: the first tap shows the tooltip, the second uses it; mouse: a click uses it
                    if (ev.pointerType === 'touch' && tip?.id !== e.id) return setTip(e);
                    setTip(null);
                    if (e.disabled) return denied();
                    cue('ui.click');
                    aim === e.id ? onCancel() : pick(e);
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
      <div className="col barbtns" style={{ gap: 6, flex: 'none' }}>
        <button className="btn gold" disabled={gambitOff} onClick={() => setAskCreative(true)} title={t('pl.gambitTip')}>{gambitLabel}</button>
        <button className="btn" disabled={!state.combat || !hb.myTurn || curtain} onClick={() => send({ type: 'nextTurn' })} title={t('pl.endTurnTip')}>{t('pl.endTurn')}</button>
        {onInventory && <button className="btn" data-fx="inventory" onClick={onInventory} title={t('pl.inventoryTip')}>{t('pl.inventory')}</button>}
        {onClose && <button className="btn" onClick={onClose} title={t('dm.barCloseTip')}>{t('ui.close')}</button>}
      </div>
      {askCreative && (
        <form className="win col" style={{ position: 'absolute', bottom: '100%', right: 0, marginBottom: hidden ? 44 : 10, width: 320 }} onSubmit={e => {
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
      {throwing && (
        <div className="win col throwmenu" role="menu" aria-label={t('hb.throw.pick')}>
          <span className="ttl">{t('hb.throw.pick')}</span>
          {(hb.entries.find(x => x.id === throwing.id)?.options || []).map(o => (
            <button key={o.id} role="menuitem" className="row throwopt" onClick={() => (setThrowing(null), onPick(throwing, o))}>
              {(ic => <img src={ic.src} className={ic.big ? 'big' : ''} alt="" draggable={false} />)(throwIconFor(o))}
              <span className="grow">{throwName(o)}</span>
              <span className="dim">{t('hb.throw.range', { near: o.rangeFt, far: o.longFt })}</span>
              <span>{(d => `${d.expr} ${d.type ? typeName(d.type) : ''}`)(splitDamage(o.dmg))}</span>
            </button>
          ))}
          <button className="btn" onClick={() => setThrowing(null)}>{t('pl.cancel')}</button>
        </div>
      )}
      {picking && (
        <div className="win col throwmenu" role="menu" aria-label={nameOf(picking)}>
          <span className="ttl">{nameOf(picking)}</span>
          {(hb.entries.find(x => x.id === picking.id)?.picks || []).map(o => (
            <button key={o.id} role="menuitem" className="row throwopt" onClick={() => (setPicking(null), go(picking, undefined, { item: o.id }))}>
              <span className="grow">{o.nameMsg ? tm(o.nameMsg) : o.name}</span>
              {o.hint && <span className="dim">{tm(o.hint)}</span>}
            </button>
          ))}
          <button className="btn" onClick={() => setPicking(null)}>{t('pl.cancel')}</button>
        </div>
      )}
      {noting && (
        <form className="win col throwmenu castnote" aria-label={nameOf(noting.e)} onSubmit={ev => (ev.preventDefault(), sendNote())}>
          <span className="ttl">{nameOf(noting.e)}</span>
          <label className="col" style={{ gap: 4 }}>
            <span>{t(noting.ask)}</span>
            <input className="field" autoFocus maxLength={NOTE_MAX} value={note} onChange={ev => setNote(ev.target.value)}
              onKeyDown={ev => ev.key === 'Escape' && (ev.preventDefault(), ev.stopPropagation(), setNoting(null))} />
          </label>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn gold grow" disabled={!note.trim()}>{t('note.ok')}</button>
            <button type="button" className="btn" onClick={() => setNoting(null)}>{t('pl.cancel')}</button>
          </div>
        </form>
      )}
      {slotting && (
        <div className="win col throwmenu" role="menu" aria-label={t('pl.slotPick')}>
          <span className="ttl">{nameOf(slotting)}: {t(slotting.upcast?.length || slotting.ritual ? 'pl.slotPick' : 'pl.metaPick')}</span>
          {!!metas.length && (
            <div className="col" role="group" aria-label={t('pl.meta', { n: pointsLeft(mine) })}>
              <span className="dim">{t('pl.meta', { n: pointsLeft(mine) })}</span>
              {metas.map(o => (
                <button key={o.id} role="menuitemcheckbox" aria-checked={meta.includes(o.id)} className={`row throwopt meta ${meta.includes(o.id) ? 'on' : ''}`} disabled={!!o.why}
                  title={o.why ? t(`pl.meta.${o.why}`) : t(`meta.${o.id}.text`)} onClick={() => setMeta(m => toggleMeta(m, o.id, metas, pointsLeft(mine)))}>
                  <span>{meta.includes(o.id) ? '◆' : '◇'}</span>
                  <span className="grow">{t(`meta.${o.id}`)}</span>
                  <span className="dim">{o.why ? t(`pl.meta.${o.why}`) : t('pl.metaCost', { n: o.cost })}</span>
                </button>
              ))}
            </div>
          )}
          {(slotting.upcast || (slotting.disabled ? [] : [slotting.slot || 0])).map(l => (
            <button key={l} role="menuitem" className="row throwopt" disabled={!metaSlotOk(mine, slotting, meta, l)} onClick={() => cast(slotting, l ? { slot: l } : {})}>
              <span className="grow">{l ? t('pl.slotOpt', { lvl: l }) : t('pl.metaCast')}</span>
              {!!l && <span className="dim">{t('pl.slotLeft', { left: hb.slots.find(x => x.level === l)?.left ?? 0 })}</span>}
            </button>
          ))}
          {slotting.ritual && !state.combat && (
            <button role="menuitem" className="row throwopt" onClick={() => cast(slotting, { ritual: true })}>
              <span className="grow">{t('pl.ritual')}</span>
            </button>
          )}
          <button className="btn" onClick={() => setSlotting(null)}>{t('pl.cancel')}</button>
        </div>
      )}
      {readying && <ReadyForm state={state} c={mine} entries={hb.entries} onDone={() => setReadying(false)} />}
      {mine.ask && <ReactionAsk c={mine} />}
      <HotkeyBar row={slots.slice(0, cols)} onPick={pick} />
    </div>
  );
}

export const uiHave = new Set(Object.keys((uiElements as { elements: Record<string, unknown> }).elements));
/** A small stat symbol from our pixel kit, or nothing while it isn't drawn yet. */
const Sym = ({ id }: { id: string }) => (uiHave.has(id) ? <img className="sym" src={`/assets/ui/1x/${id}.png`} alt="" /> : null);
const typeName = (ty: string) => (s => (s === `dmg.${ty}` ? ty : s))(t(`dmg.${ty}`));

/** The BG3-like description window: name, category, damage range, dice, text, stats, cost. */
function Tooltip({ e }: { e: HotbarEntry }) {
  const cat = e.kind === 'weapon' ? t('tip.cat.weapon') : e.kind === 'spell' ? (e.innate ? t('tip.cat.innate') : e.slot ? t('tip.cat.spell', { level: e.slot }) : t('tip.cat.cantrip')) : t(`tip.cat.${e.kind}`);
  const dmg = e.damage ? splitDamage(e.damage) : undefined;
  const range = dmg && diceRange(dmg.expr);
  const pool = e.kind === 'spell' && !!SPELLS[entrySpell(e.id)]?.pool; // Sleep, Color Spray: a pool of hit points, not damage
  const stats: [string, string][] = [];
  if (e.rangeFt) stats.push(['icon_stat_range', e.rangeFt <= 5 ? t('tip.meleeFt', { ft: e.rangeFt }) : t('tip.rangeFt', { ft: e.rangeFt })]);
  if (e.hit !== undefined) stats.push(['icon_stat_attack', t('tip.toHit', { hit: e.hit })]);
  if (e.save) stats.push(['icon_stat_save', t('tip.save', { _ab: `ab.${e.save.ability}`, dc: e.save.dc })]);
  if (e.area) stats.push(['icon_stat_area', t('tip.area', { size: e.area.sizeFt, _shape: `shape.${e.area.shape}` })]);
  if (e.count && e.count > 1) stats.push(['', t('tip.targets', { count: e.count })]);
  if (e.uses) stats.push(['', t('tip.uses', { left: e.uses.left, max: e.uses.max })]);
  const text = e.textMsg ? tm(e.textMsg) : e.text;
  const why = e.disabledMsg ? tm(e.disabledMsg) : e.disabled;
  const ic = iconFor(e);
  return (
    <div className="win col tip">
      <img className={`tip-icon ${ic.big ? 'big' : ''}`} src={ic.src} alt="" />
      <b>{nameOf(e)}</b>
      <span className="tip-cat">{cat}</span>
      {range && <span className="tip-big">{t(dmg.type === 'healing' ? 'tip.healRange' : pool ? 'tip.poolRange' : 'tip.dmgRange', range)}</span>}
      {dmg && (
        <span className="row tip-row"><Sym id="icon_stat_dice" />{dmg.expr}{dmg.type && <><Sym id={`icon_dmg_${dmg.type}`} />{typeName(dmg.type)}</>}</span>
      )}
      {text && <span>{text}</span>}
      {stats.length > 0 && <span className="row wrap tip-row">{stats.map(([id, s]) => <span key={s} className="row" style={{ gap: 4 }}>{id && <Sym id={id} />}{s}</span>)}</span>}
      <span className="col tip-foot">
        <span className="row" style={{ gap: 6 }}>{e.cost !== 'free' && <img className="sym" src={`/assets/ui/1x/pip_${e.cost}.png`} alt="" />}{t(`tip.cost.${e.cost}`)}</span>
        {!!e.slot && <span className="row" style={{ gap: 6 }}><Sym id="icon_stat_slot" />{t('tip.slotCost', { level: e.slot })}</span>}
        {(e.conc || e.ritual) && <span className="dim">{[e.conc && t('tip.conc'), e.ritual && t('tip.ritual')].filter(Boolean).join(' · ')}</span>}
        {why && <span style={{ color: '#ff9a8a' }}>{why}</span>}
      </span>
    </div>
  );
}

/** Ready (an action): what to ready (a weapon attack, a spell cast with an action, a common action) and what sets it
 *  off; sent as the `ready` action. A thing to throw is picked on the map, so Throw is left out here. */
function ReadyForm({ state, c, entries, onDone }: { state: GameState; c: Character; entries: HotbarEntry[]; onDone: () => void }) {
  const list = entries.filter(e => readiable(e) && !e.options && !e.disabled);
  const [action, setAction] = useState(list[0]?.id || '');
  const [trigger, setTrigger] = useState<(typeof READY_TRIGGERS)[number]>('reach');
  const me = tokenOfChar(state, c.id);
  const others = Object.values(state.scenes[state.activeScene]?.tokens || {}).filter(o => o.id !== me?.id && o.charId && !o.prop);
  const [who, setWho] = useState(others[0]?.id || '');
  const [text, setText] = useState('');
  const spell = action.startsWith('spell:');
  const ok = !!action && (trigger !== 'acts' || !!who) && (trigger !== 'other' || !!text.trim());
  const submit = () => {
    if (!ok) return;
    onDone();
    void send({ type: 'ready', char: c.id, action, trigger, ...(trigger === 'acts' ? { who } : {}), ...(trigger === 'other' ? { text: text.trim().slice(0, 200) } : {}) });
  };
  return (
    <form className="win col throwmenu readyform" aria-label={t('pl.ready.title')} onSubmit={ev => (ev.preventDefault(), submit())}
      onKeyDown={ev => ev.key === 'Escape' && (ev.preventDefault(), ev.stopPropagation(), onDone())}>
      <span className="ttl">{t('pl.ready.title')}</span>
      <label className="col" style={{ gap: 4 }}>
        <span className="dim">{t('pl.ready.what')}</span>
        <select className="field" autoFocus value={action} onChange={ev => setAction(ev.target.value)}>
          {list.map(e => <option key={e.id} value={e.id}>{nameOf(e)}</option>)}
        </select>
      </label>
      <label className="col" style={{ gap: 4 }}>
        <span className="dim">{t('pl.ready.when')}</span>
        <select className="field" value={trigger} onChange={ev => setTrigger(ev.target.value as typeof trigger)}>
          {READY_TRIGGERS.map(x => <option key={x} value={x}>{t(`pl.ready.trig.${x}`)}</option>)}
        </select>
      </label>
      {trigger === 'acts' && (
        <label className="col" style={{ gap: 4 }}>
          <span className="dim">{t('pl.ready.who')}</span>
          <select className="field" value={who} onChange={ev => setWho(ev.target.value)}>
            {others.map(o => <option key={o.id} value={o.id}>{charOfToken(state, o.id)?.sheet.name || o.name || '?'}</option>)}
          </select>
        </label>
      )}
      {trigger === 'other' && (
        <label className="col" style={{ gap: 4 }}>
          <span className="dim">{t('pl.ready.text')}</span>
          <input className="field" maxLength={200} value={text} onChange={ev => setText(ev.target.value)} />
        </label>
      )}
      {spell && <span className="dim">{t('pl.ready.spellNote')}</span>}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn gold grow" disabled={!ok}>{t('pl.ready.ok')}</button>
        <button type="button" className="btn" onClick={onDone}>{t('pl.cancel')}</button>
      </div>
    </form>
  );
}

/** "Use Shield?": the engine offers a reaction (Character.ask); the answer goes back as `react`. */
function ReactionAsk({ c }: { c: Character }) {
  const a = c.ask!;
  const answer = (use: boolean) => void send({ type: 'react', char: c.id, use });
  const title = t(a.ready ? 'hb.ready' : a.feature ? `hb.${a.feature}` : `sp.${a.spell}`); // a readied action, a class feature or a spell
  const ask = a.ready ? 'pl.react.ready' : a.oa ? 'pl.react.opportunity' : a.feature ? 'pl.react.feature' : a.missile ? 'pl.react.missile' : a.spell === 'shield' ? 'pl.react.shield' : a.spell === 'counterspell' ? 'pl.react.counter' : 'pl.react.rebuke';
  return (
    <div className="win col throwmenu" role="alertdialog" aria-label={title}>
      <span className="ttl">{title}</span>
      <span>{t(ask, { name: a.byName, total: a.total ?? 0, ac: a.ac ?? 0, feat: title })}</span>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn gold grow" autoFocus onClick={() => answer(true)}>{t(a.ready ? 'pl.reactReady' : a.oa ? 'pl.reactAttack' : a.feature ? 'pl.reactFeature' : 'pl.reactUse')}</button>
        <button className="btn" onClick={() => answer(false)}>{t('pl.reactSkip')}</button>
      </div>
    </div>
  );
}

/** Number keys 1-9 and 0 pick the first row's slots by position; Esc is handled by the map (cancels aiming). */
function HotkeyBar({ row, onPick }: { row: (HotbarEntry | undefined)[]; onPick: (e: HotbarEntry) => void }) {
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest('input, textarea, select') || !/^[0-9]$/.test(ev.key)) return;
      const e = row[(Number(ev.key) + 9) % 10];
      if (e?.disabled) denied();
      else if (e) onPick(e);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [row, onPick]);
  return null;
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
