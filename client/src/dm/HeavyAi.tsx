// Heavy AI mode (server/heavy.ts): the status of every connected AI session, and per role (dispatch / live /
// worker) the file, the Claude Code command and the prompt to copy. Shown under "Heavy" on the AI page.
import { useState } from 'react';
import { HEAVY_MODEL, HEAVY_ROLES, heavyCommand, heavyConfig, heavyFile, heavyPrompt, type HeavyRole } from '../../../shared/connect.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { AiSession, GameState } from '../../../shared/types.ts';
import { toast } from '../ui.tsx';

const COLOR: Record<AiSession['status'], string> = { listening: 'var(--ok)', busy: 'var(--gold)', gone: 'var(--ink-dim)' };
const roleName = (x: Pick<AiSession, 'role' | 'name'>) => (x.role === 'worker' ? `${t('heavy.role.worker')} ${x.name}` : t(`heavy.role.${x.role}`));

/** Every connected AI session: role, worker name, listening / at work / gone, and what it does now. */
export function AiSessions({ state }: { state: GameState }) {
  const list = state.aiLink || [];
  const waiting = (state.jobs || []).filter(j => j.status === 'waiting').length;
  const noWorker = waiting > 0 && !list.some(x => x.role === 'worker' && x.status !== 'gone');
  return (
    <div className="col ai-sessions" style={{ gap: 2 }}>
      <b>{t('heavy.sessions')}</b>
      {!list.length && <span className="dim">{t('heavy.none')}</span>}
      {list.map(x => (
        <div key={x.key} className="row ai-session" data-role={x.role} data-status={x.status} style={{ gap: 6, fontSize: 13 }}>
          <span style={{ color: COLOR[x.status] }}>{x.status === 'gone' ? '○' : '●'}</span>
          <b style={{ minWidth: 90 }}>{roleName(x)}</b>
          <span style={{ color: COLOR[x.status], minWidth: 60 }}>{t(`heavy.status.${x.status}`)}</span>
          <span className="dim grow" style={{ overflowWrap: 'anywhere' }}>{x.doing || ''}</span>
        </div>
      ))}
      {noWorker && <span className="ai-noworker" style={{ color: 'var(--gold)', fontSize: 13 }}>{t('heavy.noWorker', { n: waiting })}</span>}
    </div>
  );
}

/** The heavy section of the AI page: the status, then one card per role with its file, command and prompt. */
export function HeavyAi({ state, url, token }: { state: GameState; url: string; token: string }) {
  const [worker, setWorker] = useState('w1');
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const card = (role: HeavyRole) => {
    const name = role === 'worker' ? worker.trim() || 'w1' : undefined;
    return (
      <div key={role} className="card col heavy-role" data-role={role} style={{ gap: 4 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}><b>{t(`heavy.role.${role}`)}</b><span className="dim">{t('heavy.model', { model: HEAVY_MODEL[role] })}</span></div>
        <span className="dim">{t(`heavy.desc.${role}`)}</span>
        {role === 'worker' && (
          <label className="row" style={{ gap: 6 }}>{t('heavy.workerName')}<input className="field" style={{ width: 90 }} value={worker} onChange={e => setWorker(e.target.value.replace(/[^\w-]/g, ''))} /></label>
        )}
        <div className="row"><span className="grow">{t('heavy.file', { file: heavyFile(role) })}</span><button className="chip" onClick={() => copy(heavyConfig(url, token, role, name))}>{t('ui.copy')}</button></div>
        <div className="row"><span className="grow">{t('heavy.start')}</span><button className="chip" onClick={() => copy(heavyCommand(role))}>{t('ui.copy')}</button></div>
        <code className="dim" style={{ overflowWrap: 'anywhere', fontSize: 12 }}>{heavyCommand(role)}</code>
        <div className="row"><span className="grow">{t('heavy.prompt')}</span><button className="chip" onClick={() => copy(heavyPrompt({ url, role, name }))}>{t('ui.copy')}</button></div>
        {role === 'worker' && <span className="dim" style={{ fontSize: 12 }}>{t('heavy.more')}</span>}
      </div>
    );
  };
  return (
    <div className="col heavy-ai" style={{ gap: 6 }}>
      <span className="dim">{t('heavy.intro')}</span>
      <AiSessions state={state} />
      {HEAVY_ROLES.map(card)}
    </div>
  );
}
