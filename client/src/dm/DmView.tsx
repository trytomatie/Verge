// The DM's screen ("GM screen", wireframe B): initiative and the DM queue on the left,
// the map in the middle with the log, dice and narration under it, info cards on the right.
// Clicking anything (token, tracker row, log line, queue item, NPC) opens its card; cards can be pinned.
import { useEffect, useRef, useState } from 'react';
import { holderOf, turnInfo } from '../../../shared/hotbar.ts';
import { t, tm } from '../../../shared/i18n/index.ts';
import { ActionBar, useAim } from '../player/bar.tsx';
import type { Character, GameState, Id, LogEntry, QueueItem } from '../../../shared/types.ts';
import { FontPicker } from '../fonts.tsx';
import { MapView } from '../map/MapView.tsx';
import type { Me } from '../net.ts';
import { charOfToken, CharCard, condName, currentTokenId, Dice, dmNextTurn, HpBar, LangPicker, LogList, logText, Portrait, Section, send, Toasts, tokensOf } from '../ui.tsx';
import { ConnectAi } from './ConnectAi.tsx';
import { AiPlayers } from './AiPlayers.tsx';
import { AiPresenceBadge } from '../aipresence.tsx';
import { AiChat, AiLink } from './AiChat.tsx';
import { DmTrade } from '../shop/DmTrade.tsx';
import { Campaigns } from './Campaigns.tsx';
import { TableRules } from './TableRules.tsx';
import { JoinActions, JoinToast, LobbySettings, StuckCards, StuckNotice } from '../lobby/Lobby.tsx';
import { stuckPlayers } from '../../../shared/lobby.ts';
import { blankScene } from '../../../shared/scenes.ts';
import './flow.css';
import { CreatureButtons, NewCreatureButton } from './CreatureEditor.tsx';
import { bringParty, openSceneEditor, SceneEditorHost, switchToScene } from './SceneEditor.tsx';
import { KitEditorHost, openKitEditor } from './KitEditor.tsx';
import { GrantSpellHost } from './GrantSpell.tsx';
import { PrepareHost } from '../player/ClassWindow.tsx';
import { GiveItemHost } from './GiveItem.tsx';
import { TableInvite } from './TableInvite.tsx';
import { InviteButton, PrepControls, SavedBadge, StopTable, useDmSession } from './TableControls.tsx';
import { DmInventoryHost } from './DmInventory.tsx';
import { LookHost } from '../LookDialog.tsx';
import { AskDmHost, AskQueueCards, openAskCount } from './AskDm.tsx';
import { DockTabs, npcDrag, ToolsBar } from './ToolsBar.tsx';
import { DrawPalette } from '../draw/DrawPalette.tsx';
import { useDrawTool } from '../draw/tool.ts';
import { HandoutsPanel } from '../handouts/Handouts.tsx';
import { RewardPanel } from '../rewards/RewardPanel.tsx';
import { FightsPanel } from './FightsPanel.tsx';
import { FightDifficulty } from './DifficultyTag.tsx';
import { StreamPanel } from './StreamPanel.tsx';
import type { Brush } from '../map/api.ts';
import { SoundPicker } from '../sfx.tsx';
import { AudioSettings } from '../audio/ui.tsx';
import { StreamLink } from '../stream/StreamLink.tsx';
import { TimePicker } from './TimePicker.tsx';
import { TimeAnnounce, TimePlaque } from '../time.tsx';
import { CalendarClock } from '../clock.tsx';
import { clockShown } from '../../../shared/time.ts';
import { Toggle } from '../toggle.tsx';
import { SceneReadyDm } from '../sceneready.tsx';
import { RestDm } from '../restcard.tsx';
import { dmTokenItems, doorItems, doorTitle, TokenMenu, type DoorMenuAt, type MenuAt } from '../tokenmenu.tsx';
import { DmJournalButton } from '../journal/DmJournal.tsx';
import { JobCards, OPEN_REF, type JobRef } from './Jobs.tsx';
import { NoteTopics, Rulings } from './DmNotes.tsx';
import { HintsToggle, PaceReadout } from './AiExtras.tsx';
import { CreateWizard } from '../create/Create.tsx';
import { LevelUp } from '../create/LevelUp.tsx';
import { FightPicker, noSend, ReplayBar, useReplay, type Replay } from '../replay/Replay.tsx';
import { DM_TAB, GettingStarted, GettingStartedToggle } from './GettingStarted.tsx';
import { NotesBox } from './NotesBox.tsx';
import { WALK_SPEEDS, walkSpeedOf, type WalkSpeed as WalkSpeedKey } from '../../../shared/setup.ts';
import { loadObjectCatalog, OBJ_PREFIX, ObjectsTab } from './Objects.tsx';
import { PaintPacks, usePaintPacks } from './PaintPacks.tsx';
import { objectProp } from '../../../shared/objects.ts';
import './dmscreen.css';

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
  const [menu, setMenu] = useState<MenuAt | null>(null); // the token right-click menu
  const [doorMenu, setDoorMenu] = useState<DoorMenuAt | null>(null); // the door right-click menu
  // the action bar of the character the DM acts for: picked by clicking its token; in a fight it follows
  // the turn (however it advanced) to every combatant the DM runs: NPCs and PCs no online player has
  // (unclaimed, offline, or the AI's); an online player's turn closes it
  const [barId, setBarId] = useState<Id | null>(null);
  const { aim, setAim, start, onAim, hint } = useAim(state, barId || undefined);
  const barChar = barId ? state.characters[barId] : undefined;
  const pickBar = (id: Id | null) => (setAim(null), setBarId(id));
  // the dock on the map's bottom edge shows the action bar (Party) or the DM tools; a brush paints on the map
  const [dock, setDock] = useState<'party' | 'tools'>('party');
  const [brush, setBrush] = useState<Brush | null>(null);
  const [spawnHidden, setSpawnHidden] = useState(false);
  const ds = useDrawTool(); // the drawing tool (pen, shapes, measure...), armed from the tool slots
  const setDockMode = (m: 'party' | 'tools') => (setDock(m), m === 'party' && (setBrush(null), ds.setTool(null)));
  // a brush or drawing tool armed from the quick bar while the Party tab shows: the DM tools dock opens (brushes paint there)
  useEffect(() => void ((brush || ds.tool) && setDock(d => (d === 'party' ? 'tools' : d))), [brush, ds.tool]);
  const turn = turnInfo(state);
  const rp = useReplay(state, me); // watching a past fight: the map shows it instead of the table
  const rv = rp.view;
  useEffect(() => {
    if (!state.combat) return;
    const c = turn.charId ? state.characters[turn.charId] : undefined;
    pickBar(c && dmRuns(state, c) ? c.id : null);
    if (c && dmRuns(state, c)) setDockMode('party');
  }, [turn.stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (setBrush(null), ds.setTool(null));
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const paint = (squares: string[]) => {
    if (!brush) return;
    if (brush.mode === 'spawn') {
      // a quick-spawn slot: one NPC on the first square clicked, then the tool is put away
      const [x, y] = squares[0].split(',').map(Number);
      if (brush.npc) send({ type: 'placeToken', libraryId: brush.npc, x, y, hidden: spawnHidden || undefined });
      return setBrush(null);
    }
    if (brush.mode === 'kit') {
      // tile collision: the 5 ft square clicked opens the kit editor on the map there (dm/KitEditor.tsx)
      const sc = state.scenes[state.activeScene], F = sc?.grid.feet === 1 ? 5 : 1;
      const [x, y] = squares[0].split(',').map(Number);
      if (sc?.kit) openKitEditor({ scene: sc.id, sx: Math.floor(x / F), sy: Math.floor(y / F) });
      return;
    }
    if (brush.mode === 'surface') send(brush.surface === 'clear' ? { type: 'surface', remove: squares } : { type: 'surface', kind: brush.surface || 'fire', cells: squares }); // the ground (server/rules/surfaces.ts)
    else if (brush.mode === 'light') send({ type: 'light', toggle: squares }); // place / remove lights (server/light.ts)
    else if (brush.mode === 'reveal' || brush.mode === 'hide') send({ type: 'fog', [brush.mode]: squares });
    else if (brush.mode === 'door') send({ type: 'doors', add: squares }); // touching cells make one door
    else if (brush.mode === 'area') send({ type: 'area', name: brush.area, add: squares }); // a named area (Fights tab): each box adds to it
    else if (brush.mode === 'erase') send({ type: 'walls', remove: squares, doors: true }); // walls, doors and difficult terrain, one undo step
    else if (brush.mode === 'rough') send({ type: 'walls', add: squares, rough: true }); // difficult terrain (Scene.rough)
    else {
      // wall or low furniture; a wall line or box leaves the doors it crosses alone
      const doors = brush.shape && new Set(state.scenes[state.activeScene]?.doors?.flatMap(d => d.cells));
      const add = doors && doors.size ? squares.filter(k => !doors.has(k)) : squares;
      if (add.length) send({ type: 'walls', add, low: brush.mode === 'low' || undefined });
    }
  };
  // narrow screens (theme.css .dmscreen): the side rails become drawers over the map, one open at a time
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const select = (c: CardRef) => {
    setFocus(c);
    if (c.kind === 'token') {
      setSelected(c.id);
      const ch = charOfToken(state, c.id);
      if (ch && ch.id !== barId) pickBar(ch.id);
    }
  };
  // a card opened from a list shows its drawer; a token clicked on the map doesn't (it would cover the map)
  const open = (c: CardRef) => (select(c), setDrawer('right'));
  // right-click on empty ground: put the tool away, or else let go of the selected creature (its bar and card)
  const groundMenu = () => {
    if (brush) return setBrush(null);
    if (ds.tool) return ds.setTool(null);
    setSelected(null);
    pickBar(null);
    setFocus(f => (f && (f.kind === 'token' || f.kind === 'char') ? null : f));
  };
  // the Fights tab marks a named area: the DM tools dock opens with an area box armed
  const markArea = (name: string) => (setDock('tools'), ds.setTool(null), setBrush({ mode: 'area', size: 1, shape: 'rect', area: name }));
  const marking = brush?.mode === 'area' ? brush.area : undefined;
  const pinned = (c: CardRef) => pins.some(p => keyOf(p) === keyOf(c));
  const togglePin = (c: CardRef) => setPins(pinned(c) ? pins.filter(p => keyOf(p) !== keyOf(c)) : [...pins, c]);

  return (
    <div className={`dmscreen${drawer ? ` ${drawer}-open` : ''}`}>
      <TopBar state={state} drawer={drawer} setDrawer={setDrawer} />
      <div className="col dm-left">
        <Initiative state={state} open={open} rp={rp} />
        <Queue state={state} open={open} />
      </div>

      <div className="col dm-main">
        <div className="win grow dm-map">
          {rv ? (
            <MapView state={rv} me={me} send={noSend} subscribe={rp.subscribe} />
          ) : (
            <MapView state={state} me={me} send={send} selected={selected} onSelect={id => (setSelected(id), id && select({ kind: 'token', id }))}
              aim={aim} onAim={onAim} hint={hint} onTokenMenu={(token, x, y) => setMenu({ token, x, y })} onGroundMenu={groundMenu} onDoorMenu={(door, x, y) => setDoorMenu({ door, x, y })}
              brush={dock === 'tools' ? brush : null} onBrush={paint} draw={dock === 'tools' ? ds.draw : null}
              onDropNpc={(libraryId, x, y, hidden) => {
                const h = hidden || spawnHidden || undefined;
                // a catalog object from the Objects tab (Objects.tsx): placed with its picture and rules
                if (libraryId.startsWith(OBJ_PREFIX)) return void loadObjectCatalog().then(list => {
                  const o = list.find(e => e.id === libraryId.slice(OBJ_PREFIX.length));
                  if (o) send({ type: 'placeToken', name: o.name, x, y, hidden: h, prop: objectProp(o) });
                });
                send({ type: 'placeToken', libraryId, x, y, hidden: h });
              }} />
          )}
          <ReplayBar rp={rp} over />
          {!rv && blankScene(state.scenes[state.activeScene]) && (
            <div className="map-empty-hint" role="note">
              <span className="dim">{t('flow.noMap')}</span>
              {/* a picture comes with a new scene (the editor makes it, and opens it when this one is a new campaign's blank Start) */}
              <button className="chip on" onClick={() => openSceneEditor('new')}>{t('flow.addMap')}</button>
            </div>
          )}
          {!rv && <SceneReadyDm state={state} />}
          {!rv && <RestDm state={state} />}
          {/* hud-top: the narration banner goes under the time plaque (map/stage.ts) */}
          {!clockShown(state) && <TimePlaque time={state.time} className="dmtime hud-top" />}
          <TimeAnnounce time={state.time} />
          {!rv && <CalendarClock state={state} where="dm" dm />}
          {menu && (
            <TokenMenu key={`${menu.token}:${menu.x}:${menu.y}`} at={menu} title={charOfToken(state, menu.token)?.sheet.name || state.scenes[state.activeScene]?.tokens[menu.token]?.name || ''}
              onClose={() => setMenu(null)} items={dmTokenItems(state, menu.token, {
                openCard: () => setFocus({ kind: 'token', id: menu.token }),
                control: () => { const ch = charOfToken(state, menu.token); setSelected(menu.token); if (ch) pickBar(ch.id); },
                speak: () => (setSelected(menu.token), setTimeout(() => document.getElementById('dm-say')?.focus())),
              })} />
          )}
          {doorMenu && <TokenMenu key={`${doorMenu.door}:${doorMenu.x}:${doorMenu.y}`} at={doorMenu} title={doorTitle(state, doorMenu.door)} onClose={() => setDoorMenu(null)} items={doorItems(state, doorMenu.door, true)} />}
          {marking && dock === 'tools' && (
            <div className="win row areamark" role="status" style={{ position: 'absolute', top: 8, left: 70 /* right of the quick bar */, gap: 6, zIndex: 5 }}>
              <span>{t('ar.marking', { name: marking })}</span>
              <button className="chip" onClick={() => setBrush(null)}>{t('ar.stop')}</button>
            </div>
          )}
          {/* join requests and "no character to pick": the map's top-right corner, clear of the top bar and rails */}
          <div className="join-stack">
            <JoinToast state={state} />
            <StuckNotice state={state} />
            {!rv && <GettingStarted state={state} onPanel={() => setDrawer('right')} />}
          </div>
          <DockTabs mode={dock} setMode={setDockMode} />
          <SceneEditorHost state={state} />
          <KitEditorHost state={state} />
          <GrantSpellHost state={state} />
          <PrepareHost state={state} dm />
          <GiveItemHost state={state} />
          <DmInventoryHost state={state} />
          <LookHost state={state} />
          <AskDmHost state={state} />
          <ToolsBar bar={dock === 'tools'} state={state} dm={me.id || 'dm'} target={charOfToken(state, selected)} brush={brush} setBrush={setBrush} hidden={spawnHidden} setHidden={setSpawnHidden} draw={ds} />
          {dock === 'tools' && ds.tool && <DrawPalette state={state} dm ds={ds} onClose={() => ds.setTool(null)} />}
          {dock === 'party' && barChar && (
            <ActionBar key={barChar.id} compact state={state} mine={barChar} aim={aim?.entry.id} onPick={start} onCancel={() => setAim(null)}
              onSheet={() => open({ kind: 'char', id: barChar.id })} onClose={() => pickBar(null)} />
          )}
        </div>
      </div>

      {/* under the map and the left rail, so the log gets the width */}
      <div className="win row dm-bottom">
        <LogOrChat state={state} open={open} />
        <div style={{ width: 2, background: 'var(--edge-in)' }} />
        <div className="col dm-dice">
          <span className="ttl">{t('dm.dice')}</span>
          <Dice />
          <Narrate state={state} selected={selected} />
        </div>
      </div>

      <div className="col dm-right">
        {/* the cards stack on top and scroll by themselves, so the tabs below always stay on screen */}
        {((focus && !pinned(focus)) || pins.length > 0) && (
          <div className="col scroll dm-cards">
            {focus && !pinned(focus) && <CardWin state={state} card={focus} pinned={false} onPin={() => togglePin(focus)} onClose={() => setFocus(null)} open={open} />}
            {pins.map(p => <CardWin key={keyOf(p)} state={state} card={p} pinned onPin={() => togglePin(p)} onClose={() => togglePin(p)} open={open} />)}
          </div>
        )}
        <Browse state={state} open={open} onMark={markArea} marking={marking} />
      </div>
      <Toasts />
    </div>
  );
}

/** Does the DM run this character's turns? NPCs always; PCs when no online player has them. */
const dmRuns = (state: GameState, c: Character) => { const p = holderOf(state, c); return c.kind === 'npc' || !(p && state.players[p]?.online); };

/* ------------------------------------------------------------------- left rail */

function Initiative({ state, open, rp }: { state: GameState; open: (c: CardRef) => void; rp: Replay }) {
  const cur = currentTokenId(state);
  const curChar = charOfToken(state, cur);
  const rows = state.combat ? state.combat.order : [];
  return (
    <div className="win col" style={{ flex: '1 1 0', minHeight: '40%' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{state.combat ? t('dm.initiativeRd', { round: state.combat.round }) : t('dm.initiative')}</span>
        {state.combat
          ? <button className="chip" onClick={() => send({ type: 'endCombat' })}>{t('dm.endFight')}</button>
          : <button className="chip" onClick={() => send({ type: 'startCombat' })}>{t('dm.startFight')}</button>}
      </div>
      <FightDifficulty state={state} />
      <div className="col scroll grow" style={{ gap: 3 }}>
        {rows.map(r => {
          const c = charOfToken(state, r.tokenId);
          if (!c || c.conditions.includes('dead')) return null; // the dead have no more turns (server skips them)
          return (
            <button key={r.tokenId} className="row" onClick={() => open({ kind: 'token', id: r.tokenId })}
              style={{ background: r.tokenId === cur ? 'rgba(214, 178, 106, .14)' : 'transparent', border: 0, borderRadius: 3, padding: 4, cursor: 'pointer', textAlign: 'left' }}>
              <span className="ttl" style={{ width: 22 }}>{r.init}</span>
              <Portrait c={c} size={30} />
              <div className="col grow" style={{ gap: 2 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className={r.tokenId === cur ? 'cursor' : ''}>{c.sheet.name}</span>
                  <span className="dim">{c.sheet.hp.cur}/{c.sheet.hp.max}</span>
                </div>
                <HpBar c={c} />
                {c.conditions.length > 0 && <span className="dim" style={{ fontSize: 11 }}>{c.conditions.map(condName).join(', ')}</span>}
              </div>
            </button>
          );
        })}
        {!state.combat && <span className="dim">{t('dm.noFight')}</span>}
        {!state.combat && !!state.fightList?.length && <FightPicker list={state.fightList} rp={rp} />}
      </div>
      {state.combat && (
        <div className="row">
          <button className="btn grow" onClick={() => dmNextTurn(state)}>{t('dm.nextTurn')}</button>
          {curChar?.kind === 'npc' && <button className="btn gold" onClick={() => send({ type: 'monsterTurn', next: true })}>{t('dm.enginePlays')}</button>}
        </div>
      )}
    </div>
  );
}

function Queue({ state, open }: { state: GameState; open: (c: CardRef) => void }) {
  const waiting = state.queue.length + openAskCount(state) + stuckPlayers(state).length;
  return (
    <div className="win col" style={{ flex: '0 1 auto', minHeight: 0, maxHeight: '60%' }}>
      <span className="ttl">{t('dm.attentionN', { count: waiting })}</span>
      <div className="col scroll grow">
        <AskQueueCards state={state} />
        <StuckCards state={state} />
        {state.queue.map(q => <QueueCard key={q.id} state={state} q={q} onOpen={() => open({ kind: 'queue', id: q.id })} />)}
        {!waiting && <span className="dim">{t('dm.nothingWaiting')}</span>}
        <JobCards state={state} onOpenRef={r => openRef(r, open)} />
      </div>
    </div>
  );
}

/** A job's result: library entries and scenes open their card; shops, handouts, items and quests go to their panel. */
function openRef(r: JobRef, open: (c: CardRef) => void) {
  if (r.type === 'library') open({ kind: 'npc', id: r.id });
  else if (r.type === 'scene') open({ kind: 'scene', id: r.id });
  else window.dispatchEvent(new CustomEvent(OPEN_REF, { detail: r }));
}

function QueueCard({ state, q, onOpen }: { state: GameState; q: QueueItem; onOpen?: () => void }) {
  const [dc, setDc] = useState('12');
  const [skill, setSkill] = useState('');
  const [cost, setCost] = useState<'action' | 'bonus' | 'reaction' | 'free'>('action');
  const inFight = q.kind === 'creative' && !!(q.data as { spent?: boolean } | undefined)?.spent; // a gambit in a fight uses up the action (or what you pick)
  return (
    <div className="card">
      <span onClick={onOpen} style={{ cursor: onOpen ? 'pointer' : 'default' }}>
        {q.from && <b>{state.players[q.from]?.name || q.from}: </b>}{t(`queue.${q.kind}`)}
      </span>
      <span className="dim" title={q.kind === 'aiGrant' ? t('aigrant.tip') : undefined}>{q.kind === 'aiGrant' ? tm((q.data as { msg?: string } | undefined)?.msg || q.text) : q.text}</span>
      {q.kind === 'aiGrant' ? ( // the AI's grant to a player's PC (server/aigrants.ts)
        <div className="row wrap" style={{ gap: 4 }} data-slot="ai-grant">
          <button className="chip" onClick={() => send({ type: 'aiGrantDecide', id: q.id, ok: true })}>{t('dm.allow')}</button>
          <button className="chip" onClick={() => send({ type: 'aiGrantDecide', id: q.id, ok: false })}>{t('dm.no')}</button>
        </div>
      ) : q.kind === 'creative' || q.kind === 'ruling' || q.kind === 'cast' ? (
        <div className="row wrap" style={{ gap: 4 }}>
          <input className="field" style={{ width: 96 }} placeholder={t('dm.checkPh')} value={skill} onChange={e => setSkill(e.target.value)} aria-label={t('dm.check')} />
          <input className="field" style={{ width: 44 }} value={dc} onChange={e => setDc(e.target.value)} aria-label={t('dm.dc')} />
          {inFight && (
            <select className="field" value={cost} onChange={e => setCost(e.target.value as typeof cost)} aria-label={t('dm.cost')} title={t('dm.costTip')}>
              {(['action', 'bonus', 'reaction', 'free'] as const).map(c => <option key={c} value={c}>{t(`dm.cost.${c}`)}</option>)}
            </select>
          )}
          <button className="chip" onClick={() => send({ type: 'rule', queue: q.id, allow: true, check: skill ? { skill, dc: Number(dc) } : undefined, ...(inFight ? { cost } : {}) })}>{t('dm.allow')}</button>
          <button className="chip" onClick={() => send({ type: 'rule', queue: q.id, allow: false })}>{t('dm.no')}</button>
        </div>
      ) : q.kind === 'join' ? (
        <JoinActions state={state} q={q} />
      ) : (
        <button className="chip" onClick={() => send({ type: 'queueDone', id: q.id })}>{t('dm.done')}</button>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------- centre */

type Drawer = 'left' | 'right' | null;
function TopBar({ state, drawer, setDrawer }: { state: GameState; drawer: Drawer; setDrawer: (d: Drawer) => void }) {
  const waiting = state.queue.length + openAskCount(state) + stuckPlayers(state).length;
  const toggle = (d: 'left' | 'right') => setDrawer(drawer === d ? null : d);
  const scenes = Object.values(state.scenes);
  const online = Object.values(state.players).filter(p => p.online);
  const [party, setParty] = useState(() => bringParty());
  const session = useDmSession();
  // Ctrl+Z undoes, Ctrl+Y / Ctrl+Shift+Z redoes (Cmd on a Mac); typing in a field keeps the field's own undo
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.repeat) return;
      const k = e.key.toLowerCase();
      const type = k === 'z' && !e.shiftKey ? 'undo' : (k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey) ? 'redo' : null;
      if (!type || (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      send({ type });
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return (
    <div className="win row dmtopbar">
      {/* only on narrow screens (theme.css): the left rail's drawer; the number counts what waits in the DM queue */}
      <button className="chip dm-drawer-toggle left" aria-expanded={drawer === 'left'} onClick={() => toggle('left')}>
        {t('dm.drawer.left')}{waiting > 0 && <span className="badge">{waiting}</span>}
      </button>
      <select className="field dm-scenepick" value={state.activeScene} onChange={e => switchToScene(e.target.value)} aria-label={t('dm.scene')} title={state.scenes[state.activeScene]?.name}>
        {scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <Toggle on={party} onChange={on => setParty(bringParty(on))} title={t('dm.bringPartyTip')} label={t('dm.bringParty')} />
      <TimePicker state={state} />
      {session.localOnly ? <PrepControls /> : (
        <>
          {/* cuts the names short (theme: dmscreen.css), so the bar never rearranges for a long list */}
          {online.length ? <span className="dim dm-online" title={online.map(p => p.name).join(', ')}>{t('dm.online', { names: online.map(p => p.name).join(', ') })}</span> : <InviteButton label={t('dm.nobodyOnline')} />}
          <InviteButton />
        </>
      )}
      <span className="grow" />
      <SavedBadge />
      <span className="dim" style={{ color: state.settings.aiRole === 'off' ? undefined : '#9cf09c' }}>{t('dm.ai', { _role: `ai.short.${state.settings.aiRole}` })}</span>
      <AiPresenceBadge state={state} />
      <Toggle on={!!state.settings.prep} onChange={on => send({ type: 'settings', patch: { prep: on } })} title={t('dm.prepTip')}
        label={state.settings.prep ? t('dm.prepOn') : t('dm.prep')} />
      <DmJournalButton state={state} />
      <button className="chip" onClick={() => send({ type: 'undo' })} title={t('dm.undoTip')}>{t('dm.undo')}</button>
      <button className="chip" onClick={() => send({ type: 'redo' })} title={t('dm.redoTip')}>{t('dm.redo')}</button>
      <button className="chip dm-drawer-toggle right" aria-expanded={drawer === 'right'} onClick={() => toggle('right')}>{t('dm.drawer.right')}</button>
    </div>
  );
}

/** The bottom panel's left half: the Log, or the private chat with the AI DM (a badge counts unread replies). */
function LogOrChat({ state, open }: { state: GameState; open: (c: CardRef) => void }) {
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const lastAi = state.chat?.findLast(l => l.from === 'ai')?.n || 0;
  const [seen, setSeen] = useState(lastAi);
  useEffect(() => {
    if (tab === 'chat') setSeen(lastAi);
  }, [tab, lastAi]);
  const unread = (state.chat || []).filter(l => l.from === 'ai' && l.n > seen).length;
  return (
    <div className="col grow" style={{ contain: 'size', minHeight: 0, overflow: 'hidden' }}>
      <div className="row" role="tablist" style={{ gap: 6 }}>
        <button role="tab" aria-selected={tab === 'log'} className={`tab ttl ${tab === 'log' ? 'on' : ''}`} style={{ padding: '0 4px' }} onClick={() => setTab('log')}>{t('dm.log')}</button>
        <button role="tab" aria-selected={tab === 'chat'} className={`tab ttl ${tab === 'chat' ? 'on' : ''}`} style={{ padding: '0 4px', whiteSpace: 'nowrap', flex: 'none' }} onClick={() => setTab('chat')}>
          {t('chat.tab')}{unread > 0 && <span className="badge" style={{ marginLeft: 4, color: '#0c0b0f', background: 'var(--gold)', padding: '0 4px', fontSize: 12 }}>{unread}</span>}
        </button>
        <span className="grow" />
        <AiLink state={state} />
      </div>
      {tab === 'log' ? <LogList entries={state.log.slice(-80)} onPick={e => open({ kind: 'log', n: e.n })} /> : <AiChat state={state} />}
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
      <input id="dm-say" className="field grow" placeholder={speaker ? t('dm.says', { name: speaker.sheet.name }) : t('dm.narratePh')} value={text} onChange={e => setText(e.target.value)} aria-label={t('dm.narrateLabel')} />
      <button type="button" className="chip" onClick={() => go('narrate')}>{t('dm.banner')}</button>
      <button type="button" className="chip" disabled={!speaker} onClick={() => go('say')}>{t('ui.say')}</button>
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
    const tk = card.kind === 'token' ? state.scenes[state.activeScene]?.tokens[card.id] : undefined;
    title = c?.sheet.name || tk?.name || t('dm.gone');
    body = c ? <CharCard state={state} c={c} dm secret /> : tk ? <span className="dim">{t('dm.marker')}</span> : <span className="dim">{t('dm.notOnMap')}</span>;
  } else if (card.kind === 'npc') {
    const n = state.library[card.id];
    title = n?.sheet.name || t('dm.gone');
    body = n && (
      <div className="col">
        <button className="btn gold" onClick={() => placeNear(state, card.id)}>{t('dm.place')}</button>
        <CreatureButtons state={state} id={card.id} />
        {n.description && <span className="dim" style={{ whiteSpace: 'pre-line' }}>{n.description}</span>}
        {n.secrets && <Section title={t('dm.secrets')}><span className="dim">{n.secrets}</span></Section>}
        <CharCard state={state} c={{ id: n.id, kind: 'npc', side: n.side, sheet: n.sheet, conditions: [], libraryId: n.id /* its Memory section edits the template's memory */ }} dm />
      </div>
    );
  } else if (card.kind === 'queue') {
    const q = state.queue.find(x => x.id === card.id);
    title = t('dm.attention');
    body = q ? <QueueCard state={state} q={q} /> : <span className="dim">{t('dm.handled')}</span>;
  } else if (card.kind === 'log') {
    const e = state.log.find(x => x.n === card.n);
    title = t('dm.log');
    body = e ? <LogDetail state={state} e={e} open={open} /> : <span className="dim">{t('dm.tooOld')}</span>;
  } else if (card.kind === 'scene') {
    const s = state.scenes[card.id];
    title = s?.name || t('dm.gone');
    body = s && <SceneCard state={state} id={s.id} />;
  }
  return (
    <div className="win col" style={{ flex: 'none' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{title}</span>
        <span className="row" style={{ gap: 0 }}>
          <button className="icon-btn" onClick={() => setShut(!shut)} aria-label={shut ? t('dm.expand') : t('dm.collapse')}>{shut ? '▸' : '▾'}</button>
          <button className="icon-btn" onClick={onPin} aria-label={pinned ? t('dm.unpin') : t('dm.pin')}>{pinned ? t('dm.unpin') : t('dm.pin')}</button>
          {!pinned && <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>}
        </span>
      </div>
      {!shut && body}
    </div>
  );
}

function LogDetail({ state, e, open }: { state: GameState; e: LogEntry; open: (c: CardRef) => void }) {
  const c = e.who ? Object.values(state.characters).find(x => x.sheet.name === e.who) : undefined;
  const tk = c && tokensOf(state).find(x => x.charId === c.id);
  return (
    <div className="col">
      <span className="dim">{new Date(e.t).toLocaleTimeString()} · {t(`logkind.${e.kind}`)}{e.ai ? t('dm.byAi') : ''}{e.secret ? t('dm.secretTag') : ''}</span>
      <span>{e.who && <b>{e.who}: </b>}{logText(e)}</span>
      {tk && <button className="chip" onClick={() => open({ kind: 'token', id: tk.id })}>{t('dm.open', { name: c!.sheet.name })}</button>}
    </div>
  );
}

function SceneCard({ state, id }: { state: GameState; id: Id }) {
  const s = state.scenes[id];
  return (
    <div className="col">
      <span className="dim">{t('dm.sceneInfo', { cols: s.grid.cols, rows: s.grid.rows, tokens: Object.keys(s.tokens).length })}</span>
      {state.activeScene !== id && <button className="btn" onClick={() => switchToScene(id)}>{t('dm.switchScene')}</button>}
      <button className="btn" onClick={() => openSceneEditor(id)}>{t('scn.edit')}</button>
      <NotesBox key={id} label={t('dm.sceneNotes')} ph={t('setup.notes.scenePh')} rows={4} value={s.notes || ''} onSave={text => send({ type: 'notes', scene: id, text })} />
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

function Browse({ state, open, onMark, marking }: { state: GameState; open: (c: CardRef) => void; onMark: (name: string) => void; marking?: string }) {
  const [tab, setTab] = useState<BrowseTab>('npcs');
  const [sceneSub, setSceneSub] = useState<'list' | 'paint'>('list');
  const packs = usePaintPacks(tab === 'scenes');
  useEffect(() => {
    const go = (e: Event) => {
      const r = (e as CustomEvent<JobRef>).detail;
      if (r.type === 'shop' || r.type === 'item') setTab('trade');
      else if (r.type === 'handout') setTab('handouts');
    };
    window.addEventListener(OPEN_REF, go);
    // the Getting started card's buttons (GettingStarted.tsx showDmTab)
    const pick = (e: Event) => {
      const k = (e as CustomEvent<string>).detail;
      if ((BROWSE_TABS as readonly string[]).includes(k)) setTab(k as BrowseTab);
    };
    window.addEventListener(DM_TAB, pick);
    return () => (window.removeEventListener(OPEN_REF, go), window.removeEventListener(DM_TAB, pick));
  }, []);
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const [creating, setCreating] = useState(false); // character creation (create/Create.tsx)
  const [leveling, setLeveling] = useState<Id | null>(null); // the level-up screen for this PC
  return (
    <div className="win col dm-browse">
      <TabStrip tabs={BROWSE_TABS} tab={tab} setTab={setTab} />
      <div className="col scroll grow dm-tabbody">
      {tab === 'npcs' && (
        <div className="col dm-library">
          <NewCreatureButton state={state} />
          {Object.values(state.library).map(n => (
            <button key={n.id} className="row chip" onClick={() => open({ kind: 'npc', id: n.id })} style={{ textAlign: 'left' }} {...npcDrag(n.id)} title={t('dm.tool.spawnTip')}>
              <span className="grow">{n.sheet.name}</span><span className="dim">{t(`side.${n.side}`)}</span>
            </button>
          ))}
        </div>
      )}
      {tab === 'objects' && <ObjectsTab />}
      {tab === 'scenes' && (
        <div className="col">
          {/* sub-tabs: the scene list, and the maps the AI laid out waiting for their ChatGPT painting */}
          <div className="row" role="tablist" style={{ gap: 6 }}>
            <button role="tab" aria-selected={sceneSub === 'list'} className={`tab ttl ${sceneSub === 'list' ? 'on' : ''}`} style={{ padding: '0 4px' }} onClick={() => setSceneSub('list')}>{t('scn.listTab')}</button>
            <button role="tab" aria-selected={sceneSub === 'paint'} className={`tab ttl ${sceneSub === 'paint' ? 'on' : ''}`} style={{ padding: '0 4px', whiteSpace: 'nowrap' }} onClick={() => setSceneSub('paint')}>
              {t('pack.tab')}{packs.waiting > 0 && <span className="badge" style={{ marginLeft: 4, color: '#0c0b0f', background: 'var(--gold)', padding: '0 4px', fontSize: 12 }}>{packs.waiting}</span>}
            </button>
          </div>
          {sceneSub === 'list' ? (
            <>
              <button className="btn" onClick={() => openSceneEditor('new')}>{t('scn.new')}</button>
              <button className="btn" onClick={() => openKitEditor()}>{t('kit.open')}</button>
              {Object.values(state.scenes).map(s => (
                <button key={s.id} className={`row chip ${s.id === state.activeScene ? 'on' : ''}`} onClick={() => open({ kind: 'scene', id: s.id })}>{s.name}</button>
              ))}
            </>
          ) : (
            <PaintPacks packs={packs.packs} load={packs.load} sceneName={id => state.scenes[id]?.name} openScene={id => open({ kind: 'scene', id })} />
          )}
        </div>
      )}
      {tab === 'party' && (
        <div className="col">
          <button className="btn" onClick={() => setCreating(true)}>{t('cc.newDm')}</button>
          {creating && <CreateWizard state={state} dm onClose={() => setCreating(false)} />}
          {leveling && state.characters[leveling] && <LevelUp c={state.characters[leveling]} dm onClose={() => setLeveling(null)} />}
          {pcs.map(c => {
            const tk = tokensOf(state).find(x => x.charId === c.id);
            return (
              <div key={c.id} className="row">
                <Portrait c={c} size={30} onClick={() => open(tk ? { kind: 'token', id: tk.id } : { kind: 'char', id: c.id })} />
                <span className="grow">{c.sheet.name}</span>
                <select className="field" value={c.player || ''} aria-label={t('dm.playerOf', { name: c.sheet.name })} onChange={e => {
                  const pid = e.target.value;
                  if (pid) send({ type: 'assign', player: pid, char: c.id });
                  else if (c.player) send({ type: 'assign', player: c.player });
                }}>
                  <option value="">{c.ai ? t('tab.ai') : t('card.unclaimed')}</option>
                  {Object.values(state.players).map(p => <option key={p.id} value={p.id}>{p.name}{p.online ? '' : t('dm.offline')}</option>)}
                </select>
                {state.combat && (
                  <select className="field" value={state.combat.extra?.[c.id] || ''} aria-label={t('dm.battleGive', { name: c.sheet.name })} title={t('dm.battleGive', { name: c.sheet.name })}
                    onChange={e => send(e.target.value ? { type: 'assignBattle', char: c.id, player: e.target.value } : { type: 'assignBattle', char: c.id })}>
                    <option value="">{t('dm.battleNone')}</option>
                    {Object.values(state.players).filter(p => !p.lobby && p.id !== c.player).map(p => <option key={p.id} value={p.id}>{t('dm.battleBy', { name: p.name })}{p.online ? '' : t('dm.offline')}</option>)}
                  </select>
                )}
                {!tk && <button className="chip" onClick={() => send({ type: 'placeToken', charId: c.id, x: 0, y: 0 })}>{t('dm.placeShort')}</button>}
                {c.sheet.classId && c.sheet.level < 20 && <button className="chip" title={t('lv.grant')} aria-label={t('lv.grant')} onClick={() => send({ type: 'grantLevel', char: c.id })}>{t('lv.grantShort')}</button>}
                {!!c.levelUps && <button className="chip on" onClick={() => setLeveling(c.id)}>{t('lv.btn')} ({c.levelUps})</button>}
              </div>
            );
          })}
        </div>
      )}
      {tab === 'notes' && (
        <div className="col">
          <NotesBox label={t('dm.campaignNotes')} ph={t('setup.notes.campaignPh')} rows={12} value={state.notes || ''} onSave={text => send({ type: 'notes', text })} />
          <NoteTopics state={state} />
          <Rulings state={state} />
        </div>
      )}
      {tab === 'fights' && <FightsPanel state={state} onMark={onMark} marking={marking} />}
      {tab === 'ai' && <div className="col"><PaceReadout state={state} /><HintsToggle state={state} /><ConnectAi state={state} /></div>}
      {tab === 'stream' && <StreamPanel state={state} />}
      {tab === 'ai' && <AiPlayers state={state} />}
      {tab === 'handouts' && <HandoutsPanel state={state} />}
      {tab === 'rewards' && <RewardPanel state={state} />}
      {tab === 'settings' && <SettingsPanel state={state} />}
      {tab === 'trade' && <DmTrade state={state} />}
      {tab === 'campaigns' && <Campaigns online={Object.values(state.players).filter(p => p.online).length} />}
      </div>
    </div>
  );
}

const BROWSE_TABS = ['npcs', 'objects', 'scenes', 'fights', 'party', 'notes', 'handouts', 'rewards', 'ai', 'stream', 'settings', 'campaigns', 'trade'] as const;
type BrowseTab = (typeof BROWSE_TABS)[number];

/** The side panel's tabs: every tab on screen at once, in as many even rows as the panel's width needs (the DM
 *  wanted to see all options, not a strip that scrolls). */
function TabStrip({ tabs, tab, setTab }: { tabs: readonly BrowseTab[]; tab: BrowseTab; setTab: (k: BrowseTab) => void }) {
  return (
    <div className="row dmtabs">
      <div className="dmtabs-strip">
        {tabs.map(k => <button key={k} data-tab={k} aria-pressed={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{t(`tab.${k}`)}</button>)}
      </div>
    </div>
  );
}

/** How fast tokens walk on everyone's map (Settings.animMs = ms per square, shared/setup.ts WALK_SPEEDS). A value set
 *  some other way (the AI, an old save) shows as its own entry until another is picked. */
function WalkSpeed({ ms, onChange }: { ms: number; onChange: (ms: number) => void }) {
  const cur = walkSpeedOf(ms);
  return (
    <label className="row" title={t('setup.walk.tip')}>
      {t('setup.walk')}
      <select className="field" value={cur ?? 'other'} aria-label={t('setup.walk')} onChange={e => e.target.value !== 'other' && onChange(WALK_SPEEDS[e.target.value as WalkSpeedKey])}>
        {(Object.keys(WALK_SPEEDS) as WalkSpeedKey[]).map(k => <option key={k} value={k}>{t(`setup.walk.${k}`)}</option>)}
        {!cur && <option value="other">{t('setup.walk.other', { ms })}</option>}
      </select>
    </label>
  );
}

function SettingsPanel({ state }: { state: GameState }) {
  const st = state.settings;
  const set = (patch: Partial<GameState['settings']>) => send({ type: 'settings', patch });
  return (
    <div className="col dm-settings">
      <LangPicker />
      <GettingStartedToggle state={state} />
      <StopTable />
      <TableInvite />
      <LobbySettings state={state} />
      <TableRules state={state} />
      <Toggle on={st.readyCheck !== false} onChange={on => set({ readyCheck: on })} label={t('set.readyCheck')} title={t('set.readyCheckTip')} />
      <StreamLink />
      <label className="row"><input type="checkbox" checked={!!st.allowCreate} onChange={e => set({ allowCreate: e.target.checked })} /> {t('set.allowCreate')}</label>
      <label className="row"><input type="checkbox" checked={!!st.potionBonus} onChange={e => set({ potionBonus: e.target.checked })} /> {t('set.potionBonus')}</label>
      <label className="row"><input type="checkbox" checked={!st.noPlayerDraw} onChange={e => set({ noPlayerDraw: !e.target.checked })} /> {t('set.playerDraw')}</label>
      <WalkSpeed ms={st.animMs} onChange={animMs => set({ animMs })} />
      <FontPicker />
      <SoundPicker />
      <AudioSettings />
    </div>
  );
}
