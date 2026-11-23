// The player's screen: the map fills the screen; on top the turn order and under it the status bar
// (name, HP, conditions); at the bottom the BG3-like bar: portrait with HP, tabs (Custom, Actions, Bonus,
// Free, Reactions; the economy gems on theirs) over a fixed 3 x 10 slot grid, Custom arranged by drag & drop; the log is a tab on the right that opens on hover; the
// sheet (C) and the inventory (I) are drawers; the options menu (Esc) sits top right.
import { useEffect, useRef, useState } from 'react';
import { ActionBar, uiHave, useAim } from './bar.tsx';
import { heldBy, turnInfo } from '../../../shared/hotbar.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { FontPicker } from '../fonts.tsx';
import { SoundPicker } from '../sfx.tsx';
import { AudioSettings, EmoteWheel } from '../audio/ui.tsx';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { playerTokenItems, TokenMenu, type MenuAt } from '../tokenmenu.tsx';
import { PlayerJournal } from '../journal/Journal.tsx';
import { DrawPalette } from '../draw/DrawPalette.tsx';
import { useDrawTool } from '../draw/tool.ts';
import { HandoutList, HandoutWindow, useHandoutPopup } from '../handouts/Handouts.tsx';
import { PendingReward, RewardWindow, useRewardPopup } from '../rewards/Rewards.tsx';
import { RollInit } from './RollInit.tsx';
import { GambitStatus } from './gambit.tsx';
import { AiPresenceBadge } from '../aipresence.tsx';
import { CreateWizard } from '../create/Create.tsx';
import { LevelUp } from '../create/LevelUp.tsx';
import { TradeLayer } from '../shop/Trade.tsx';
import { charOfToken, CharCard, condName, currentTokenId, HpBar, Inventory, LangPicker, LogList, Portrait, send, skillLabel, Toasts, tokenOfChar, TurnStrip } from '../ui.tsx';
import { AdvSwitch, DieButton, UiIcon } from '../toggle.tsx';
import { condIcon } from '../icons.ts';

