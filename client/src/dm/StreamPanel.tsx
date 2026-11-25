// The DM's Stream tab: the Twitch chat connection (read only), a switch and limits per chat hook, the
// complications waiting for the DM's OK, the word filter, and a test chat to try the commands without a
// stream. The state comes from GameState.stream (DM view only, server/stream.ts); actions go to the stream.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText, t, tm } from '../../../shared/i18n/index.ts';
import type { StreamCfg, StreamView } from '../../../shared/stream.ts';
import type { GameState } from '../../../shared/types.ts';
import { act } from '../net.ts';
import type { StreamAction } from '../../../shared/actions/index.ts';
import { Toggle } from '../toggle.tsx';
import { toast } from '../ui.tsx';

const run = async (a: StreamAction) => {
  const r = await act(a);
  if (!r.ok) toast(errorText(r));
  return r;
};
const setCfg = (cfg: Partial<StreamCfg>) => run({ type: 'streamConfig', cfg });

/** Server time now (the stream's timers count on the server's clock). */
function useServerNow(sv: StreamView | undefined) {
  const [now, setNow] = useState(Date.now());
  const off = useRef(0);
  useEffect(() => void (sv && (off.current = sv.now - Date.now())), [sv?.now]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  return now + off.current;
}

/** A number setting: typed freely, sent when the field is left or Enter is pressed. */
function NumField({ value, onSet, label, min, max, scale = 1, testId }: { value: number; onSet: (n: number) => void; label: string; min?: number; max?: number; scale?: number; testId?: string }) {
  const shown = Math.round((value / scale) * 10) / 10;
  const [v, setV] = useState(String(shown));
  useEffect(() => setV(String(shown)), [shown]);
  const commit = () => {
    const n = Number(v);
    if (Number.isFinite(n) && n !== shown) onSet(Math.round(n * scale));
    else setV(String(shown));
  };
  return (
    <label className="row" style={{ gap: 6 }}>
      <span className="grow">{label}</span>
      <input className="field" type="number" min={min} max={max} style={{ width: 64 }} value={v} data-testid={testId} aria-label={label}
        onChange={e => setV(e.target.value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && commit()} />
    </label>
  );
}

/** A list, one entry per line, sent when the field is left. */
function LinesField({ value, onSet, label, rows = 4, testId }: { value: string[]; onSet: (lines: string[]) => void; label: string; rows?: number; testId?: string }) {
  const joined = value.join('\n');
  const [v, setV] = useState(joined);
  useEffect(() => setV(joined), [joined]);
  return (
    <label className="col" style={{ gap: 2 }}>
      <span className="dim">{label}</span>
      <textarea className="field" rows={rows} value={v} data-testid={testId} aria-label={label} onChange={e => setV(e.target.value)}
        onBlur={() => v !== joined && onSet(v.split('\n').map(x => x.trim()).filter(Boolean))} />
    </label>
  );
}

function Part({ title, on, onToggle, hint, children }: { title: string; on?: boolean; onToggle?: (on: boolean) => void; hint?: string; children?: ReactNode }) {
  return (
    <div className="col card" style={{ gap: 4 }}>
      {onToggle ? <Toggle on={!!on} onChange={onToggle} label={<span className="ttl">{title}</span>} /> : <span className="ttl">{title}</span>}
      {hint && <span className="dim" style={{ fontSize: 13 }}>{hint}</span>}
      {(on ?? true) && children}
    </div>
  );
}

const secs = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000));

