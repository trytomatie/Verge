// The app-run AI DM on the AI tab (server/aidm.ts): switch it on, pick the AI tool (Claude Code, Codex...), model,
// thinking effort and the hourly limit; check that the tool is installed and logged in (with the steps when not);
// the status (listening / thinking / offline / error, runs, last error) and a Wake button. Settings and the check
// come from /api/aidm; the live status rides in the DM's view (state.aiDm). A custom command is only set in
// ai-dm.json by hand: this page never chooses what the server runs.
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { AiDmUsage, AiDmView, GameState } from '../../../shared/types.ts';
import { Toggle } from '../toggle.tsx';
import { toast } from '../ui.tsx';

type Cli = 'claude' | 'codex' | 'gemini' | 'qwen' | 'copilot' | 'cursor' | 'custom';
type Info = {
  config: { enabled: boolean; cli: Cli; model: string; effort: string; maxPerHour: number; command?: string; hasCommand: boolean };
  view: AiDmView;
  check?: { ok: boolean; installed: boolean; loggedIn?: boolean; version?: string; problem?: 'missing' | 'login' | 'unknown' | 'testMode'; detail?: string };
  untested: boolean;
  testMode: boolean;
  busy?: boolean;
};
const CLIS: Cli[] = ['claude', 'codex', 'gemini', 'qwen', 'copilot', 'cursor', 'custom'];
/** Product names (not translated). */
const NAME: Record<Cli, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', qwen: 'Qwen Code', copilot: 'GitHub Copilot CLI', cursor: 'Cursor CLI', custom: '' };
const EFFORT_CLIS = new Set<Cli>(['claude', 'codex']);
const COLOR: Record<AiDmView['status'], string> = { off: 'var(--ink-dim)', listening: 'var(--ok)', thinking: 'var(--gold)', offline: 'var(--ink-dim)', error: 'var(--enemy)' };

async function call(body?: object): Promise<Info | null> {
  const r = await fetch('/api/aidm', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (body) toast(j.error || '?'); // the background read stays quiet
    return null;
  }
  return j;
}

/** One line on why it can't run (offline) or waits (error); '' when it runs. */
export function aiDmWhy(v: AiDmView): string {
  if (!v.why) return '';
  if (v.why === 'capped') return t('aidm.why.capped', { n: v.maxPerHour });
  if (v.why === 'failed') return t('aidm.why.failed', { when: v.retryAt ? t('aidm.atTime', { time: new Date(v.retryAt).toLocaleTimeString() }) : '' });
  return t(`aidm.why.${v.why}`);
}

/** The status word with its dot, coloured (also in the log panel's corner: AiChat.tsx AiLink). */
export const AiDmStatus = ({ v }: { v: AiDmView }) => (
  <span data-aidm={v.status} style={{ color: COLOR[v.status] }}>{v.status === 'listening' || v.status === 'thinking' ? '● ' : '○ '}{t(`aidm.st.${v.status}`)}</span>
);

function CheckLine({ info }: { info: Info }) {
  const ch = info.check, cli = info.config.cli, name = NAME[cli];
  if (!ch) return null;
  if (ch.problem === 'testMode') return <span className="dim" data-check="testMode">{t('aidm.testMode')}</span>;
  if (ch.ok) return <span data-check="ok" style={{ color: 'var(--ok)' }}>{cli === 'custom' ? t('aidm.okCustom') : ch.problem === 'unknown' ? t('aidm.okUnknown', { name }) : t('aidm.ok', { name })}{ch.version ? ` (${ch.version})` : ''}</span>;
  const steps = cli === 'custom' ? 'aidm.steps.custom' : cli === 'claude' || cli === 'codex' ? `aidm.steps.${cli}.${ch.problem === 'login' ? 'login' : 'missing'}` : 'aidm.steps.other';
  return (
    <div className="card col" data-check={ch.problem} style={{ gap: 4 }}>
      <b style={{ color: 'var(--enemy)' }}>{ch.problem === 'login' ? t('aidm.login', { name }) : t('aidm.missing', { name: name || ch.detail || '?' })}</b>
      <span className="dim" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{t(steps)}</span>
    </div>
  );
}

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(n));

/** One row of token numbers: runs, tokens in (with the share read from cache), out, and the cost estimate. */
function UsageRow({ label, u, slot }: { label: string; u: AiDmUsage; slot: string }) {
  const pct = u.in ? Math.round((u.cached / u.in) * 100) : 0;
  return (
    <div className="row" data-usage={slot} style={{ flexWrap: 'wrap', gap: '2px 10px' }}>
      <b style={{ minWidth: 90 }}>{label}</b>
      <span>{t('aidm.u.runs', { n: u.runs })}</span>
      <span data-in={u.in}>{t('aidm.u.in', { n: fmt(u.in), pct })}</span>
      <span data-out={u.out}>{t('aidm.u.out', { n: fmt(u.out) })}</span>
      {u.costRuns > 0 && <span title={t('aidm.u.costTip')}>{t(u.costRuns < u.runs ? 'aidm.u.costSome' : 'aidm.u.cost', { usd: u.cost.toFixed(2), n: u.costRuns })}</span>}
    </div>
  );
}

