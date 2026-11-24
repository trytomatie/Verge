// The OBS overlay (/overlay, no login): the running chat vote, the chaos meter, cheers, the latest complication
// and the prediction leaderboard after a fight. Polls GET /api/overlay (public stream info only, server/stream.ts)
// once a second. URL: ?widgets=vote,chaos,cheers,complication,board (default all), ?scale=1..6 (default 2),
// ?lang=en|de.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { setLang, t } from '../../../shared/i18n/index.ts';
import { OVERLAY_WIDGETS, type OverlayView } from '../../../shared/stream.ts';
import './overlay.css';

const q = new URLSearchParams(location.search);
setLang(q.get('lang') || navigator.language.slice(0, 2));
const scale = Math.max(1, Math.min(6, Math.round(Number(q.get('scale')) || 2)));
document.documentElement.style.setProperty('--s', `${scale}px`);
const asked = (q.get('widgets') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const shows = (w: (typeof OVERLAY_WIDGETS)[number]) => !asked.length || asked.includes(w);

function useOverlay() {
  const [v, setV] = useState<OverlayView | null>(null);
  const [now, setNow] = useState(Date.now());
  const off = useRef(0); // server clock - ours
  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const r = await fetch('/api/overlay', { cache: 'no-store' });
        if (r.ok && live) {
          const j = (await r.json()) as OverlayView;
          off.current = j.now - Date.now();
          setV(j);
        }
      } catch {}
      if (live) setTimeout(poll, 1000);
    };
    void poll();
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => ((live = false), clearInterval(tick));
  }, []);
  return { v, now: now + off.current };
}

function Vote({ v, now }: { v: NonNullable<OverlayView['vote']>; now: number }) {
  const total = v.options.reduce((n, o) => n + o.n, 0);
  const left = Math.max(0, Math.ceil((v.endsAt - now) / 1000));
  const result = v.done ? (!v.won?.length ? t('stream.ov.none') : v.won.length > 1 ? t('stream.ov.tie') : t('stream.ov.won', { text: v.options[v.won[0]].text })) : '';
  return (
    <div className="box vote" data-testid="ov-vote">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{t('stream.ov.vote')}</span>
        {!v.done && <span className="ttl" data-testid="ov-timer">{left}s</span>}
      </div>
      <div>{v.question}</div>
      {v.options.map((o, i) => (
        <div key={i} className={`opt ${v.won?.includes(i) ? 'won' : ''}`}>
          <div className="lbl"><span>{i + 1}. {o.text}</span><span data-testid={`ov-count-${i + 1}`}>{o.n}</span></div>
          <div className="bar"><i style={{ width: `${total ? (100 * o.n) / total : 0}%` }} /></div>
        </div>
      ))}
      <div className="dim">{v.done ? result : t('stream.ov.type')}</div>
    </div>
  );
}

function Chaos({ c, now }: { c: NonNullable<OverlayView['chaos']>; now: number }) {
  const resting = !!c.coolUntil && c.coolUntil > now;
  const cells = Math.min(c.need, 20);
  const lit = resting ? cells : Math.round((Math.min(c.fill, c.need) / c.need) * cells);
  return (
    <div className={`box chaos ${resting ? 'full' : ''}`} data-testid="ov-chaos">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{t('stream.ov.chaos')}</span>
        <span>{resting ? t('stream.ov.resting') : `${c.fill}/${c.need}`}</span>
      </div>
      <div className="meter">{Array.from({ length: cells }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} />)}</div>
      {!resting && <div className="dim">{t('stream.ov.chaosHint')}</div>}
    </div>
  );
}

function Overlay() {
  const { v, now } = useOverlay();
  if (!v || v.paused) return null;
  const pop = v.pops.at(-1);
  return (
    <div className="ov">
      {shows('vote') && v.vote && <Vote v={v.vote} now={now} />}
      {shows('chaos') && v.chaos && <Chaos c={v.chaos} now={now} />}
      {shows('cheers') && pop && (
        <div key={pop.id} className="box cheer" data-testid="ov-cheer">
          <div className="ttl">{t('stream.ov.cheer', { name: pop.name })}</div>
          <div>{t('stream.ov.cheerSub')}</div>
        </div>
      )}
      {shows('complication') && v.complication && (
        <div key={v.complication.t} className="box comp" data-testid="ov-complication">
          <div className="ttl">{t('stream.ov.complication')}</div>
          <div>{v.complication.text}</div>
        </div>
      )}
      {shows('board') && v.board && (
        <div className="box board" data-testid="ov-board">
          <div className="ttl">{t('stream.ov.board')}</div>
          {v.board.winner && <div>{t('stream.ov.lastBlow', { name: v.board.winner })}</div>}
          <ol>{v.board.rows.map((r, i) => <li key={r.name}><span>{i + 1}. {r.name}</span><span>{t('stream.ov.pts', { n: r.points })}</span></li>)}</ol>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Overlay />);
