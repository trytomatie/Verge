// Handouts: the DM makes a picture and/or a text (letter, note, wanted poster) and shows it to everyone or
// to chosen players. On their screen it pops up in a pixel-framed window (a picture fit to the window and
// zoomable, a text on parchment); the Handouts list in their menu opens past ones again.
import { useEffect, useRef, useState } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import type { GameState, Handout } from '../../../shared/types.ts';
import { send } from '../ui.tsx';

const SEEN = 'verge.handoutsSeen';
const loadSeen = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(SEEN) || '{}') || {};
  } catch {
    return {};
  }
};

/** The handout to pop up: the newest one shown since this browser last saw it (older unseen ones only
 *  go to the list, so a new device doesn't open a stack of windows). */
export function useHandoutPopup(state: GameState) {
  const [open, setOpen] = useState<string | null>(null);
  const sig = (state.handouts || []).map(h => `${h.id}:${h.shown}`).join();
  useEffect(() => {
    const seen = loadSeen(), list = (state.handouts || []).filter(h => h.shown);
    const fresh = list.filter(h => h.shown! > (seen[h.id] || 0)).sort((a, b) => b.shown! - a.shown!)[0];
    if (!fresh) return;
    for (const h of list) seen[h.id] = h.shown!;
    try {
      localStorage.setItem(SEEN, JSON.stringify(seen));
    } catch {
      /* private mode */
    }
    setOpen(fresh.id);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = open ? state.handouts?.find(x => x.id === open) : undefined;
  return { handout: h, open: setOpen };
}

/** A handout in its window: Esc or the backdrop closes it; pictures zoom with the wheel or the buttons. */
export function HandoutWindow({ h, onClose }: { h: Handout; onClose: () => void }) {
  const [zoom, setZoom] = useState(1); // 1 = fit to the window
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopImmediatePropagation(), onClose());
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [onClose]);
  useEffect(() => setZoom(1), [h.id]);
  const step = (k: number) => setZoom(z => Math.max(1, Math.min(6, Math.round(z * k * 100) / 100)));
  return (
    <div className="handout-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col handout" role="dialog" aria-label={h.title}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="ttl">{h.title}</span>
          <span className="row" style={{ gap: 4 }}>
            {h.image && (
              <>
                <button className="chip" onClick={() => step(1 / 1.5)} disabled={zoom <= 1} aria-label={t('ho.zoomOut')}>−</button>
                <button className="chip" onClick={() => setZoom(1)} disabled={zoom === 1}>{t('ho.fit')}</button>
                <button className="chip" onClick={() => step(1.5)} disabled={zoom >= 6} aria-label={t('ho.zoomIn')}>+</button>
              </>
            )}
            <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
          </span>
        </div>
        {h.image && (
          <div ref={box} className={`handout-img ${zoom > 1 ? 'zoomed' : ''}`} onWheel={e => step(e.deltaY < 0 ? 1.25 : 0.8)}>
            <img src={h.image} alt={h.title} draggable={false} style={zoom > 1 ? { width: `${zoom * 100}%`, maxWidth: 'none', maxHeight: 'none' } : undefined} />
          </div>
        )}
        {h.text && <div className="parchment">{h.text}</div>}
      </div>
    </div>
  );
}

/** The player's list of handouts shown to them (newest first). */
export function HandoutList({ state, onOpen, onClose }: { state: GameState; onOpen: (id: string) => void; onClose: () => void }) {
  const list = [...(state.handouts || [])].sort((a, b) => (b.shown || 0) - (a.shown || 0));
  return (
    <div className="win col handoutlist" aria-label={t('ho.title')}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('ho.title')}</span><button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button></div>
      {!list.length && <span className="dim">{t('ho.none')}</span>}
      {list.map(h => (
        <button key={h.id} className="chip row" style={{ textAlign: 'left' }} onClick={() => onOpen(h.id)}>
          <span className="grow">{h.title}</span>
          <span className="dim">{h.image ? t('ho.picture') : t('ho.letter')}</span>
        </button>
      ))}
    </div>
  );
}

