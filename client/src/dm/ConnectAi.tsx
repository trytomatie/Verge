// "Connect your AI": the DM picks the AI's role and copies the MCP link, token and ready prompt.
import { useEffect, useState } from 'react';
import { connectPrompt, connectSteps } from '../../../shared/connect.ts';
import type { GameState } from '../../../shared/types.ts';
import { send, toast } from '../ui.tsx';

type Info = { mcpToken?: string; publicUrl?: string };

export function ConnectAi({ state }: { state: GameState }) {
  const [info, setInfo] = useState<Info>({});
  useEffect(() => void fetch('/api/session').then(r => r.json()).then(setInfo), []);
  const role = state.settings.aiRole;
  const url = `${info.publicUrl || location.origin}/mcp`;
  const token = info.mcpToken || '…';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied'));
  const prompt = connectPrompt({ url, token, role: role === 'off' ? 'full' : role });

  return (
    <div className="col">
      <label className="row">
        AI role
        <select className="field" value={role} onChange={e => send({ type: 'settings', patch: { aiRole: e.target.value } })}>
          <option value="off">Off</option>
          <option value="full">Full DM</option>
          <option value="codm">Co-DM (follows your notes, plays NPCs and monsters)</option>
          <option value="npcs">NPC voices only</option>
        </select>
      </label>
      <span className="dim">The AI runs on your own Claude or Codex subscription and connects to this table. Everything it does is labelled in the log, and you can undo it.</span>
      <div className="row"><span className="ttl">MCP link</span><code className="grow dim" style={{ overflowWrap: 'anywhere' }}>{url}</code><button className="chip" onClick={() => copy(url)}>Copy</button></div>
      <div className="row"><span className="ttl">Token</span><code className="grow dim">{token.slice(0, 6)}…</code><button className="chip" onClick={() => copy(token)}>Copy</button></div>
      <div className="col" style={{ gap: 4 }}>
        {connectSteps(url, token).map(s => (
          <div key={s.title} className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}><b>{s.title}</b>{s.copy && <button className="chip" onClick={() => copy(s.copy!)}>Copy</button>}</div>
            <span className="dim" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{s.text}</span>
          </div>
        ))}
      </div>
      <button className="btn gold" onClick={() => copy(prompt)}>Copy the DM prompt</button>
    </div>
  );
}
