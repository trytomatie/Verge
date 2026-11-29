// The player's screen: the map fills the screen; on top the turn order and under it the status bar
// (name, HP, conditions); at the bottom the BG3-like bar: portrait with HP, tabs (Custom, Actions, Bonus,
// Free, Reactions; the economy gems on theirs) over a fixed 3 x 10 slot grid, Custom arranged by drag & drop; the log is a tab on the right that opens on hover; the
// sheet (C) and the inventory (I) are drawers; the options menu (Esc) sits top right.
import { useEffect, useRef, useState } from 'react';
import { ActionBar, uiHave, useAim } from './bar.tsx';
import { heldBy, holderOf, turnInfo } from '../../../shared/hotbar.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { FontPicker } from '../fonts.tsx';
import { SoundPicker } from '../sfx.tsx';
import { AudioSettings, EmoteWheel } from '../audio/ui.tsx';
import { MapView } from '../map/MapView.tsx';
import { onEvent, type Me } from '../net.ts';
import { doorItems, doorTitle, playerTokenItems, TokenMenu, type DoorMenuAt, type MenuAt } from '../tokenmenu.tsx';
import { PlayerJournal } from '../journal/Journal.tsx';
import { DrawPalette } from '../draw/DrawPalette.tsx';
import { useDrawTool } from '../draw/tool.ts';
import { HandoutList, HandoutWindow, useHandoutPopup } from '../handouts/Handouts.tsx';
import { PendingReward, RewardWindow, useRewardPopup } from '../rewards/Rewards.tsx';
import { RollInit } from './RollInit.tsx';
import { LogPanel } from './logpanel.tsx';
import { GambitStatus } from './gambit.tsx';
import { Conversation } from './talk.tsx';
import { AiPresenceBadge } from '../aipresence.tsx';
import { CreateWizard } from '../create/Create.tsx';
import { LevelUp } from '../create/LevelUp.tsx';
import { PrepareHost } from './ClassWindow.tsx';
import { TradeLayer } from '../shop/Trade.tsx';
import { charOfToken, CharCard, condName, currentTokenId, HpBar, Inventory, LangPicker, LogList, Portrait, send, toast, Toasts, tokenOfChar, TurnStrip } from '../ui.tsx';
import { AdvSwitch, DieButton, UiIcon } from '../toggle.tsx';
import { TimeAnnounce, TimePlaque } from '../time.tsx';
import { CalendarClock } from '../clock.tsx';
import { clockShown } from '../../../shared/time.ts';
import { acOf } from '../../../shared/spells.ts';
import { condIcon } from '../icons.ts';
import { noSend, ReplayBar, ReplayOffer, useReplay } from '../replay/Replay.tsx';
import { SceneReadyCard } from '../sceneready.tsx';
import { RestCard } from '../restcard.tsx';
import { usePanelSound } from '../audio/ui.tsx';
import { LookHost } from '../LookDialog.tsx';
import { GainFx } from '../uifx/fx.tsx';
import { pickablePcs } from '../../../shared/lobby.ts';

