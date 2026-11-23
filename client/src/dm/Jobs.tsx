// The AI's background jobs in the DM queue (server/jobs.ts): kind, brief, status (waiting, working by X, ready,
// failed), age, and Cancel / Retry / Open. Open jumps to the result through its refs: library entries and
// scenes open their card, shops / handouts / items / quests switch the side panel (window event OPEN_REF).
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, Job } from '../../../shared/types.ts';
import { send, toast } from '../ui.tsx';

export type JobRef = NonNullable<NonNullable<Job['result']>['refs']>[number];
/** Window event for refs without a card: detail = JobRef. DmView's side panel and the journal listen. */
export const OPEN_REF = 'verge:open-ref';
export const KINDS: Job['kind'][] = ['npc', 'map', 'scene', 'shop', 'quest', 'item', 'other'];
const FINISHED_SHOWN = 8;
const COLOR: Record<Job['status'], string> = { waiting: 'var(--ink-dim)', working: 'var(--gold)', ready: 'var(--ok)', failed: '#e06a5a', cancelled: 'var(--ink-dim)' };

const isOpen = (j: Job) => j.status === 'waiting' || j.status === 'working';
const ago = (ms: number) => {
  const m = Math.floor(ms / 60000);
  return m < 1 ? t('job.ago.now') : m < 60 ? t('job.ago.min', { n: m }) : t('job.ago.h', { n: Math.floor(m / 60) });
};

/** Open jobs first (oldest first), then the newest finished ones. */
export function shownJobs(jobs: Job[] = []): Job[] {
  const open = jobs.filter(isOpen);
  const done = jobs.filter(j => !isOpen(j)).sort((a, b) => b.updated - a.updated).slice(0, FINISHED_SHOWN);
  return [...open, ...done];
}

/** Adds a job by hand (also used by the AI DM chat's "Make it a job"). */
export async function addJob(kind: Job['kind'], brief: string): Promise<boolean> {
  const r = await send({ type: 'jobAdd', kind, brief });
  if (r.ok) toast(t('job.made'));
  return r.ok;
}

export function JobCards({ state, onOpenRef }: { state: GameState; onOpenRef: (r: JobRef) => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(iv);
  }, []);
  const list = shownJobs(state.jobs);
  const open = list.filter(isOpen).length;
  const [adding, setAdding] = useState(false);
  // heavy mode: jobs waiting and no worker session connected (server/heavy.ts)
  const waiting = list.filter(j => j.status === 'waiting').length;
  const noWorker = state.settings.aiMode === 'heavy' && !(state.aiLink || []).some(x => x.role === 'worker' && x.status !== 'gone') ? waiting : 0;
  return (
    <div className="col jobs" style={{ gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{open ? t('job.titleN', { count: open }) : t('job.title')}</span>
        <button className={`chip ${adding ? 'on' : ''}`} title={t('job.addTip')} onClick={() => setAdding(!adding)}>{t('job.add')}</button>
      </div>
      {adding && <NewJob onDone={() => setAdding(false)} />}
      {noWorker > 0 && <span className="dim job-noworker" style={{ fontSize: 13 }}>{t('heavy.noWorker', { n: noWorker })}</span>}
      {list.map(j => <JobCard key={j.id} j={j} now={now} onOpenRef={onOpenRef} />)}
    </div>
  );
}

function NewJob({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<Job['kind']>('npc');
  const [brief, setBrief] = useState('');
  const go = async () => {
    if (brief.trim() && (await addJob(kind, brief.trim()))) onDone();
  };
  return (
    <form className="card col job-new" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), go())}>
      <select className="field" value={kind} aria-label={t('job.kindLabel')} onChange={e => setKind(e.target.value as Job['kind'])}>
        {KINDS.map(k => <option key={k} value={k}>{t(`job.kind.${k}`)}</option>)}
      </select>
      <textarea className="field" rows={2} value={brief} placeholder={t('job.briefPh')} aria-label={t('job.brief')} onChange={e => setBrief(e.target.value)} onKeyDown={e => e.stopPropagation()} />
      <button className="chip" type="submit" disabled={!brief.trim()}>{t('job.create')}</button>
    </form>
  );
}

function JobCard({ j, now, onOpenRef }: { j: Job; now: number; onOpenRef: (r: JobRef) => void }) {
  const status = j.status === 'working' && j.worker ? t('job.status.workingBy', { worker: j.worker }) : t(`job.status.${j.status}`);
  const ref = j.result?.refs?.[0];
  return (
    <div className="card job" data-job={j.id} data-status={j.status} style={{ opacity: j.status === 'cancelled' ? 0.6 : 1 }}>
      <div className="row" style={{ gap: 6, justifyContent: 'space-between' }}>
        <b>{t(`job.kind.${j.kind}`)}</b>
        <span className="job-status" style={{ color: COLOR[j.status], fontSize: 13 }}>{status}</span>
        <span className="dim" style={{ fontSize: 12 }}>{ago(now - j.created)} · {t(`job.from.${j.from}`)}</span>
      </div>
      <span className="dim" style={{ overflowWrap: 'anywhere' }}>{j.brief}</span>
      {j.status === 'ready' && j.result && <span style={{ overflowWrap: 'anywhere', fontSize: 14 }}>{j.result.text}</span>}
      {j.status === 'failed' && j.error && <span style={{ color: COLOR.failed, overflowWrap: 'anywhere', fontSize: 14 }}>{j.error}</span>}
      <div className="row" style={{ gap: 4 }}>
        {ref && j.status === 'ready' && <button className="chip" onClick={() => onOpenRef(ref)}>{t('job.open')}</button>}
        {isOpen(j) && <button className="chip" onClick={() => send({ type: 'jobCancel', id: j.id })}>{t('job.cancel')}</button>}
        {(j.status === 'failed' || j.status === 'cancelled' || j.status === 'working') && <button className="chip" onClick={() => send({ type: 'jobRetry', id: j.id })}>{t('job.retry')}</button>}
      </div>
    </div>
  );
}
