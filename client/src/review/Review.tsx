// Dev review tool (only with --dev: main.tsx loads it when import.meta.env.DEV). F9 or the corner button opens a
// transparent overlay over the whole page: pins (click), boxes (drag), a note on each, a note for the whole review;
// Save posts a screenshot with the marks plus review.json to /api/dev/review (server/review.ts), which writes
// reviews/<time>[-slug]/ for Claude to read. Pure helpers in pure.ts, the screenshot in capture.ts.
// shortcut: English only (a dev tool, never in a production build).
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useGame } from '../net.ts';
import { capturePage, withMarks } from './capture.ts';
import { boxOf, excerpt, gameContext, makeLogRing, mapTarget, pageOf, selectorPath, slugSource, type MapHit } from './pure.ts';
import './review.css';

// recent console errors and warnings from page load (the module loads right after main.tsx starts)
const ring = makeLogRing(20);
for (const level of ['error', 'warn'] as const) {
  const orig = console[level].bind(console);
  console[level] = (...a: unknown[]) => (ring.push(level, a), orig(...a));
}
window.addEventListener('error', e => ring.push('error', [`${e.message} (${e.filename}:${e.lineno})`]));
window.addEventListener('unhandledrejection', e => ring.push('error', ['unhandled rejection:', e.reason]));

type Hook = { canvas?: HTMLCanvasElement; at?: (x: number, y: number) => MapHit; sel?: () => { selected: string | null; myToken: string | null } };
const hook = () => (window as unknown as { __vergeMap?: Hook }).__vergeMap;

type Mark = { id: number; kind: 'pin' | 'box'; x: number; y: number; w?: number; h?: number; note: string };
type Tool = 'pin' | 'box';

/** What is under a page point, overlay excluded: the element and, on the map, the square and token. */
function targetAt(x: number, y: number, root: HTMLElement, state: Parameters<typeof mapTarget>[1]) {
  const el = document.elementsFromPoint(x - scrollX, y - scrollY).find(e => !root.contains(e)) as HTMLElement | undefined;
  if (!el) return { element: null };
  const h = hook();
  const r = el.getBoundingClientRect();
  return {
    element: {
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      classes: typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean) : [],
      role: el.getAttribute('role') || undefined,
      ariaLabel: el.getAttribute('aria-label') || undefined,
      title: el.getAttribute('title') || undefined,
      text: excerpt(el.innerText ?? el.textContent, 120) || undefined,
      selector: selectorPath(el),
      component: componentOf(el),
      rect: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
    },
    map: h?.canvas && el === h.canvas && h.at ? mapTarget(h.at(x - scrollX, y - scrollY), state) : undefined,
  };
}

/** The nearest React component's name (dev builds keep function names); walks up to an element React made. */
function componentOf(el: Element | null): string | undefined {
  for (let e = el; e; e = e.parentElement) {
    const key = Object.keys(e).find(k => k.startsWith('__reactFiber$'));
    if (!key) continue;
    for (let f = (e as unknown as Record<string, { type?: unknown; return?: unknown }>)[key]; f; f = f.return as typeof f) {
      const t = f.type as { displayName?: string; name?: string; render?: { name?: string }; type?: { name?: string } } | string | undefined;
      if (typeof t === 'function') return (t as { displayName?: string }).displayName || (t as { name: string }).name || undefined;
      if (t && typeof t === 'object' && (t.render?.name || t.type?.name)) return t.render?.name || t.type?.name;
    }
    return undefined;
  }
  return undefined;
}

