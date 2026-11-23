// The BG3-style pixel tooltip (the action bar's `.tip` look) as a floating box: drawn into document.body
// (fixed) so a scroll box or a transformed window never clips it or grows scroll bars, placed beside the
// hovered/focused thing (right, or left when there's no room) and kept on screen. Used by item tooltips
// (shop/itemui.tsx) and character creation (create/tips.tsx).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ui from '../../assets/ui/elements.json';

const HAVE = new Set(Object.keys((ui as { elements: Record<string, unknown> }).elements));
/** A pixel-kit icon's url when it is drawn (ids from assets/ui/elements.json). */
export const kitIcon = (id: string) => (HAVE.has(id) ? `/assets/ui/1x/${id}.png` : undefined);

/** Floats `children` (one or more `.tip` boxes, see TipBox) beside `at`, a screen rect. */
export function PixelTip({ at, children }: { at: DOMRect; children: ReactNode }) {
  const fit = (el: HTMLDivElement | null) => {
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, gap = 12;
    const left = at.right + gap + w <= innerWidth - 8 ? at.right + gap : at.left - gap - w;
    el.style.left = `${Math.max(8, Math.min(left, innerWidth - 8 - w))}px`;
    el.style.top = `${Math.max(8, Math.min(at.top - 8, innerHeight - 8 - h))}px`;
    el.style.visibility = 'visible';
  };
  return createPortal(<div className="pixeltip" role="tooltip" ref={fit}>{children}</div>, document.body);
}

/** The framed box: big name, gold category line, the icon on the top-right corner, then the body. */
export function TipBox({ title, cat, src, big, children, className = '' }: { title: ReactNode; cat?: ReactNode; src?: string; big?: boolean; children?: ReactNode; className?: string }) {
  return (
    <div className={`win col tip itip ${className}`}>
      {src && <img className={`tip-icon ${big ? 'big' : ''}`} src={src} alt="" />}
      <b>{title}</b>
      {cat && <span className="tip-cat">{cat}</span>}
      {children}
    </div>
  );
}

/** Hover/focus tooltips for a group of things: `on(render)` gives the handlers, `node` is the open tip.
 *  The open tip follows re-renders (a score changed by a click while hovered): `on` calls are numbered in
 *  render order and the tip shows the latest render of its number. Scrolling anywhere closes it (the rect
 *  it was placed by is stale then). */
export function usePixelTip() {
  const [tip, setTip] = useState<{ n: number; render: () => ReactNode; r: DOMRect } | null>(null);
  const renders = useRef<(() => ReactNode)[]>([]);
  renders.current = [];
  useEffect(() => {
    if (!tip) return;
    const close = () => setTip(null);
    addEventListener('scroll', close, true);
    return () => removeEventListener('scroll', close, true);
  }, [tip]);
  const on = (render: () => ReactNode) => {
    const n = renders.current.push(render) - 1;
    const show = (e: { currentTarget: Element }) => setTip({ n, render, r: e.currentTarget.getBoundingClientRect() });
    const hide = () => setTip(null);
    return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
  };
  return { on, node: tip && <Live at={tip.r} get={() => (renders.current[tip.n] || tip.render)()} /> };
}
// a child component: it renders after the parent's body, when this render's `on` calls are all in
const Live = ({ at, get }: { at: DOMRect; get: () => ReactNode }) => <PixelTip at={at}>{get()}</PixelTip>;