/** The DM's handouts: make one (title, text, picture upload), show it to everyone or chosen players, remove. */
export function HandoutsPanel({ state }: { state: GameState }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [to, setTo] = useState<Record<string, string[]>>({}); // handout -> chosen players (none = everyone)
  const [view, setView] = useState<string | null>(null);
  const players = Object.values(state.players);

  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`/api/maps?name=${encodeURIComponent(title || file.name.replace(/\.\w+$/, '') || 'handout')}`, { method: 'POST', body: file, headers: { 'content-type': file.type } });
      const d = await r.json();
      if (!r.ok) setError(d.error || t('err.refused'));
      else setImage(d.url);
    } catch {
      setError(t('err.disconnected'));
    }
    setBusy(false);
  };
  const create = async (show: boolean) => {
    const r = await send({ type: 'handoutCreate', title, text, image, show });
    if (!r.ok) return setError(errorText(r) || t('err.refused'));
    setTitle('');
    setText('');
    setImage(undefined);
    setError('');
  };
  const viewing = view ? state.handouts?.find(h => h.id === view) : undefined;
  return (
    <div className="col">
      <span className="ttl">{t('ho.new')}</span>
      <input className="field" maxLength={80} placeholder={t('ho.name')} aria-label={t('ho.name')} value={title} onChange={e => setTitle(e.target.value)} />
      <textarea className="field" rows={4} maxLength={4000} placeholder={t('ho.textPh')} aria-label={t('ho.text')} value={text} onChange={e => setText(e.target.value)} />
      <div className="row">
        <label className="btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
          {busy ? t('ho.uploading') : image ? t('ho.replace') : t('ho.upload')}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
        {image && <img className="handout-thumb" src={image} alt="" />}
        {image && <button className="icon-btn" onClick={() => setImage(undefined)} aria-label={t('ho.remove')}>✕</button>}
      </div>
      {error && <span className="dim" style={{ color: '#fca5a5' }}>{error}</span>}
      <div className="row">
        <button className="btn" disabled={busy || (!text.trim() && !image)} onClick={() => create(false)}>{t('ho.create')}</button>
        <button className="btn gold" disabled={busy || (!text.trim() && !image)} onClick={() => create(true)}>{t('ho.createShow')}</button>
      </div>
      <span className="ttl">{t('ho.title')}</span>
      {!state.handouts?.length && <span className="dim">{t('ho.none')}</span>}
      {[...(state.handouts || [])].reverse().map(h => {
        const pick = to[h.id] || [];
        const toggle = (id: string) => setTo(p => ({ ...p, [h.id]: pick.includes(id) ? pick.filter(x => x !== id) : [...pick, id] }));
        return (
          <div key={h.id} className="col chip handoutrow">
            <div className="row">
              <button className="icon-btn grow" style={{ textAlign: 'left' }} onClick={() => setView(h.id)} title={t('ho.preview')}><b>{h.title}</b></button>
              <span className="dim">{!h.shown ? t('ho.notShown') : h.to ? t('ho.shownTo', { names: h.to.map(id => state.players[id]?.name || '?').join(', ') }) : t('ho.shownAll')}</span>
            </div>
            <div className="row wrap">
              {players.map(p => (
                <label key={p.id} className="row" style={{ gap: 3 }}><input type="checkbox" checked={pick.includes(p.id)} onChange={() => toggle(p.id)} />{p.name}</label>
              ))}
            </div>
            <div className="row">
              <button className="btn gold" onClick={() => send({ type: 'handoutShow', id: h.id, to: pick.length ? pick : undefined })}>{pick.length ? t('ho.showTo', { n: pick.length }) : t('ho.showAll')}</button>
              <button className="btn" onClick={() => send({ type: 'handoutRemove', id: h.id })}>{t('ho.remove')}</button>
            </div>
          </div>
        );
      })}
      {viewing && <HandoutWindow h={viewing} onClose={() => setView(null)} />}
    </div>
  );
}
