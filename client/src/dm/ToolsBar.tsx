// The DM's tools hotbar, docked on the map's bottom edge like the compact action bar: TOOL_PAGES pages of
// slots (fog and wall brushes, reveal/fog all, prepare scene, place hidden, the soundboard, quick-spawn
// slots for library NPCs). Pages are arranged by drag and drop (from the "All tools" drawer or the NPC
// library) and saved per DM in localStorage (barLayout.ts); keys 1-8 use the open page's first row.
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { type Brush, NPC_DRAG } from '../map/api.ts';
import { uiHave } from '../player/bar.tsx';
import { addTool, clearTool, TOOL_GROUPS, loadToolPage, loadTools, saveToolPage, saveTools, setTool, isSoundPage, isMusicPage, TOOL_PAGES, type ToolPages } from '../player/barLayout.ts';
import { dmNextTurn, Portrait, send } from '../ui.tsx';
import { toolIcon, type DrawState, type ToolId } from '../draw/tool.ts';
import { MusicPanel, musicTool } from '../audio/ui.tsx';
import { lightTool, usePreview } from '../map/vision.ts';
import { toolMatches } from './toolKeywords.ts';
import { SURFACE_KINDS } from '../../../shared/surfaces.ts';
import { setShowCollision, useShowCollision } from '../map/showCollision.ts';
import { QuickBar } from './QuickBar.tsx';

