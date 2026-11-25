// "Connect your AI": the DM picks the AI's role and mode (Budget / Light / Heavy) and copies the MCP link,
// token and ready prompt. Light (the default) shows its prompt; Heavy shows the per-role prompts.
import { useEffect, useState } from 'react';
import { connectPrompt, connectSteps, type AiMode } from '../../../shared/connect.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { Segmented } from '../toggle.tsx';
import { HeavyAi } from './HeavyAi.tsx';
import { send, toast } from '../ui.tsx';

type Info = { mcpToken?: string; publicUrl?: string };
const MODES: AiMode[] = ['budget', 'light', 'heavy'];

export function ConnectAi({ state }: { state: GameState }) {
  const [info, setInfo] = useState<Info>({});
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
      {mode === 'light' && (
        <div className="card col light-prompt" style={{ gap: 4 }}>
          <b>{t('ai.mode.lightPrompt')}</b>
          <pre className="dim" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 180, overflow: 'auto', fontSize: 12, margin: 0 }}>{prompt}</pre>
        </div>
      )}
      {mode !== 'heavy' && <button className="btn gold" onClick={() => copy(prompt)}>{t('ai.copyPrompt')}</button>}
      {mode === 'heavy' && (
        <div className="col heavy-prompts" data-slot="heavy-prompts">
          <HeavyAi state={state} url={url} token={token} />
        </div>
      )}
    </div>
  );
}