export function PlayerView({ state, me }: { state: GameState; me: Me }) {
  // the PCs this player plays: their own and, during a fight, battle extras (Combat.extra). `mine` is the one
  // the screen shows and acts with: a PC asked for a reaction, else one picked this turn, else the one whose
  // turn it is, else the last pick, else their own.
  const held = heldBy(state, me.id).filter(c => c.kind === 'pc');
  const [pick, setPick] = useState<{ id: Id; stamp: number } | null>(null);
  const { charId: turnId, stamp } = turnInfo(state);
  const picked = held.find(c => c.id === pick?.id);
  const mine = held.find(c => c.ask) || (pick?.stamp === stamp ? picked : undefined) || held.find(c => c.id === turnId) || picked || held[0];
  const initFor = held.find(c => { const tk = tokenOfChar(state, c.id); return !!tk && !!state.combat?.order.some(o => o.tokenId === tk.id && o.waiting); });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [levelOpen, setLevelOpen] = useState(false); // the level-up screen (a level granted by the DM)
  const [selected, setSelected] = useState<Id | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [invOpen, setInvOpen] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [diceOpen, setDiceOpen] = useState(false);
  const [emoteOpen, setEmoteOpen] = useState(false); // the emote wheel (E)
  const [talkTo, setTalkTo] = useState<{ id: Id; name: string } | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null); // the token right-click menu
  const [promptSlot, setPromptSlot] = useState<HTMLDivElement | null>(null); // shop / loot buttons under the plaque
  const ds = useDrawTool(); // drawing on the map: the Draw button opens the palette
  const [drawOpen, setDrawOpen] = useState(false);
  const drawRef = useRef(false);
  drawRef.current = drawOpen;
  const closeDraw = () => (setDrawOpen(false), ds.setTool(null));
  const ho = useHandoutPopup(state); // a handout the DM just showed pops up
  const [handoutsOpen, setHandoutsOpen] = useState(false);
  const rw = useRewardPopup(state); // a reward the DM or the AI just granted pops up
  const afterUse: NonNullable<Parameters<typeof useAim>[2]> = (e, res) => {
    // Talk: the engine noted who we address; now let the player say it
    const d = res.data as { talkTo?: Id; name?: string } | undefined;
    if (res.ok && e.id === 'act:talk' && d?.talkTo) {
      setTalkTo({ id: d.talkTo, name: d.name || '' }); // opens the Talk popup
    }
  };
  const { aim, setAim, start: startAim, onAim, hint } = useAim(state, mine?.id, afterUse);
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
      if ((e.key === 'e' || e.key === 'E') && !e.ctrlKey && !e.metaKey && !e.altKey) setEmoteOpen(o => !o);
      // Esc: the map cancels aiming first; otherwise it closes the open drawers, or opens the options
      if (e.key === 'Escape' && !aimRef.current) {
        if (drawRef.current) (setDrawOpen(false), ds.setTool(null));
        else if (panelsRef.current) (setSheetOpen(false), setInvOpen(false), setOptsOpen(false));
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

  if (!mine) return <Claim state={state} me={me.id} />;

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      {state.settings.prep || !state.scenes[state.activeScene] ? (
        <div className="curtain"><span className="win ttl">{t('pl.preparing')}</span></div>
      ) : (
        <MapView state={state} me={me} myToken={myToken?.id} send={send} selected={selected} onSelect={setSelected}
          aim={aim} onAim={onAim} hint={hint} onTokenMenu={(token, x, y) => setMenu({ token, x, y })} onGroundMenu={() => (setSelected(null), ds.setTool(null))}
          draw={drawOpen ? ds.draw : null} />
      )}
      {menu && (
        <TokenMenu key={`${menu.token}:${menu.x}:${menu.y}`} at={menu} title={charOfToken(state, menu.token)?.sheet.name || ''} onClose={() => setMenu(null)}
          items={playerTokenItems(state, menu.token, mine, { look: () => setSelected(menu.token), sheet: () => setSheetOpen(true), inventory: () => setInvOpen(true), after: afterUse })} />
      )}

      <AiPresenceBadge state={state} framed />
      {/* .hud-top: the narration banner goes under it (map/stage.ts); the shop / loot prompt sits in it */}
      <div className="col hud-top" style={{ position: 'absolute', left: '50%', top: 8, transform: 'translateX(-50%)', alignItems: 'center', gap: 6 }}>
        {state.combat && <div className="win" style={{ padding: '5px 10px' }}><TurnStrip state={state} size={34} onPick={setSelected} /></div>}
        <StatusBar state={state} c={charOfToken(state, currentTokenId(state)) || mine} onClick={() => setSheetOpen(o => !o)} />
        {held.length > 1 && <PcSwitch state={state} held={held} active={mine.id} onPick={id => setPick({ id, stamp })} />}
        <div ref={setPromptSlot} />
      </div>

      {sheetOpen && (
        <div className="win col scroll" style={{ position: 'absolute', left: 8, top: 8, bottom: 150, width: 'min(340px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.character')}</span><button className="icon-btn" onClick={() => setSheetOpen(false)}>{t('pl.closeC')}</button></div>
          {!!mine.levelUps && <button className="btn gold cc-levelbtn" onClick={() => setLevelOpen(true)}>{t('lv.btn')}</button>}
          <CharCard state={state} c={mine} />
        </div>
      )}
      {invOpen && (
        <div className="win col scroll" aria-label={t('pl.inventory')} style={{ position: 'absolute', left: sheetOpen ? 356 : 8, top: 8, bottom: 150, width: 'min(580px, calc(100vw - 16px))', zIndex: 5 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.inventory')}</span><button className="icon-btn" onClick={() => setInvOpen(false)}>{t('pl.closeI')}</button></div>
          <Inventory state={state} c={mine} doll />
        </div>
      )}
      <PlayerJournal state={state} me={me} />
      <button className="btn optbtn" onClick={() => setOptsOpen(o => !o)} title={t('pl.optionsTip')} aria-expanded={optsOpen}>{t('pl.menu')}</button>
      <button className="btn dicebtn" onClick={() => (setDiceOpen(o => !o), closeDraw())} title={t('pl.diceTip')} aria-expanded={diceOpen}><UiIcon id="icon_dice_cup" />{t('pl.dice')}</button>
      <button className="btn drawbtn" onClick={() => (drawOpen ? closeDraw() : (setDrawOpen(true), setDiceOpen(false), ds.setTool(ds.tool || 'pen')))} title={t('draw.btnTip')} aria-expanded={drawOpen}>{t('draw.btn')}</button>
      {drawOpen && <DrawPalette state={state} dm={false} ds={ds} onClose={closeDraw} />}
      {myToken && <button className="btn emotebtn" onClick={() => setEmoteOpen(o => !o)} title={t('emote.btnTip')} aria-expanded={emoteOpen}>{t('emote.btn')}</button>}
      {emoteOpen && myToken && <EmoteWheel onPick={e => send({ type: 'emote', token: myToken.id, emote: e })} onClose={() => setEmoteOpen(false)} />}
      {diceOpen && <DiceTray onClose={() => setDiceOpen(false)} />}
      {optsOpen && (
        <div className="win col" style={{ position: 'absolute', right: 8, top: 52, width: 240, zIndex: 7, gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.options')}</span><button className="icon-btn" onClick={() => setOptsOpen(false)}>{t('pl.closeEsc')}</button></div>
          <LangPicker />
          <FontPicker />
          <SoundPicker />
          <AudioSettings />
          <button className="btn" onClick={() => (setOptsOpen(false), setHandoutsOpen(true))}>{t('ho.title')} ({state.handouts?.length || 0})</button>
          <button className="btn" onClick={() => (setOptsOpen(false), send({ type: 'release' }))}>{t('pl.switch')}</button>
        </div>
      )}
      {selected && selected !== myToken?.id && charOfToken(state, selected) && (
        <div className="win col scroll" style={{ position: 'absolute', right: 8, top: 52, width: 260, maxHeight: 'calc(100vh - 210px)', zIndex: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.look')}</span><button className="icon-btn" onClick={() => setSelected(null)} aria-label={t('ui.close')}>✕</button></div>
          <CharCard state={state} c={charOfToken(state, selected)!} readOnly />
        </div>
      )}

      {handoutsOpen && <HandoutList state={state} onOpen={id => ho.open(id)} onClose={() => setHandoutsOpen(false)} />}
      {ho.handout && <HandoutWindow h={ho.handout} onClose={() => ho.open(null)} />}
      {rw.reward ? <RewardWindow r={rw.reward} state={state} onClose={() => rw.open(null)} /> : <PendingReward pending={rw.pending} onOpen={rw.open} />}
      {state.talk && <TalkPanel state={state} mine={mine} />}
      {talkTo && <TalkPopup state={state} to={talkTo} onClose={() => setTalkTo(null)} />}
      <RollInit state={state} charId={initFor?.id} />
      <TradeLayer state={state} me={mine} slot={promptSlot} />
      <ActionBar key={mine.id} state={state} mine={mine} aim={aim?.entry.id} onPick={startAim} onCancel={() => setAim(null)} onSheet={() => setSheetOpen(o => !o)} onInventory={() => setInvOpen(o => !o)} />

      <div className={`logtab ${chatOpen ? 'open' : ''}`} onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && setChatOpen(false)}>
        <span className="win ttl logtab-handle">{t('dm.log')}</span>
        <div className="win col logtab-panel">
          <LogList entries={state.log.slice(-60)} />
          <SayBox />
        </div>
      </div>
      {!!mine.levelUps && !sheetOpen && !levelOpen && <button className="btn gold cc-levelbtn" style={{ position: 'absolute', left: 8, top: 8, zIndex: 4 }} onClick={() => setLevelOpen(true)}>{t('lv.pending')}</button>}
      {levelOpen && mine.levelUps ? <LevelUp c={mine} onClose={() => setLevelOpen(false)} /> : null}
      <GambitStatus state={state} held={held.map(c => c.id)} />
      <Toasts />
    </div>
  );
}


/** With battle extras: the PCs you play, to switch the bar, sheet and map to one; marks the one whose turn
 *  it is and one asked for a reaction. */
function PcSwitch({ state, held, active, onPick }: { state: GameState; held: Character[]; active: Id; onPick: (id: Id) => void }) {
  const turn = turnInfo(state).charId;
  return (
    <div className="win row pcswitch" role="group" aria-label={t('pl.yourPcs')}>
      {held.map(c => {
        const extra = !!state.combat?.extra?.[c.id];
        return (
          <button key={c.id} className={`pcswitch-pc ${c.id === active ? 'on' : ''}`} aria-pressed={c.id === active} onClick={() => onPick(c.id)}
            title={t(extra ? 'pl.extraTip' : 'pl.ownTip', { name: c.sheet.name })}>
            <Portrait c={c} size={32} on={c.id === active} />
            <span className="pcswitch-name">{c.sheet.name}</span>
            {c.ask ? <span className="pcswitch-tag ask">{t('pl.askNow')}</span> : c.id === turn ? <span className="pcswitch-tag">{t('pl.turnNow')}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Name, HP and conditions of the character whose turn it is (or yours); click opens your sheet. */
function StatusBar({ state, c, onClick }: { state: GameState; c: Character; onClick: () => void }) {
  const hp = c.sheet.hp;
  const enemy = c.kind === 'npc';
  return (
    <button className="win row statusbar" onClick={onClick} title={t('pl.sheetTip')}>
      <b>{c.sheet.name}</b>
      {hp.max > 0 && <HpBar c={c} width={110} />}
      {(!enemy || (hp.max > 0 && state.settings.enemyHp !== 'bar')) && <span className="dim">{enemy ? `${hp.cur}%` : `${hp.cur}/${hp.max}`}</span>}
      {c.conditions.map(x => {
        const id = condIcon(x); // 'concentrating:Hex' -> icon_cond_concentrating
        return uiHave.has(id)
          ? <img key={x} className="cond" src={`/assets/ui/1x/${id}.png`} alt={condName(x)} title={condName(x)} />
          : <span key={x} className="pip" style={{ background: '#5a3a8a' }}>{condName(x)}</span>;
      })}
      {state.combat && !enemy && c.sheet.ac > 0 && <span className="dim">{t('pl.ac', { ac: c.sheet.ac })}</span>}
    </button>
  );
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
      <div className="dicerow">
        {DICE.map(d => <DieButton key={d} d={d} count={n[d]} onClick={() => add(d, 1)} onContextMenu={e => (e.preventDefault(), add(d, -1))} title={t('pl.dieTip')} />)}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="chip" onClick={() => setMod(m => m - 1)} aria-label={t('pl.modMinus')}>−</button>
        <span className="dim" style={{ minWidth: 42, textAlign: 'center' }}>{mod >= 0 ? `+${mod}` : mod}</span>
        <button className="chip" onClick={() => setMod(m => m + 1)} aria-label={t('pl.modPlus')}>+</button>
        <span className="grow" />
        <AdvSwitch adv={adv} setAdv={setAdv} />
      </div>
      <div className="row" style={{ gap: 6 }}>
        <span className="dim grow">{expr || t('pl.pickDice')}</span>
        <button className="chip" onClick={() => (setN({}), setMod(0), setAdv(0))}>{t('pl.clear')}</button>
        <button className="btn gold" disabled={!expr || !DICE.some(d => n[d])} onClick={() => send({ type: 'roll', expr, adv: n[20] ? adv : 0 })}><UiIcon id="icon_dice_cup" />{t('pl.roll')}</button>
      </div>
    </div>
  );
}


/** The Talk action's popup: what you say to one creature (the AI DM answers as them). Enter sends, Esc cancels. */
function TalkPopup({ state, to, onClose }: { state: GameState; to: { id: Id; name: string }; onClose: () => void }) {
  const [text, setText] = useState('');
  const c = charOfToken(state, to.id);
  const submit = () => {
    const s = text.trim();
    if (s) send({ type: 'say', text: s, to: to.id });
    onClose();
  };
  return (
    <div className="talkpop-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="win col talkpop" role="dialog" aria-label={t('pl.talkTitle', { name: to.name })} onSubmit={e => (e.preventDefault(), submit())}>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          {c && <Portrait c={c} size={48} />}
          <span className="ttl grow">{t('pl.talkTitle', { name: to.name })}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <textarea autoFocus className="field" rows={3} maxLength={500} placeholder={t('pl.talkTo', { name: to.name })} value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation(); // typing must not trigger WASD / hotbar keys
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), submit());
          }} />
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
          <span className="dim grow">{t('pl.talkHint')}</span>
          <button type="button" className="chip" onClick={onClose}>{t('pl.cancel')}</button>
          <button className="btn gold" disabled={!text.trim()}>{t('pl.talkSend')}</button>
        </div>
      </form>
    </div>
  );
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

function Claim({ state, me }: { state: GameState; me?: Id }) {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const [creating, setCreating] = useState(false);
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
        {state.settings.allowCreate && <button className="btn gold" onClick={() => setCreating(true)}>{t('cc.new')}</button>}
        {creating && <CreateWizard state={state} me={me} onClose={() => setCreating(false)} />}
        <LangPicker />
        <Toasts />
      </div>
    </div>
  );
}