/** Party (the action bar) or DM tools: the tab pair that sits on top of the dock. */
export function DockTabs({ mode, setMode }: { mode: 'party' | 'tools'; setMode: (m: 'party' | 'tools') => void }) {
  return (
    <div className="row docktabs" role="tablist" aria-label={t('dm.dock')}>
      {(['party', 'tools'] as const).map(m => (
        <button key={m} role="tab" aria-selected={mode === m} className={`bartab ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>{t(`dm.dock.${m}`)}</button>
      ))}
    </div>
  );
}

/** Makes an element a drag source for an NPC from the library (drop it on the map to place it, or on a tool slot). */
export const npcDrag = (id: Id) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(NPC_DRAG, id);
    e.dataTransfer.effectAllowed = 'copy';
  },
});

/** A slot's tool: its icon (or the label while the icon isn't drawn), tooltip, lit state and what a click does. */
type Def = { icon?: string; npc?: Id; group?: string; label: string; tip: string; on?: boolean; toggle?: boolean; off?: boolean; sound?: boolean; short?: string; badge?: string; run: () => void };
/** What a dragged tool carries: its id, and its slot when it comes from the open page. */
type Drag = { tool: string; from?: number };
const TOOL_DRAG = 'application/x-verge-tool';
const dragOf = (ev: DragEvent): Drag | undefined => {
  try {
    const d = JSON.parse(ev.dataTransfer.getData(TOOL_DRAG));
    return typeof d?.tool === 'string' ? d : undefined;
  } catch {
    return undefined;
  }
};
const SIZES = [1, 3, 5];
const SURF_CYCLE: NonNullable<Brush['surface']>[] = [...SURFACE_KINDS, 'clear']; // the ground brush's kinds, in click order
const FINE_SIZES = [1, 5, 15]; // fine scenes (1 ft cells): 1, 5 or 15 ft brushes

/** `target`: the creature the DM has selected (Restore actions works on it). `bar` false: only the quick bar
 *  (QuickBar.tsx, always shown) while the dock shows the Party tab. */
export function ToolsBar({ state, dm, brush, setBrush: setBrushRaw, hidden, setHidden, target, draw, bar = true }: { state: GameState; dm: string; brush: Brush | null; setBrush: (b: Brush | null) => void; hidden: boolean; setHidden: (h: boolean) => void; target?: Character; draw?: DrawState; bar?: boolean }) {
  const coll = useShowCollision();
  // a brush and a drawing tool exclude each other
  const setBrush = (b: Brush | null) => (b && draw?.setTool(null), setBrushRaw(b));
  const drawTool = (x: ToolId): Def => ({
    icon: toolIcon(x), label: t(`draw.tool.${x}`), short: x === 'template' ? t('draw.short.template') : undefined, tip: t(`draw.tip.${x}`), on: draw?.tool === x,
    run: () => (setBrushRaw(null), draw?.setTool(draw.tool === x ? null : x)),
  });
  const [size, setSize] = useState(brush && brush.mode !== 'spawn' ? brush.size : 1);
  const [pages, setPages] = useState<ToolPages>(() => loadTools(dm));
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState<string[]>([]); // the panel's folded groups (all open by default)
  const [fly, setFly] = useState<{ group: string; left: number } | null>(null); // a group slot's open dropdown
  const members = (g: string) => (g === 'npc' ? Object.keys(state.library).map(n => `npc:${n}`) : TOOL_GROUPS.find(x => x.id === g)?.tools || []);
  const [pg, setPgState] = useState(() => loadToolPage(dm));
  const setPg = (p: number) => (setPgState(p), saveToolPage(dm, p));
  const commit = (f: (p: ToolPages) => ToolPages) => setPages(prev => (n => (saveTools(dm, n), n))(f(prev)));
  const [tip, setTip] = useState<(Def & { slot?: boolean }) | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [mixer, setMixer] = useState(false); // the music mixer panel (music:mixer slot)
  const sc = state.scenes[state.activeScene];
  const preview = usePreview(); // the PC whose vision the DM previews (map/vision.ts)
  const fine = sc?.grid.feet === 1;
  const cells = (n: number) => (fine ? FINE_SIZES[Math.max(0, SIZES.indexOf(n))] : n); // brush cells for a size step
  // the Line / Box switches: the Wall, Furniture and Erase brushes draw that shape instead of painting (map/wallshape.ts)
  const [shape, setShape] = useState<Brush['shape']>(brush?.shape);
  const [surfKind, setSurfKind] = useState<NonNullable<Brush['surface']>>(brush?.surface || 'fire'); // what the ground brush puts down
  const walled = (m: Brush['mode']) => m === 'wall' || m === 'low' || m === 'rough' || m === 'erase';
  const shapeTool = (s: 'line' | 'rect', icon: string): Def => ({
    icon, label: t(s === 'line' ? 'dm.tool.wallLine' : 'dm.tool.wallRect'), tip: t(s === 'line' ? 'dm.tool.wallLineTip' : 'dm.tool.wallRectTip'), on: shape === s, toggle: true,
    run: () => {
      const next = shape === s ? undefined : s;
      setShape(next);
      if (brush && walled(brush.mode)) setBrush({ ...brush, shape: next });
      else if (next) setBrush({ mode: 'wall', size: cells(size), shape: next }); // nothing armed: walls
    },
  });

  const brushTool = (mode: Exclude<Brush['mode'], 'spawn'>, icon: string): Def => ({
    icon, label: t(`dm.tool.${mode}`), on: brush?.mode === mode,
    tip: t(`dm.tool.${mode}Tip`) + (mode === 'reveal' || mode === 'hide' ? (sc?.fog ? '' : ` (${t('dm.tool.fog')}: ${t('dm.tool.fogOff')})`) : ''),
    run: () => setBrush(brush?.mode === mode ? null : { mode, size: cells(size), shape: walled(mode) ? shape : undefined }),
  });
  const def = (id: string | null): Def | undefined => {
    if (!id) return undefined;
    if (id.startsWith('group:')) {
      const g = id.slice(6), ms = members(g).map(m => def(m)).filter((d): d is Def => !!d);
      const first = ms.find(d => d.icon && uiHave.has(d.icon));
      return { group: g, icon: g === 'npc' ? 'icon_dm_spawn' : first?.icon, label: t(`dm.group.${g}`), tip: t('dm.group.slotTip'), on: ms.some(d => d.on && !d.toggle) || fly?.group === g, run: () => {} };
    }
    if (id.startsWith('sfx:')) {
      const n = id.slice(4);
      return { icon: `icon_dm_sfx_${n}`, sound: true, short: t(`sfx.${n}`), label: t('dm.tool.sound', { name: t(`sfx.${n}`) }), tip: t('dm.tool.sfxTip'), run: () => send({ type: 'sfx', name: n }) };
    }
    const music = musicTool(id, state, send, () => setMixer(m => !m));
    if (music) return music;
    if (id.startsWith('npc:')) {
      const lib = state.library[id.slice(4)];
      if (!lib) return undefined; // deleted from the library: an empty slot
      const name = lib.sheet.name;
      return { npc: lib.id, label: name, tip: t('dm.tool.spawnSlotTip', { name }), on: brush?.mode === 'spawn' && brush.npc === lib.id,
        run: () => setBrush(brush?.mode === 'spawn' && brush.npc === lib.id ? null : { mode: 'spawn', size: 1, npc: lib.id }) };
    }
    switch (id) {
      case 'reveal': return brushTool('reveal', 'icon_dm_fog_reveal');
      case 'hide': return brushTool('hide', 'icon_dm_fog_hide');
      case 'wall': return brushTool('wall', 'icon_dm_wall');
      case 'low': return brushTool('low', 'icon_dm_low');
      case 'rough': return brushTool('rough', 'icon_dm_rough'); // difficult terrain (label until its icon is drawn)
      case 'door': return brushTool('door', 'icon_dm_door'); // label until its icon is drawn
      case 'erase': return brushTool('erase', 'icon_dm_wall_erase');
      case 'wallLine': return shapeTool('line', 'icon_dm_wall_line'); // labels until their icons are drawn
      case 'wallRect': return shapeTool('rect', 'icon_dm_wall_box');
      case 'kitTile': // a scene built from a tile kit: click a square to edit its kit tile's collision (dm/KitEditor.tsx)
        return { label: t('dm.tool.kitTile'), tip: t(sc?.kit ? 'dm.tool.kitTileTip' : 'dm.tool.kitTileNone'), on: brush?.mode === 'kit', off: !sc?.kit,
          run: () => sc?.kit && setBrush(brush?.mode === 'kit' ? null : { mode: 'kit', size: 1 }) };
      case 'showCollision':
        return { icon: 'icon_dm_collision', label: t('dm.tool.showCollision'), short: t('dm.tool.showCollisionShort'), tip: t('dm.tool.showCollisionTip'), on: coll, toggle: true, run: () => setShowCollision(!coll) };
      case 'light':
      case 'lightLevel':
      case 'vision': return lightTool(id, state, preview, brushTool('light', 'icon_dm_light'), send);
      case 'size': return {
        icon: 'icon_dm_brush', label: fine ? t('dm.tool.sizeFt', { ft: cells(size) }) : `${size}×${size}`, badge: `${cells(size)}`, tip: fine ? t('dm.tool.sizeTipFine', { ft: cells(size) }) : t('dm.tool.sizeTip', { size }),
        run: () => {
          const n = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length];
          setSize(n);
          if (brush && brush.mode !== 'spawn') setBrush({ ...brush, size: cells(n) });
        },
      };
      case 'revealAll': return { icon: 'icon_dm_reveal_all', label: t('dm.tool.revealAll'), tip: t('dm.tool.revealAllTip'), run: () => send({ type: 'fog', all: 'reveal' }) };
      case 'fogAll': return { icon: 'icon_dm_fog_all', label: t('dm.tool.fogAll'), tip: t('dm.tool.fogAllTip'), run: () => send({ type: 'fog', all: 'hide' }) };
      case 'fogAuto': return { icon: 'icon_dm_fog_auto', label: t('dm.tool.fogAuto'), tip: t('dm.tool.fogAutoTip'), on: !sc?.fogManual, toggle: true, run: () => send({ type: 'fog', auto: !!sc?.fogManual }) };
      case 'prep': return { icon: 'icon_dm_prepare', label: t('dm.prep'), tip: t('dm.prepTip'), on: !!state.settings.prep, toggle: true, run: () => send({ type: 'settings', patch: { prep: !state.settings.prep } }) };
      case 'hidden': return { icon: 'icon_dm_hidden', label: t('dm.tool.hidden'), tip: t('dm.tool.hiddenTip'), on: hidden, toggle: true, run: () => setHidden(!hidden) };
      case 'startFight': return { icon: 'icon_dm_start_fight', label: t('dm.startFight'), tip: t('dm.tool.startFightTip'), off: !!state.combat, run: () => send({ type: 'startCombat' }) };
      case 'nextTurn': return { icon: 'icon_dm_next_turn', label: t('dm.nextTurn'), tip: t('dm.tool.nextTurnTip'), off: !state.combat, run: () => dmNextTurn(state) };
      case 'endFight': return { icon: 'icon_dm_end_fight', label: t('dm.endFight'), tip: t('dm.tool.endFightTip'), off: !state.combat, run: () => send({ type: 'endCombat' }) };
      case 'shortRest': return { icon: 'icon_dm_short_rest', label: t('dm.tool.shortRest'), tip: t('dm.tool.shortRestTip'), off: !!state.combat, run: () => send({ type: 'rest', kind: 'short' }) };
      case 'longRest': return { icon: 'icon_dm_long_rest', label: t('dm.tool.longRest'), tip: t('dm.tool.longRestTip'), off: !!state.combat, run: () => send({ type: 'rest', kind: 'long' }) };
      case 'draw_pen': case 'draw_line': case 'draw_rect': case 'draw_circle': case 'draw_text': case 'draw_template': case 'draw_measure': case 'draw_erase':
        return drawTool(id.slice(5) as ToolId);
      case 'draw_layer': {
        const l = draw?.opts.layer === 'dm' ? 'dm' : 'players';
        return { icon: 'icon_draw_layer', label: t('draw.layer'), short: t(`draw.layer.${l}`), on: l === 'dm', toggle: true, tip: `${t('draw.layerTip')} (${t(`draw.layer.${l}`)})`, run: () => draw?.patch({ layer: l === 'dm' ? 'players' : 'dm' }) };
      }
      case 'surface':
      case 'surfaceKind': {
        // the ground brush (optional rule): puts the picked surface down where it's dragged, or clears the ground
        const live = !!state.settings.surfaces, k = surfKind, kn = t(k === 'clear' ? 'surf.clear' : `surf.${k}`);
        if (id === 'surfaceKind') return {
          icon: 'icon_dm_surface_kind', label: t('dm.tool.surfaceKind'), short: kn, off: !live, tip: live ? t('dm.tool.surfaceKindTip', { kind: kn }) : t('dm.tool.surfaceOff'),
          run: () => {
            const n = SURF_CYCLE[(SURF_CYCLE.indexOf(k) + 1) % SURF_CYCLE.length];
            setSurfKind(n);
            if (brush?.mode === 'surface') setBrush({ ...brush, surface: n });
          },
        };
        return {
          icon: 'icon_dm_surface', label: t('dm.tool.surface'), short: `${t('dm.tool.surface')}: ${kn}`, off: !live, on: brush?.mode === 'surface',
          tip: !live ? t('dm.tool.surfaceOff') : k === 'clear' ? t('dm.tool.surfaceClearTip') : t('dm.tool.surfaceTip', { kind: kn }),
          run: () => setBrush(brush?.mode === 'surface' ? null : { mode: 'surface', size: cells(size), surface: k }),
        };
      }
      case 'restore': return {
        icon: 'icon_dm_restore', label: t('dm.tool.restore'), off: !target,
        tip: target ? t('dm.tool.restoreTip', { name: target.sheet.name }) : t('dm.tool.restorePick'),
        run: () => target && send({ type: 'restoreEconomy', char: target.id, what: 'all' }),
      };
    }
    return undefined;
  };
  const slots = pages[pg];

  // keys 1-8: the open page's first row
  // a group slot opens its dropdown above itself; again (or Esc, or a pick) closes it
  const toggleFly = (g: string, el: Element | null) => {
    const bar = ref.current?.getBoundingClientRect(), r = el?.getBoundingClientRect();
    setTip(null);
    setFly(f => (f?.group === g ? null : { group: g, left: r && bar ? r.left - bar.left : 0 }));
  };
  const latest = useRef({ slots, def, toggleFly, bar });
  latest.current = { slots, def, toggleFly, bar };
  useEffect(() => {
    if (!fly) return;
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && setFly(null);
    const away = (ev: MouseEvent) => !(ev.target as HTMLElement)?.closest('.toolflyout, [data-group]') && setFly(null);
    addEventListener('keydown', esc);
    addEventListener('mousedown', away);
    return () => (removeEventListener('keydown', esc), removeEventListener('mousedown', away));
  }, [fly]);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (!latest.current.bar || (ev.target as HTMLElement)?.closest('input, textarea, select') || ev.ctrlKey || ev.altKey || ev.metaKey || !/^[1-8]$/.test(ev.key)) return;
      const { slots, def } = latest.current;
      const d = def(slots[Number(ev.key) - 1]);
      if (d?.group) latest.current.toggleFly(d.group, document.querySelector(`.toolsbar [data-slot="${Number(ev.key) - 1}"]`));
      else if (d && !d.off) d.run();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  // --bar-h: toasts, dice and the dock tabs sit above the strip
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--bar-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--bar-h');
    };
  }, [bar]);

  // drops: a tool from this page (swap), from the drawer, or an NPC from the library (a spawn slot)
  const over = (ev: DragEvent) => {
    const tps = ev.dataTransfer.types;
    if (!tps.includes(TOOL_DRAG) && !tps.includes(NPC_DRAG)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = tps.includes(TOOL_DRAG) ? 'move' : 'copy';
  };
  const dropped = (ev: DragEvent): Drag | undefined => {
    ev.preventDefault();
    const npc = ev.dataTransfer.getData(NPC_DRAG);
    return dragOf(ev) || (npc ? { tool: `npc:${npc}` } : undefined);
  };
  const drop = (i: number) => ({
    onDragOver: over,
    onDrop: (ev: DragEvent) => {
      const d = dropped(ev);
      if (d && d.from !== i) commit(p => setTool(p, pg, i, d.tool, d.from));
    },
  });
  const drag = (id: string, from?: number) => ({
    draggable: true,
    onDragStart: (ev: DragEvent) => {
      setTip(null);
      ev.dataTransfer.setData(TOOL_DRAG, JSON.stringify({ tool: id, from }));
      if (id.startsWith('npc:')) ev.dataTransfer.setData(NPC_DRAG, id.slice(4)); // onto the map: spawns there
      ev.dataTransfer.effectAllowed = 'copyMove';
    },
  });
  const drawn = (d: Def) => !!d.icon && uiHave.has(d.icon);
  const icon = (d: Def) =>
    d.npc ? <Portrait c={{ id: d.npc, kind: 'npc', side: state.library[d.npc].side, sheet: state.library[d.npc].sheet, conditions: [] }} size={36} />
      : drawn(d) ? <img src={`/assets/ui/1x/${d.icon}.png`} className="big" alt="" draggable={false} />
        : <span className="lbl">{d.short ?? d.label}</span>;
  // a toggle slot is a switch: plain frame, a lamp in its corner lit while on (modes and actions use the selected frame)
  const slotProps = (d: Def) => d.toggle
    ? { role: 'switch', 'aria-checked': !!d.on, className: `islot togslot ${d.on ? 'lit' : ''} ${d.off ? 'off' : ''}` }
    : { 'aria-pressed': d.on ?? undefined, className: `islot ${d.on ? 'on' : ''} ${d.off ? 'off' : ''}` };
  const lamp = (d: Def) => d.toggle && <i className={`lamp ${d.on ? 'lit' : ''}`} aria-hidden />;
  const hover = (d: Def, slot?: boolean) => ({ onMouseEnter: () => setTip({ ...d, slot }), onMouseLeave: () => setTip(x => (x?.label === d.label ? null : x)) });

  // a grid of tools (the drawer's groups, a group slot's dropdown): click uses, drag puts one tool on a slot
  const toolGrid = (ids: string[], pick: boolean) => (
    <div className="icongrid" style={pick ? { gridTemplateColumns: `repeat(${Math.min(ids.length, 12)}, 44px)` } : undefined}>
      {ids.map(id => (d => d && (
        <button key={id} data-tool={id} aria-label={d.label} {...slotProps(d)} {...drag(id)} {...hover(d)}
          onClick={() => { if (!d.off) d.run(); if (pick) setFly(null); }}>
          {icon(d)}
          {d.sound && <i className="sfxbadge" aria-hidden />}
          {lamp(d)}
          {d.badge && drawn(d) && <span className="n">{d.badge}</span>}
        </button>
      ))(def(id)))}
    </div>
  );

  // the tooltip sits over the bar, or over the drawer while it's open
  const tipWin = tip && (
    <div className="win col tip">
      <b>{tip.label}</b>
      <span>{tip.tip}</span>
      {tip.slot && <span className="tip-foot dim">{t('dm.tool.slotHint')}</span>}
    </div>
  );

  const quick = <QuickBar dm={dm} def={def} icon={icon} slotProps={slotProps} lamp={lamp} drawn={drawn} toolDrag={TOOL_DRAG} />;
  if (!bar) return quick;
  return (<>{quick}
    <div ref={ref} className="win row actionbar compact toolsbar" aria-label={t('dm.dock.tools')}>
      {tip && !drawer && !fly && tipWin}
      <div className="col grow barmain">
        <div className="row bartabs" role="tablist" aria-label={t('dm.tool.pages')}>
          {Array.from({ length: TOOL_PAGES }, (_, p) => (
            <button key={p} role="tab" aria-selected={pg === p} className={`bartab ${pg === p ? 'on' : ''}`} onClick={() => setPg(p)} title={t('dm.tool.pageTip')}
              onDragOver={over} onDrop={ev => { const d = dropped(ev); if (d) commit(x => addTool(x, p, d.tool)); }}>
              {isSoundPage(pages[p]) ? t('dm.tool.sfx') : isMusicPage(pages[p]) ? t('dm.tool.music') : t('dm.tool.page', { n: p + 1 })}
            </button>
          ))}
          <button className={`btn palbtn ${drawer ? 'gold' : ''}`} aria-expanded={drawer} onClick={() => setDrawer(!drawer)} title={t('dm.tool.paletteTip')}>{t('dm.tool.palette')}</button>
        </div>
        <div className="icongrid" role="tabpanel" aria-label={t('dm.tool.page', { n: pg + 1 })}>
          {slots.map((id, i) => {
            const d = def(id);
            const k = i < 8 ? <span className="k">{i + 1}</span> : null;
            if (!id || !d) return <div key={`e${i}`} className="islot empty" data-slot={i} title={t('dm.tool.emptyTip')} {...drop(i)}>{k}</div>;
            return (
              <button key={`${id}${i}`} data-slot={i} data-tool={id} aria-label={d.label} {...slotProps(d)}
                {...drop(i)} {...drag(id, i)} {...hover(d, true)}
                onDragEnd={ev => ev.dataTransfer.dropEffect === 'none' && commit(p => clearTool(p, pg, i))}
                onContextMenu={ev => ev.preventDefault()} // removing is drag-off only
                data-group={d.group} aria-haspopup={d.group ? 'true' : undefined} aria-expanded={d.group ? fly?.group === d.group : undefined}
                onClick={ev => (d.group ? toggleFly(d.group, ev.currentTarget) : !d.off && d.run())}>
                {icon(d)}
                {d.sound && <i className="sfxbadge" aria-hidden />}
                {d.group && <i className="grpbadge" aria-hidden />}
                {lamp(d)}
                {k}
                {d.badge && drawn(d) && <span className="n">{d.badge}</span>}
              </button>
            );
          })}
        </div>
      </div>
      {mixer && !drawer && <MusicPanel state={state} send={send} onClose={() => setMixer(false)} />}
      {drawer && createPortal(
        <div className="win col tooldrawer toolpanel" aria-label={t('dm.tool.palette')}>
          {tip && <div className="paneltip">{tipWin}</div>}
          <div className="row toolpanelhead">
            <span className="ttl grow">{t('dm.tool.palette')}</span>
            <button className="btn" onClick={() => setDrawer(false)} aria-label={t('dm.tool.close')}>✕</button>
          </div>
          <span className="dim">{t('dm.tool.paletteHint')}</span>
          <input className="field toolsearch" type="search" autoFocus value={query} placeholder={t('dm.tool.search')} aria-label={t('dm.tool.search')}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => (e.stopPropagation(), e.key === 'Escape' && setQuery(''))} />
          <div className="col toolgroups">
            {TOOL_GROUPS.map(({ id: g }) => {
              const label = t(`dm.group.${g}`);
              const all = members(g), whole = !!query && toolMatches(query, `group:${g}`, label, '');
              const shown = all.filter(id => (d => d && (whole || toolMatches(query, id, d.label, d.tip)))(def(id)));
              if (query && !shown.length) return null;
              const open = !!query || !folded.includes(g);
              return (
                <div key={g} className="col toolgroup">
                  <button className={`row grouphead ${open ? 'open' : ''}`} aria-expanded={open} data-group-head={g} {...drag(`group:${g}`)}
                    onMouseEnter={() => setTip({ label, tip: t('dm.group.tip'), run: () => {} })} onMouseLeave={() => setTip(null)}
                    onClick={() => setFolded(o => (o.includes(g) ? o.filter(x => x !== g) : [...o, g]))}>
                    <i className="chev" aria-hidden />{label}<span className="dim">{all.length}</span>
                  </button>
                  {open && (shown.length ? toolGrid(shown, false) : <span className="dim">{t('dm.group.empty')}</span>)}
                </div>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
      {fly && (
        <div className="win col toolflyout" style={{ left: fly.left }} aria-label={t(`dm.group.${fly.group}`)}>
          {tip && !drawer && tipWin}
          <span className="ttl">{t(`dm.group.${fly.group}`)}</span>
          {members(fly.group).length ? toolGrid(members(fly.group), true) : <span className="dim">{t('dm.group.empty')}</span>}
        </div>
      )}
    </div>
  </>);
}
