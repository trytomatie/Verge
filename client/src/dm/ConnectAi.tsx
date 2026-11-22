// "Connect your AI": the DM picks the AI's role and copies the MCP link, token and ready prompt.
import { useEffect, useState } from 'react';
import { connectPrompt, connectSteps } from '../../../shared/connect.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { send, toast } from '../ui.tsx';

type Info = { mcpToken?: string; publicUrl?: string };

export function ConnectAi({ state }: { state: GameState }) {
  const [info, setInfo] = useState<Info>({});
  useEffect(() => void fetch('/api/session').then(r => r.json()).then(setInfo), []);
  const role = state.settings.aiRole;
  const url = `${info.publicUrl || location.origin}/mcp`;
  const token = info.mcpToken || '…';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const prompt = connectPrompt({ url, token, role: role === 'off' ? 'full' : role }); // the AI's prompt stays English

  return (
    <div className="col">
      <label className="row">
        {t('ai.roleLabel')}
        <select className="field" value={role} onChange={e => send({ type: 'settings', patch: { aiRole: e.target.value } })}>
          {(['off', 'full', 'codm', 'npcs'] as const).map(r => <option key={r} value={r}>{t(`ai.role.${r}`)}</option>)}
        </select>
      </label>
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
      <button className="btn gold" onClick={() => copy(prompt)}>{t('ai.copyPrompt')}</button>
    </div>
  );
}