export function StreamPanel({ state }: { state: GameState }) {
  const sv = state.stream;
  const now = useServerNow(sv);
  const [channel, setChannel] = useState(sv?.channel || '');
  useEffect(() => void (sv?.channel && setChannel(c => c || sv.channel)), [sv?.channel]);
  if (!sv) return <span className="dim">{t('stream.st.off')}</span>;
  const c = sv.cfg;
  const st = sv.status;
  const statusText =
    st.state === 'connected' ? t('stream.st.connected', { channel: st.channel })
      : st.state === 'connecting' ? t('stream.st.connecting', { channel: st.channel })
        : st.state === 'retry' ? t('stream.st.retry', { channel: st.channel, s: secs(st.at, Date.now()) })
          : t('stream.st.off');
  const overlay = `${location.origin}/overlay`;
  return (
    <div className="col" data-testid="stream-panel" style={{ gap: 8 }}>
      <Part title={t('stream.twitch')}>
        <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), void run({ type: 'streamConnect', channel }))}>
          <input className="field grow" value={channel} placeholder={t('stream.channelPh')} aria-label={t('stream.channel')} onChange={e => setChannel(e.target.value)} />
          <button className="chip" type="submit">{t('stream.connect')}</button>
          <button className="chip" type="button" disabled={st.state === 'off'} onClick={() => void run({ type: 'streamDisconnect' })}>{t('stream.disconnect')}</button>
        </form>
        <span data-testid="stream-status" style={{ color: st.state === 'connected' ? '#9cf09c' : undefined }}>{statusText}</span>
        {st.state === 'retry' && st.error && <span className="dim">{t('stream.st.error', { error: st.error })}</span>}
        <span className="dim" style={{ fontSize: 13 }}>{t('stream.readOnly')}</span>
        <Toggle on={!!sv.paused} onChange={on => void run({ type: 'streamConfig', paused: on })} label={t('stream.pause')} />
        <span className="dim">{t('stream.active', { min: c.activeMin, n: sv.active })}</span>
        <span className="dim">{t('stream.overlay')}</span>
        <input className="field" readOnly value={overlay} aria-label={t('stream.overlay')} onFocus={e => e.target.select()} />
        <span className="dim" style={{ fontSize: 13 }}>{t('stream.overlayHint')}</span>
        <span className="dim" style={{ fontSize: 13 }}>{t('stream.commands')}</span>
      </Part>

      <VotePart sv={sv} now={now} />

      <Part title={t('stream.cheers')} on={c.cheers} onToggle={v => void setCfg({ cheers: v })} hint={t('stream.cheersOn')}>
        <NumField label={t('stream.needMin')} value={c.cheerMin} min={1} onSet={n => void setCfg({ cheerMin: n })} />
        <NumField label={t('stream.needPct')} value={c.cheerPct} min={0} max={100} onSet={n => void setCfg({ cheerPct: n })} />
        {sv.cheers.length ? sv.cheers.map(x => <span key={x.char}>{x.given ? t('stream.cheerGiven', { name: x.name }) : t('stream.cheerRow', { name: x.name, n: x.n, need: x.need })}</span>)
          : <span className="dim">{t('stream.cheerWait')}</span>}
      </Part>

      <Part title={t('stream.chaos')} on={c.chaos} onToggle={v => void setCfg({ chaos: v })} hint={t('stream.chaosOn')}>
        <NumField label={t('stream.needMin')} value={c.chaosMin} min={1} onSet={n => void setCfg({ chaosMin: n })} />
        <NumField label={t('stream.needPct')} value={c.chaosPct} min={0} max={100} onSet={n => void setCfg({ chaosPct: n })} />
        <NumField label={t('stream.rest')} value={c.chaosCooldownS} scale={60} min={0} onSet={n => void setCfg({ chaosCooldownS: n })} />
        <Toggle on={c.chaosApproval} onChange={v => void setCfg({ chaosApproval: v })} label={t('stream.approval')} />
        <span data-testid="stream-meter">{sv.chaos.coolUntil && sv.chaos.coolUntil > now ? t('stream.resting', { s: secs(sv.chaos.coolUntil, now) }) : t('stream.meter', { n: sv.chaos.fill, need: sv.chaos.need })}</span>
        {sv.pending.length > 0 && (
          <div className="col" style={{ gap: 4 }} data-testid="stream-pending">
            <span className="ttl">{t('stream.pending')}</span>
            {sv.pending.map(p => (
              <div key={p.id} className="col" style={{ gap: 2 }}>
                <span>{p.text}</span>
                <div className="row" style={{ gap: 4 }}>
                  <button className="chip on" onClick={() => void run({ type: 'streamApprove', id: p.id, ok: true })}>{t('stream.approve')}</button>
                  <button className="chip" onClick={() => void run({ type: 'streamApprove', id: p.id, ok: false })}>{t('stream.drop')}</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {sv.latest && <span className="dim">{t('stream.latest', { text: sv.latest.text })}</span>}
        <LinesField label={t('stream.list')} value={sv.complications} rows={6} onSet={l => void run({ type: 'streamConfig', complications: l })} />
      </Part>

      <Part title={t('stream.suggest')} on={c.suggest} onToggle={v => void setCfg({ suggest: v })} hint={t('stream.suggestOn')}>
        <NumField label={t('stream.suggestWait')} value={c.suggestCooldownS} scale={60} min={0} onSet={n => void setCfg({ suggestCooldownS: n })} />
        <NumField label={t('stream.suggestShow')} value={c.suggestShow} min={1} max={10} onSet={n => void setCfg({ suggestShow: n })} />
        {sv.suggestions.length ? [...sv.suggestions].reverse().map(s => (
          <div key={s.id} className="row" style={{ gap: 4 }}>
            <span className="grow"><b>{s.name}:</b> {s.text}</span>
            <button className="icon-btn" aria-label={t('stream.remove')} title={t('stream.remove')} onClick={() => void run({ type: 'streamSuggestRemove', id: s.id })}>✕</button>
          </div>
        )) : <span className="dim">{t('stream.none')}</span>}
      </Part>

      <Part title={t('stream.names')} on={c.names} onToggle={v => void setCfg({ names: v })} hint={t('stream.namesOn')}>
        <span data-testid="stream-pool">{t('stream.poolN', { n: sv.pool.length })}{sv.pool.length ? `: ${sv.pool.slice(0, 20).map(p => p.name).join(', ')}${sv.pool.length > 20 ? ', ...' : ''}` : ''}</span>
        {sv.pool.length > 0 && <button className="chip" style={{ alignSelf: 'flex-start' }} onClick={() => void run({ type: 'streamPoolClear' })}>{t('stream.clear')}</button>}
      </Part>

      <Part title={t('stream.bets')} on={c.bets} onToggle={v => void setCfg({ bets: v })} hint={t('stream.betsOn')}>
        <NumField label={t('stream.points')} value={c.betPoints} min={1} onSet={n => void setCfg({ betPoints: n })} />
        {!sv.betsOpen ? <span className="dim">{t('stream.betsClosed')}</span> : sv.bets.length > 0 && <span>{t('stream.betsNow', { list: sv.bets.map(b => `${b.name} ${b.n}`).join(', ') })}</span>}
        <span className="ttl">{t('stream.board')}</span>
        {Object.keys(sv.board).length ? (
          <ol style={{ margin: 0, paddingLeft: 22 }}>
            {Object.values(sv.board).sort((a, b) => b.points - a.points).slice(0, 10).map(r => <li key={r.name}>{r.name}: {t('stream.ov.pts', { n: r.points })}</li>)}
          </ol>
        ) : <span className="dim">{t('stream.none')}</span>}
        {Object.keys(sv.board).length > 0 && <button className="chip" style={{ alignSelf: 'flex-start' }} onClick={() => void run({ type: 'streamBoardReset' })}>{t('stream.reset')}</button>}
      </Part>

      <Part title={t('stream.safety')}>
        <LinesField label={t('stream.filter')} value={sv.filter} testId="stream-filter" onSet={l => void run({ type: 'streamConfig', filter: l })} />
        <LinesField label={t('stream.ignored')} value={sv.ignored} rows={2} onSet={l => void run({ type: 'streamConfig', ignored: l })} />
        <NumField label={t('stream.cmdWait')} value={c.cmdCooldownS} min={0} max={60} onSet={n => void setCfg({ cmdCooldownS: n })} />
        <NumField label={t('stream.aiPerMin')} value={c.aiPerMin} min={1} max={30} onSet={n => void setCfg({ aiPerMin: n })} />
        <NumField label={t('stream.activeMin')} value={c.activeMin} min={1} max={30} onSet={n => void setCfg({ activeMin: n })} />
      </Part>

      <TestChat sv={sv} />
    </div>
  );
}

function VotePart({ sv, now }: { sv: StreamView; now: number }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [seconds, setSeconds] = useState('60');
  const v = sv.vote;
  const total = v ? v.options.reduce((n, o) => n + o.n, 0) : 0;
  const start = async () => {
    const r = await run({ type: 'streamVote', question, options: options.split('\n').map(x => x.trim()).filter(Boolean), seconds: Number(seconds) });
    if (r.ok) (setQuestion(''), setOptions(''));
  };
  return (
    <Part title={t('stream.votes')} on={sv.cfg.votes} onToggle={on => void setCfg({ votes: on })} hint={t('stream.votesOn')}>
      {v ? (
        <div className="col" style={{ gap: 2 }} data-testid="stream-vote">
          <b>{v.question}</b>
          {v.options.map((o, i) => (
            <span key={i} style={{ color: v.won?.includes(i) ? 'var(--gold)' : undefined }}>{i + 1}. {o.text}: {t('stream.voteN', { n: o.n })}</span>
          ))}
          <span className="dim">{v.done ? t('stream.voteDone') : t('stream.voteLeft', { s: secs(v.endsAt, now) })} · {t('stream.voteN', { n: total })}</span>
          {!v.done && (
            <div className="row" style={{ gap: 4 }}>
              <button className="chip" onClick={() => void run({ type: 'streamVoteEnd' })}>{t('stream.endVote')}</button>
              <button className="chip" onClick={() => void run({ type: 'streamVoteEnd', cancel: true })}>{t('stream.cancelVote')}</button>
            </div>
          )}
        </div>
      ) : (
        <form className="col" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), void start())}>
          <input className="field" value={question} placeholder={t('stream.question')} aria-label={t('stream.question')} onChange={e => setQuestion(e.target.value)} />
          <textarea className="field" rows={3} value={options} placeholder={t('stream.options')} aria-label={t('stream.options')} onChange={e => setOptions(e.target.value)} />
          <div className="row" style={{ gap: 4 }}>
            <label className="row grow" style={{ gap: 4 }}>{t('stream.seconds')} <input className="field" type="number" min={10} max={300} style={{ width: 64 }} value={seconds} onChange={e => setSeconds(e.target.value)} aria-label={t('stream.seconds')} /></label>
            <button className="chip" type="submit">{t('stream.startVote')}</button>
          </div>
        </form>
      )}
    </Part>
  );
}

