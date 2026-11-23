// The DM's tools strip, docked on the map's bottom edge like the compact action bar: fog of war and walls
// brushes (drag on the map), spawning NPCs by drag and drop, and the soundboard.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { SFX } from '../../../shared/sfx.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { type Brush, NPC_DRAG } from '../map/api.ts';
import { Portrait, send } from '../ui.tsx';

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

/** Makes an element a drag source for an NPC from the library (drop it on the map to place it). */
export const npcDrag = (id: Id) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(NPC_DRAG, id);
    e.dataTransfer.effectAllowed = 'copy';
  },
});

export function ToolsBar({ state, brush, setBrush, hidden, setHidden }: { state: GameState; brush: Brush | null; setBrush: (b: Brush | null) => void; hidden: boolean; setHidden: (h: boolean) => void }) {
  const [size, setSize] = useState(brush?.size || 1);
  const npcs = Object.values(state.library);
  const [npc, setNpc] = useState(npcs[0]?.id || '');
  const sc = state.scenes[state.activeScene];
  const tool = (mode: Brush['mode']) => ({
    className: `chip ${brush?.mode === mode ? 'on' : ''}`,
    'aria-pressed': brush?.mode === mode,
    onClick: () => setBrush(brush?.mode === mode ? null : { mode, size }),
    title: t(`dm.tool.${mode}Tip`),
  });
  const pickSize = (n: number) => (setSize(n), brush && setBrush({ ...brush, size: n }));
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
  }, []);
  const lib = state.library[npc];
  return (
    <div ref={ref} className="win row actionbar compact toolsbar" aria-label={t('dm.dock.tools')}>
      <div className="col toolgrp">
        <span className="ttl">{t('dm.tool.fog')}{sc?.fog ? '' : ` · ${t('dm.tool.fogOff')}`}</span>
        <div className="row"><button {...tool('reveal')}>{t('dm.tool.reveal')}</button><button {...tool('hide')}>{t('dm.tool.hide')}</button></div>
        <div className="row">
          <button className="chip" onClick={() => send({ type: 'fog', all: 'reveal' })} title={t('dm.tool.revealAllTip')}>{t('dm.tool.revealAll')}</button>
          <button className="chip" onClick={() => send({ type: 'fog', all: 'hide' })} title={t('dm.tool.fogAllTip')}>{t('dm.tool.fogAll')}</button>
        </div>
      </div>
      <div className="col toolgrp">
        <span className="ttl">{t('dm.tool.walls')}</span>
        <div className="row"><button {...tool('wall')}>{t('dm.tool.wall')}</button><button {...tool('erase')}>{t('dm.tool.erase')}</button></div>
        <div className="row" role="group" aria-label={t('dm.tool.size')} title={t('dm.tool.size')}>
          {[1, 3, 5].map(n => <button key={n} className={`chip ${size === n ? 'on' : ''}`} aria-pressed={size === n} onClick={() => pickSize(n)}>{n}×{n}</button>)}
        </div>
      </div>
      <div className="col toolgrp">
        <span className="ttl">{t('dm.tool.spawn')}</span>
        <div className="row">
          {lib && <span {...npcDrag(lib.id)} className="spawn" title={t('dm.tool.spawnTip')}><Portrait c={{ id: lib.id, kind: 'npc', side: lib.side, sheet: lib.sheet, conditions: [] }} size={30} /></span>}
          <select className="field" value={npc} onChange={e => setNpc(e.target.value)} aria-label={t('dm.tool.spawn')}>
            {npcs.map(n => <option key={n.id} value={n.id}>{n.sheet.name}</option>)}
          </select>
        </div>
        <label className="row dim"><input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} /> {t('dm.tool.hidden')}</label>
      </div>
      <div className="col toolgrp">
        <span className="ttl">{t('dm.tool.sfx')}</span>
        <div className="sfxgrid">
          {SFX.map(n => <button key={n} className="chip" onClick={() => send({ type: 'sfx', name: n })}>{t(`sfx.${n}`)}</button>)}
        </div>
      </div>
    </div>
  );
}