/** Token usage, growing while a run streams (DM only: the DM's view carries it, players never get aiDm). */
function UsageCard({ v }: { v: AiDmView }) {
  const u = v.usage!;
  const near = v.hour >= Math.ceil(v.maxPerHour * 0.8);
  return (
    <div className="card col" data-slot="aidm-usage" style={{ gap: 2, fontSize: 13 }}>
      <span className="ttl">{t('aidm.u.title')}</span>
      {u.live && <UsageRow label={t('aidm.u.live')} u={u.live} slot="live" />}
      <UsageRow label={t('aidm.u.session')} u={u.session} slot="session" />
      <UsageRow label={t('aidm.u.hour')} u={u.hour} slot="hour" />
      {near && <span data-near-cap style={{ color: v.hour >= v.maxPerHour ? 'var(--enemy)' : 'var(--gold)' }}>{t('aidm.u.nearCap', { n: v.hour, max: v.maxPerHour })}</span>}
      {!u.counts && <span className="dim">{t('aidm.u.noCount')}</span>}
      <span className="dim">{t('aidm.u.note')}</span>
    </div>
  );
}

export function AppDm({ state }: { state: GameState }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [checking, setChecking] = useState(false);
  const [model, setModel] = useState<string | null>(null); // typed, not saved yet
  const [cap, setCap] = useState<string | null>(null);
  const live = state.aiDm;
  // the settings and the check (a check finishing in the background, ai-dm.json edited by hand): read every few seconds
  useEffect(() => {
    let on = true;
    const load = () => void call().then(r => on && r && setInfo(r));
    load();
    const id = setInterval(load, 4000);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, []);
  if (!info) return <span className="dim">…</span>;
  const c = info.config;
  const v: AiDmView = live || info.view;
  const set = (patch: object) => call({ op: 'set', patch }).then(r => r && setInfo(r));
  const check = async () => {
    setChecking(true);
    const r = await call({ op: 'check' });
    setChecking(false);
    if (r) setInfo(r);
  };
  const wake = async () => {
    const r = await call({ op: 'wake' });
    if (r) toast(r.busy ? t('aidm.busy') : t('aidm.woke'));
  };
  const saveModel = () => model !== null && model !== c.model && void set({ model }).then(() => setModel(null));
  const saveCap = () => cap !== null && Number(cap) !== c.maxPerHour && void set({ maxPerHour: Number(cap) }).then(() => setCap(null));

  return (
    <div className="col app-dm" data-testid="app-dm" style={{ gap: 6 }}>
      <Toggle on={c.enabled} onChange={on => void set({ enabled: on })} label={t('aidm.enabled')} />
      <label className="row">
        {t('aidm.cli')}
        <select className="field" aria-label={t('aidm.cli')} value={c.cli} onChange={e => void set({ cli: e.target.value })}>
          {CLIS.filter(x => x !== 'custom' || c.hasCommand).map(x => <option key={x} value={x}>{t(`aidm.cli.${x}`)}</option>)}
        </select>
      </label>
      {c.cli === 'custom' && <code className="dim" style={{ overflowWrap: 'anywhere', fontSize: 12 }}>{c.command}</code>}
      {c.cli !== 'custom' && (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label className="row">
            {t('aidm.model')}
            <input className="field" style={{ width: 150 }} aria-label={t('aidm.model')} value={model ?? c.model}
              placeholder={t(c.cli === 'claude' ? 'aidm.modelPh.claude' : c.cli === 'codex' ? 'aidm.modelPh.codex' : 'aidm.modelPh.other')}
              onChange={e => setModel(e.target.value)} onBlur={saveModel} onKeyDown={e => e.key === 'Enter' && saveModel()} />
          </label>
          {EFFORT_CLIS.has(c.cli) && (
            <label className="row">
              {t('aidm.effort')}
              <select className="field" aria-label={t('aidm.effort')} value={c.effort} onChange={e => void set({ effort: e.target.value })}>
                {['', 'low', 'medium', 'high'].map(x => <option key={x} value={x}>{t(`aidm.effort.${x || 'default'}`)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {info.untested && <span className="dim" style={{ fontSize: 13 }}>{t('aidm.untested')}</span>}
      <label className="row" title={t('aidm.capTip')}>
        {t('aidm.cap')}
        <input className="field" type="number" min={1} max={1000} style={{ width: 80 }} aria-label={t('aidm.cap')} value={cap ?? String(c.maxPerHour)}
          onChange={e => setCap(e.target.value)} onBlur={saveCap} onKeyDown={e => e.key === 'Enter' && saveCap()} />
      </label>
      <div className="row">
        <button className="chip" disabled={checking} onClick={() => void check()}>{checking ? t('aidm.checking') : t('aidm.check')}</button>
        <CheckLine info={info} />
      </div>
      {c.enabled && (
        <div className="card col" data-slot="aidm-status" style={{ gap: 2, fontSize: 13 }}>
          <div className="row">
            <b className="grow"><AiDmStatus v={v} /></b>
            <button className="btn gold" title={t('aidm.wakeTip')} disabled={v.status === 'thinking' || v.status === 'offline'} onClick={() => void wake()}>{t('aidm.wake')}</button>
          </div>
          {aiDmWhy(v) && <span className="dim">{aiDmWhy(v)}</span>}
          <span className="dim" data-runs={v.runs}>{t('aidm.runs', { n: v.runs, hour: v.hour, max: v.maxPerHour })}</span>
          {v.last && <span className="dim">{t('aidm.last', { ok: t(v.last.ok ? 'aidm.lastOk' : 'aidm.lastFail'), s: Math.round(v.last.ms / 1000), why: v.last.why })}</span>}
          {v.error && <span style={{ color: 'var(--enemy)', overflowWrap: 'anywhere' }}>{t('aidm.error', { text: v.error })}</span>}
        </div>
      )}
      {v.usage && <UsageCard v={v} />}
    </div>
  );
}
