// "Connect your AI": the DM picks the AI's role and how the AI DM runs: started by this app (AppDm.tsx,
// server/aidm.ts) or as their own AI session, for which they pick the mode (Budget / Light / Heavy) and copy the
// MCP link, token and ready prompt. Light (the default) shows its prompt; Heavy shows the per-role prompts.
import { useEffect, useState } from 'react';
import { connectPrompt, connectSteps, START_LINE, type AiMode } from '../../../shared/connect.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { Segmented } from '../toggle.tsx';
import { HeavyAi } from './HeavyAi.tsx';
import { AppDm } from './AppDm.tsx';
import { send, toast } from '../ui.tsx';

type Info = { mcpToken?: string; publicUrl?: string };
const MODES: AiMode[] = ['budget', 'light', 'heavy'];

export function ConnectAi({ state }: { state: GameState }) {
  const [info, setInfo] = useState<Info>({});
  const [how, setHow] = useState<'app' | 'session'>(state.aiDm ? 'app' : 'session');
  useEffect(() => void fetch('/api/session').then(r => r.json()).then(setInfo), []);
  const role = state.settings.aiRole;
  const mode: AiMode = state.settings.aiMode ?? 'light';
  const url = `${info.publicUrl || location.origin}/mcp`;
  const token = info.mcpToken || '…';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const prompt = connectPrompt({ url, token, role: role === 'off' ? 'full' : role, mode }); // the AI's prompt stays English

  return (
    <div className="col">
      <label className="row">
        {t('ai.roleLabel')}
        <select className="field" value={role} onChange={e => send({ type: 'settings', patch: { aiRole: e.target.value as GameState['settings']['aiRole'] } })}>
          {(['off', 'full', 'codm', 'npcs'] as const).map(r => <option key={r} value={r}>{t(`ai.role.${r}`)}</option>)}
        </select>
      </label>
      <label className="row" title={t('ai.grantsTip')} data-slot="ai-grants">
        <input type="checkbox" checked={!!state.settings.aiGrants} onChange={e => send({ type: 'settings', patch: { aiGrants: e.target.checked } })} /> {t('ai.grants')}
      </label>
      <div className="col ai-how" style={{ gap: 4 }}>
        <span>{t('aidm.how')}</span>
        <Segmented label={t('aidm.how')} value={how} onChange={setHow} options={[{ v: 'app', label: t('aidm.how.app') }, { v: 'session', label: t('aidm.how.session') }]} />
        <span className="dim" style={{ fontSize: 13 }}>{t(how === 'app' ? 'aidm.how.appText' : 'aidm.how.sessionText')}</span>
      </div>
      {how === 'app' && <AppDm state={state} />}
      {how === 'session' && state.aiDm && <span className="card" style={{ color: 'var(--gold)' }}>{t('aidm.sessionWhileOn')}</span>}
      {how === 'session' && <>
      <div className="col ai-mode" style={{ gap: 4 }}>
        <span>{t('ai.mode.label')}</span>
        <Segmented label={t('ai.mode.label')} value={mode} onChange={v => send({ type: 'settings', patch: { aiMode: v } })}
          options={MODES.map(m => ({ v: m, label: t(`ai.mode.${m}`) }))} />
        {MODES.map(m => (
          <span key={m} className={m === mode ? '' : 'dim'} data-mode-text={m} style={{ fontSize: 13 }}>
            <b>{t(`ai.mode.${m}`)}:</b> {t(`ai.mode.${m}.text`)}
          </span>
        ))}
      </div>
      <span className="dim">{t('ai.intro')}</span>
      <div className="row"><span className="ttl">{t('ai.mcpLink')}</span><code className="grow dim" style={{ overflowWrap: 'anywhere' }}>{url}</code><button className="chip" onClick={() => copy(url)}>{t('ui.copy')}</button></div>
      <div className="row"><span className="ttl">{t('ai.token')}</span><code className="grow dim">{token.slice(0, 6)}…</code><button className="chip" onClick={() => copy(token)}>{t('ui.copy')}</button></div>
      <div className="col" style={{ gap: 4 }}>
        {connectSteps(url, token).map(s => (
          <div key={s.title} className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}><b>{s.title}</b>{s.copy && <button className="chip" onClick={() => copy(s.copy!)}>{t('ui.copy')}</button>}</div>
            <span className="dim" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{s.text}</span>
          </div>
        ))}
      </div>
      {mode !== 'heavy' && (
        <div className="card col start-line" data-slot="start-line" style={{ gap: 4 }}>
          <b>{t('ai.startLine')}</b>
          <span className="dim" style={{ fontSize: 13 }}>{t('ai.startLineText')}</span>
          <code style={{ overflowWrap: 'anywhere', fontSize: 12 }}>{START_LINE}</code>
          <details className="light-prompt">
            <summary className="dim" style={{ cursor: 'pointer' }}>{t('ai.showRules')}</summary>
            <pre className="dim" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 180, overflow: 'auto', fontSize: 12, margin: 0 }}>{prompt}</pre>
          </details>
        </div>
      )}
      {mode !== 'heavy' && (
        <div className="row">
          <button className="btn gold" onClick={() => copy(START_LINE)}>{t('ai.copyStart')}</button>
          <button className="chip" title={t('ai.copyFullTip')} onClick={() => copy(prompt)}>{t('ai.copyPrompt')}</button>
        </div>
      )}
      {mode === 'heavy' && (
        <div className="col heavy-prompts" data-slot="heavy-prompts">
          <HeavyAi state={state} url={url} token={token} />
        </div>
      )}
      </>}
    </div>
  );
}