function TestChat({ sv }: { sv: StreamView }) {
  const [name, setName] = useState('viewer1');
  const [mod, setMod] = useState(false);
  const [text, setText] = useState('');
  const sendLine = async () => {
    if (!text.trim()) return;
    const r = await run({ type: 'streamChat', name, text, mod: mod || undefined });
    if (r.ok) setText('');
  };
  return (
    <Part title={t('stream.test')} hint={t('stream.testHint')}>
      <form className="col" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), void sendLine())}>
        <div className="row" style={{ gap: 4 }}>
          <input className="field grow" value={name} aria-label={t('stream.viewer')} placeholder={t('stream.viewer')} onChange={e => setName(e.target.value)} />
          <Toggle on={mod} onChange={setMod} label={t('stream.mod')} />
        </div>
        <div className="row" style={{ gap: 4 }}>
          <input className="field grow" value={text} aria-label={t('stream.line')} placeholder="!cheer Wen" onChange={e => setText(e.target.value)} />
          <button className="chip" type="submit">{t('stream.send')}</button>
        </div>
      </form>
      <span className="ttl">{t('stream.recent')}</span>
      <div className="col" data-testid="stream-recent" style={{ gap: 1, maxHeight: 220, overflowY: 'auto' }}>
        {sv.recent.length ? [...sv.recent].reverse().map((r, i) => (
          <span key={`${r.t}-${i}`} style={{ fontSize: 14 }}><b>{r.name}:</b> {r.text}{r.note ? <span className="dim"> · {tm(r.note)}</span> : null}</span>
        )) : <span className="dim">{t('stream.none')}</span>}
      </div>
    </Part>
  );
}
