// The player's log: a tab on the right edge that opens on hover (or Enter, for the Say box) and closes again,
// or, pinned, a panel that stays open where the player put it. The header drags it, the corner grip resizes
// it, a double-click on the header puts it back to its first place and size. Dragging or resizing the
// open tab pins it. Pin, place and size are kept per browser (logGeo.ts) and kept inside the window.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { Toggle } from '../toggle.tsx';
import { clampGeo, defaultGeo, loadLogPrefs, saveLogPrefs, type Geo, type LogPrefs } from './logGeo.ts';
import './logpanel.css';

const view = () => ({ w: innerWidth, h: innerHeight });

export function LogPanel({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const [prefs, setPrefsState] = useState<LogPrefs>(loadLogPrefs);
  const setPrefs = (p: LogPrefs) => (setPrefsState(p), saveLogPrefs(p));
  const [vp, setVp] = useState(view);
  useEffect(() => {
    const r = () => setVp(view());
    addEventListener('resize', r);
    return () => removeEventListener('resize', r);
  }, []);
  const panel = useRef<HTMLDivElement>(null);
  const geo = clampGeo(prefs.geo || defaultGeo(vp.w, vp.h), vp.w, vp.h);
  const ref = useRef({ prefs, geo });
  ref.current = { prefs, geo };

  /** Drag (move) or resize from a pointer down: follows the pointer on window, so it survives the switch
   *  from tab to pinned panel; the open tab pins once the pointer has moved a few pixels. */
  const start = (mode: 'move' | 'size') => (ev: RPointerEvent) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('.tog')) return;
    ev.preventDefault();
    const x0 = ev.clientX, y0 = ev.clientY;
    const r = panel.current?.getBoundingClientRect();
    let from: Geo | null = ref.current.prefs.pinned ? ref.current.geo : null;
    const move = (e: PointerEvent) => {
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (!from) {
        if (Math.abs(dx) + Math.abs(dy) < 4 || !r) return;
        from = { x: r.left, y: r.top, w: r.width, h: r.height };
      }
      const g = mode === 'move' ? { ...from, x: from.x + dx, y: from.y + dy } : { ...from, w: from.w + dx, h: from.h + dy };
      const v = view();
      setPrefs({ pinned: true, geo: clampGeo(g, v.w, v.h) });
    };
    const up = () => (removeEventListener('pointermove', move), removeEventListener('pointerup', up));
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  const pinned = prefs.pinned;
  return (
    <div className={`logtab ${open ? 'open' : ''} ${pinned ? 'pinned' : ''}`} onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && onClose()}>
      <span className="win ttl logtab-handle">{t('dm.log')}</span>
      <div ref={panel} className="win col logtab-panel" aria-label={t('dm.log')} style={pinned ? { left: geo.x, top: geo.y, width: geo.w, height: geo.h } : prefs.geo ? { width: geo.w, height: geo.h } : undefined}>
        <div className="row logpanel-head" title={t('pl.logMoveTip')} onPointerDown={start('move')} onDoubleClick={e => !(e.target as HTMLElement).closest('.tog') && setPrefs({ pinned, geo: undefined })}>
          <span className="ttl grow">{t('dm.log')}</span>
          <Toggle on={pinned} onChange={on => {
            setPrefs({ ...prefs, pinned: on });
            if (!on) (document.activeElement as HTMLElement | null)?.blur(); // else :focus-within keeps the tab open
          }} label={t('pl.logPin')} title={t('pl.logPinTip')} />
        </div>
        {children}
        <i className="logpanel-grip" title={t('pl.logSizeTip')} aria-hidden onPointerDown={start('size')} />
      </div>
    </div>
  );
}