export function PlayerView({ state, me }: { state: GameState; me: Me }) {
  // the PCs this player plays: their own and, during a fight, battle extras (Combat.extra). `mine` is the one
  // the screen shows and acts with: a PC asked for a reaction, else one picked this turn, else the one whose
  // turn it is, else the last pick, else their own.
  const held = heldBy(state, me.id).filter(c => c.kind === 'pc' || !!c.owner); // summons and dominated creatures too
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
  usePanelSound(sheetOpen, invOpen, optsOpen, diceOpen); // a soft open / close sound
  const [emoteOpen, setEmoteOpen] = useState(false); // the emote wheel (E)
  const [talkTo, setTalkTo] = useState<{ id: Id; name: string } | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null); // the token right-click menu
  const [doorMenu, setDoorMenu] = useState<DoorMenuAt | null>(null); // the door right-click menu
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
  const rp = useReplay(state, me); // watching a past fight: the map shows it instead of the table
  // the DM ended my turn (Next turn on it): say so, it isn't silent
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => onEvent(e => {
    const c = e.type === 'turn' && e.ended ? charOfToken(stateRef.current, e.ended) : undefined;
    if (c && holderOf(stateRef.current, c) === me.id) toast(t('pl.turnEndedByDm'));
  }), [me.id]);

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
      {!rp.view && (state.settings.prep || !state.scenes[state.activeScene]) ? (
        <div className="curtain"><span className="win ttl">{t('pl.preparing')}</span></div>
      ) : (
        <MapView state={rp.view || state} me={me} myToken={rp.view ? undefined : myToken?.id} send={rp.view ? noSend : send} selected={selected} onSelect={setSelected}
          subscribe={rp.view ? rp.subscribe : undefined}
          aim={rp.view ? null : aim} onAim={onAim} hint={hint} onTokenMenu={(token, x, y) => !rp.view && setMenu({ token, x, y })} onGroundMenu={() => (setSelected(null), ds.setTool(null))}
          onDoorMenu={(door, x, y) => setDoorMenu({ door, x, y })} draw={drawOpen ? ds.draw : null} />
      )}
      {doorMenu && <TokenMenu key={`${doorMenu.door}:${doorMenu.x}:${doorMenu.y}`} at={doorMenu} title={doorTitle(state, doorMenu.door)} onClose={() => setDoorMenu(null)} items={doorItems(state, doorMenu.door, false)} />}
      {menu && (
        <TokenMenu key={`${menu.token}:${menu.x}:${menu.y}`} at={menu} title={charOfToken(state, menu.token)?.sheet.name || state.scenes[state.activeScene]?.tokens[menu.token]?.name || ''} onClose={() => setMenu(null)}
          items={playerTokenItems(state, menu.token, mine, { look: () => setSelected(menu.token), sheet: () => setSheetOpen(true), inventory: () => setInvOpen(true), after: afterUse })} />
      )}

      <AiPresenceBadge state={state} framed />
      <TimeAnnounce time={state.time} />
      <CalendarClock state={state} where="player" />
      <LookHost state={state} />
      {/* .hud-top: the narration banner goes under it (map/stage.ts); the shop / loot prompt sits in it */}
      <div className="col hud-top" style={{ position: 'absolute', left: '50%', top: 8, transform: 'translateX(-50%)', alignItems: 'center', gap: 6 }}>
        {!clockShown(state) && <TimePlaque time={state.time} />}
        {state.combat && <div className="win" style={{ padding: '5px 10px' }}><TurnStrip state={state} size={34} onPick={setSelected} /></div>}
        {rp.fight ? <ReplayBar rp={rp} /> : <StatusBar state={state} c={charOfToken(state, currentTokenId(state)) || mine} onClick={() => setSheetOpen(o => !o)} />}
        <ReplayOffer state={state} rp={rp} />
        {me.id && <SceneReadyCard state={state} me={me.id} />}
        {me.id && <RestCard state={state} me={me.id} />}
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
      <button className="btn drawbtn" disabled={!!state.settings.prep} onClick={() => (drawOpen ? closeDraw() : (setDrawOpen(true), setDiceOpen(false), ds.setTool(ds.tool || 'pen')))} title={t('draw.btnTip')} aria-expanded={drawOpen}>{t('draw.btn')}</button>
      {drawOpen && !state.settings.prep && <DrawPalette state={state} dm={false} ds={ds} onClose={closeDraw} />}
      {myToken && <button className="btn emotebtn" disabled={!!state.settings.prep} onClick={() => setEmoteOpen(o => !o)} title={t('emote.btnTip')} aria-expanded={emoteOpen}>{t('emote.btn')}</button>}
      {emoteOpen && myToken && <EmoteWheel onPick={e => send({ type: 'emote', token: myToken.id, emote: e })} onClose={() => setEmoteOpen(false)} />}
      {diceOpen && <DiceTray onClose={() => setDiceOpen(false)} />}
      {optsOpen && (
        <div className="win col" style={{ position: 'absolute', right: 8, top: 52, width: 240, zIndex: 7, gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.options')}</span><button className="icon-btn" onClick={() => setOptsOpen(false)}>{t('pl.closeEsc')}</button></div>
          <LangPicker />
          <FontPicker />
          <SoundPicker />
          <AudioSettings />
          {!!state.fightList?.length && !state.combat && <button className="btn" onClick={() => (setOptsOpen(false), rp.open(state.fightList!.at(-1)!.id))}>{t('replay.last')}</button>}
          <button className="btn" onClick={() => (setOptsOpen(false), setHandoutsOpen(true))}>{t('ho.title')} ({state.handouts?.length || 0})</button>
          <button className="btn" onClick={() => (setOptsOpen(false), send({ type: 'release' }))}>{t('pl.switch')}</button>
        </div>
      )}
      {selected && selected !== myToken?.id && charOfToken(state, selected) && (
        <div className="win col scroll lookpanel" style={{ position: 'absolute', right: 106, top: 52, width: 260, maxHeight: 'calc(100vh - 60px - var(--bar-h, 188px))', zIndex: 4 }}> {/* left of the Dice / Draw / Emote column, above the action bar */}
          <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('pl.look')}</span><button className="icon-btn" onClick={() => setSelected(null)} aria-label={t('ui.close')}>✕</button></div>
          <CharCard state={state} c={charOfToken(state, selected)!} readOnly />
        </div>
      )}

      {handoutsOpen && <HandoutList state={state} onOpen={id => ho.open(id)} onClose={() => setHandoutsOpen(false)} />}
      {ho.handout && <HandoutWindow h={ho.handout} onClose={() => ho.open(null)} />}
      {rw.reward ? <RewardWindow r={rw.reward} state={state} onClose={() => rw.open(null)} /> : <PendingReward pending={rw.pending} onOpen={rw.open} />}
      <Conversation state={state} mine={mine} talkTo={talkTo} onClose={() => setTalkTo(null)} />
      <RollInit state={state} charId={initFor?.id} />
      <TradeLayer state={state} me={mine} slot={promptSlot} />
      {/* the bar is away while watching a past fight */}
      {!rp.fight && <ActionBar key={mine.id} state={state} mine={mine} aim={aim?.entry.id} onPick={startAim} onCancel={() => setAim(null)} onSheet={() => setSheetOpen(o => !o)} onInventory={() => setInvOpen(o => !o)} />}

      <LogPanel open={chatOpen} onClose={() => setChatOpen(false)}>
        <LogList entries={state.log.slice(-60)} />
        <SayBox />
      </LogPanel>
      {!!mine.levelUps && !sheetOpen && !levelOpen && <button className="btn gold cc-levelbtn" style={{ position: 'absolute', left: 8, top: 8, zIndex: 4 }} onClick={() => setLevelOpen(true)}>{t('lv.pending')}</button>}
      {levelOpen && mine.levelUps ? <LevelUp c={mine} onClose={() => setLevelOpen(false)} /> : null}
      <PrepareHost state={state} />
      <GambitStatus state={state} held={held.map(c => c.id)} />
      <GainFx c={mine} />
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
      {(!enemy || (hp.max > 0 && state.settings.enemyHp !== 'bar')) && <span className="dim">{enemy && state.settings.enemyHp !== 'full' ? `${hp.cur}%` : `${hp.cur}/${hp.max}`}</span>}
      {c.conditions.map(x => {
        const id = condIcon(x); // 'concentrating:Hex' -> icon_cond_concentrating
        return uiHave.has(id)
          ? <img key={x} className="cond" src={`/assets/ui/1x/${id}.png`} alt={condName(x)} title={condName(x)} />
          : <span key={x} className="pip" style={{ background: '#5a3a8a' }}>{condName(x)}</span>;
      })}
      {state.combat && !enemy && c.sheet.ac > 0 && <span className="dim">{t('pl.ac', { ac: acOf(c) })}</span>}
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

function Claim({ state, me }: { state: GameState; me?: Id }) {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const [creating, setCreating] = useState(false);
  return (
    <div className="row" style={{ height: '100%', justifyContent: 'center', padding: 16 }}>
      <div className="win col" style={{ width: 'min(520px, 100%)', gap: 10 }}>
        <span className="ttl" style={{ fontSize: 15 }}>{t('pl.pick')}</span>
        {/* nothing to pick and no permission to make one: the DM sees a notice (shared/lobby.ts stuckPlayers) */}
        {!state.settings.allowCreate && !pickablePcs(state).length && (
          <div className="col no-pcs" role="status" style={{ gap: 4 }}>
            <b>{t('pl.noPcs')}</b>
            <span className="dim">{t('pl.noPcsHint')}</span>
          </div>
        )}
        {pcs.map(c => (
          <button key={c.id} className="row chip" disabled={!!c.player && (c.kept || !!state.players[c.player]?.online)} onClick={() => send({ type: 'claim', char: c.id })} style={{ textAlign: 'left', padding: 6 }}>
            <Portrait c={c} size={40} />
            <div className="col grow" style={{ gap: 1 }}><b>{c.sheet.name}</b><span className="dim">{[c.sheet.race, c.sheet.cls].filter(Boolean).join(' ')}</span></div>
            {c.player && <span className="dim">{state.players[c.player]?.online || c.kept ? t('pl.playedBy', { name: String(state.players[c.player]?.name) }) : t('pl.takeOver', { name: String(state.players[c.player]?.name) })}</span>}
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