function ReviewTool({ root }: { root: HTMLElement }) {
  const { state, me } = useGame();
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>('pin');
  const [marks, setMarks] = useState<Mark[]>([]);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const move = useRef<{ id: number; dx: number; dy: number; moved: boolean; sx: number; sy: number } | null>(null);

  // F9 opens and closes; Esc closes (or ends a note edit); while open, keys don't reach the app
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const inReview = root.contains(e.target as Node);
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && !inReview && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (e.key === 'F9' && !typing) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(o => !o);
        setEditing(null);
        return;
      }
      if (!openRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (editingRef.current !== null) setEditing(null);
        else setOpen(false);
        return;
      }
      if (!inReview) e.stopPropagation(); // WASD and other app keys stay off while marking
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [root]);
  const openRef = useRef(open), editingRef = useRef(editing);
  openRef.current = open;
  editingRef.current = editing;

  const page = (e: { clientX: number; clientY: number }) => ({ x: e.clientX + scrollX, y: e.clientY + scrollY });

  const add = (m: Omit<Mark, 'id' | 'note'>) => {
    const id = nextId.current++;
    setMarks(ms => [...ms, { ...m, id, note: '' }]);
    setEditing(id);
  };

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    setEditing(null);
    const p = page(e);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const moveOn = (e: React.PointerEvent) => {
    const p = page(e);
    if (move.current) {
      const mv = move.current;
      if (Math.abs(e.clientX - mv.sx) + Math.abs(e.clientY - mv.sy) > 3) mv.moved = true;
      if (mv.moved) setMarks(ms => ms.map(m => (m.id === mv.id ? { ...m, x: p.x - mv.dx, y: p.y - mv.dy } : m)));
      return;
    }
    if (drag) setDrag({ ...drag, x1: p.x, y1: p.y });
  };
  const up = (e: React.PointerEvent) => {
    if (move.current) {
      const mv = move.current;
      move.current = null;
      if (!mv.moved) setEditing(mv.id);
      return;
    }
    if (!drag) return;
    const p = page(e), b = boxOf(drag.x0, drag.y0, p.x, p.y);
    setDrag(null);
    if (tool === 'box' && b.w > 6 && b.h > 6) add({ kind: 'box', ...b });
    else add({ kind: 'pin', x: drag.x0, y: drag.y0 });
  };
  const grab = (m: Mark) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    root.querySelector<HTMLElement>('.rv-layer')?.setPointerCapture(e.pointerId);
    const p = page(e);
    move.current = { id: m.id, dx: p.x - m.x, dy: p.y - m.y, moved: false, sx: e.clientX, sy: e.clientY };
  };

  const setMarkNote = (id: number, text: string) => setMarks(ms => ms.map(m => (m.id === id ? { ...m, note: text } : m)));
  const remove = (id: number) => (setMarks(ms => ms.filter(m => m.id !== id)), setEditing(null));

  async function save() {
    setBusy(true);
    setEditing(null);
    setStatus('Saving...');
    try {
      await new Promise(r => setTimeout(r, 30)); // let the closed note field leave the screen
      const numbered = marks.map((m, i) => ({ ...m, n: i + 1 }));
      const h = hook();
      const out = numbered.map(m => {
        const cx = m.kind === 'box' ? m.x + (m.w || 0) / 2 : m.x, cy = m.kind === 'box' ? m.y + (m.h || 0) / 2 : m.y;
        const target = targetAt(cx, cy, root, state);
        const corners = m.kind === 'box' && target.map && h?.at ? { from: h.at(m.x - scrollX, m.y - scrollY).square, to: h.at(m.x + (m.w || 0) - scrollX, m.y + (m.h || 0) - scrollY).square } : undefined;
        return { n: m.n, kind: m.kind, x: Math.round(m.x), y: Math.round(m.y), ...(m.kind === 'box' ? { w: Math.round(m.w || 0), h: Math.round(m.h || 0) } : {}), note: m.note, target: corners ? { ...target, squares: corners } : target };
      });
      const dpr = window.devicePixelRatio || 1;
      const shot = await capturePage();
      const marked = withMarks(shot.canvas, numbered, shot.canvas.width / window.innerWidth);
      const review = {
        createdAt: new Date().toISOString(),
        url: location.href.replace(/([?&]key=)[^&]+/, '$1(hidden)'),
        page: pageOf(location.pathname, me?.role),
        role: me?.role ?? null,
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr },
        note,
        marks: out,
        context: {
          ...gameContext(state, me, h?.sel?.() ?? null),
          me: me ? { role: me.role, id: me.id ?? null, name: me.name ?? null } : null,
          client: { userAgent: navigator.userAgent }, // the server adds its git commit
          console: ring.lines,
          captureProblems: shot.problems,
        },
      };
      const res = await fetch('/api/dev/review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: slugSource(note), shot: marked.toDataURL('image/png'), clean: shot.canvas.toDataURL('image/png'), review }),
      });
      const r = await res.json().catch(() => ({}));
      setStatus(res.ok ? `Saved: ${r.rel}` : `Not saved: ${r.error || res.status}`);
    } catch (e) {
      setStatus(`Not saved: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  // the stream page is OBS's picture: no corner button there (F9 still works)
  if (!open)
    return location.pathname === '/stream' ? null : (
      <button className="rv-corner" title="Review tool (F9)" onClick={() => setOpen(true)}>
        Review
      </button>
    );
  const live = drag && tool === 'box' ? boxOf(drag.x0, drag.y0, drag.x1, drag.y1) : null;
  const edit = marks.find(m => m.id === editing);
  return (
    <div className={'rv-on' + (busy ? ' rv-busy' : '')}>
      <div className="rv-layer" onPointerDown={down} onPointerMove={moveOn} onPointerUp={up} style={{ cursor: tool === 'box' ? 'crosshair' : 'cell' }}>
        {marks.map((m, i) =>
          m.kind === 'box' ? (
            <div key={m.id} className="rv-box" style={{ left: m.x - scrollX, top: m.y - scrollY, width: m.w, height: m.h }}>
              <span className="rv-num" onPointerDown={grab(m)}>{i + 1}{m.note ? '. ' + m.note : ''}</span>
            </div>
          ) : (
            <div key={m.id} className="rv-pin" style={{ left: m.x - scrollX, top: m.y - scrollY }} onPointerDown={grab(m)}>
              <span>{i + 1}</span>
              {m.note && <em>{m.note}</em>}
            </div>
          ),
        )}
        {live && <div className="rv-box rv-live" style={{ left: live.x - scrollX, top: live.y - scrollY, width: live.w, height: live.h }} />}
      </div>
      {edit && (
        <div className="rv-edit" style={{ left: Math.min(edit.x - scrollX + 18, innerWidth - 300), top: Math.min(edit.y - scrollY + (edit.kind === 'box' ? (edit.h || 0) + 6 : 14), innerHeight - 50) }}>
          <input
            autoFocus
            placeholder={`Note for ${marks.indexOf(edit) + 1} (Enter)`}
            value={edit.note}
            onChange={e => setMarkNote(edit.id, e.target.value)}
            onKeyDown={e => e.key === 'Enter' && setEditing(null)}
          />
          <button className="btn rv-btn" onClick={() => remove(edit.id)} title="Delete this mark">Del</button>
        </div>
      )}
      <div className="rv-bar" onPointerDown={e => e.stopPropagation()}>
        <b>REVIEW</b>
        <button className={'btn rv-btn' + (tool === 'pin' ? ' on' : '')} onClick={() => setTool('pin')} title="Click to drop a numbered pin">Pin</button>
        <button className={'btn rv-btn' + (tool === 'box' ? ' on' : '')} onClick={() => setTool('box')} title="Drag to draw a box">Box</button>
        <button className="btn rv-btn" disabled={!marks.length} onClick={() => setMarks(ms => ms.slice(0, -1))}>Undo</button>
        <button className="btn rv-btn" disabled={!marks.length} onClick={() => (setMarks([]), setEditing(null))}>Clear</button>
        <textarea className="rv-note" placeholder="Note for the whole review" value={note} onChange={e => setNote(e.target.value)} rows={1} />
        <button className="btn rv-btn rv-save" disabled={busy} onClick={save}>Save</button>
        <button className="btn rv-btn" onClick={() => setOpen(false)} title="Close (Esc / F9)">Close</button>
        {status && <span className="rv-status">{status}</span>}
      </div>
    </div>
  );
}

/** Mounts the review tool in its own root above the app (dev only). */
export function mountReview() {
  const root = document.createElement('div');
  root.dataset.reviewRoot = '';
  root.className = 'rv-root';
  document.body.appendChild(root);
  createRoot(root).render(<ReviewTool root={root} />);
}

