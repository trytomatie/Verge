// The DM's "AI players" card: gives a PC to an AI model (Codex, Claude Code...) that plays it over the player MCP
// endpoint. Per PC: make a key (with the model's name), copy it, make a new one (the old stops working), remove
// it; and what the AI player is doing (connected, waiting / playing, its last action). Talks to /api/seats
// (server/seat-mcp.ts api); keys are fetched here on demand and never sent in the game state.
import { useEffect, useState } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { toast } from '../ui.tsx';

type SeatInfo = {
  char: string; name: string; label: string; key: string; online: boolean; seated: boolean;
  status: 'waiting' | 'playing' | 'idle'; runner?: string; runnerNote?: string;
  last?: { tool: string; what?: string; refused?: boolean }; lastAt?: number;
};

async function call(body?: object): Promise<SeatInfo[] | null> {
  const r = await fetch('/api/seats', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (body) toast(errorText(j) || j.error || '?');
    return null;
  }
  return j.seats;
}

const ago = (at: number, now: number) => {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 120 ? t('seat.agoS', { n: s }) : t('seat.agoM', { n: Math.round(s / 60) });
};

export function AiPlayers({ state }: { state: GameState }) {
  const [seats, setSeats] = useState<SeatInfo[] | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [armed, setArmed] = useState(''); // the PC whose Remove was clicked once
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let live = true;
    const load = () => call().then(l => live && l && (setSeats(l), setNow(Date.now())));
    load();
    const id = setInterval(load, 3000); // status changes without a game state change
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  const run = async (body: object) => {
    const l = await call(body);
    setArmed('');
    if (l) setSeats(l);
    return l;
  };
  const copy = (key: string) => navigator.clipboard.writeText(key).then(() => toast(t('ui.copied')));
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');

  return (
    <div className="col ai-players" data-testid="ai-players" style={{ gap: 6 }}>
      <span className="ttl">{t('seat.title')}</span>
      <span className="dim" style={{ fontSize: 13 }}>{t('seat.hint')}</span>
      {pcs.map(c => {
        const seat = seats?.find(x => x.char === c.id);
        const label = labels[c.id] ?? seat?.label ?? '';
        const setLabel = (v: string) => setLabels(l => ({ ...l, [c.id]: v }));
        return (
          <div key={c.id} className="col" data-seat={c.id} style={{ gap: 2 }}>
            <div className="row">
              <b className="grow">{c.sheet.name}</b>
              <input className="field" style={{ width: 150 }} value={label} placeholder={t('seat.modelPh')} aria-label={t('seat.model')} onChange={e => setLabel(e.target.value)} />
              {!seat && <button className="chip" onClick={() => run({ op: 'add', char: c.id, label: label || 'AI' }).then(() => setLabel(''))}>{t('seat.make')}</button>}
              {seat && label !== seat.label && <button className="chip" onClick={() => run({ op: 'label', char: c.id, label })}>{t('seat.rename')}</button>}
            </div>
            {seat && (
              <>
                <div className="row" style={{ fontSize: 13 }}>
                  <span className={seat.online ? '' : 'dim'}>{seat.online ? '● ' + t('seat.here') : '○ ' + t('seat.away')}</span>
                  {seat.online && <span>· {t(`seat.st.${seat.status}`)}</span>}
                  {seat.runner && <span className={seat.runner === 'error' ? '' : 'dim'} style={seat.runner === 'error' ? { color: 'var(--enemy)' } : undefined} title={seat.runnerNote}>· {t(`seat.run.${seat.runner}`)}</span>}
                </div>
                {!seat.seated && <span className="dim" style={{ fontSize: 13 }}>{t('seat.notSeated')}</span>}
                {seat.last && seat.lastAt && (
                  <span className="dim" style={{ fontSize: 13 }}>
                    {t('seat.last', { what: `${t(`seat.tool.${seat.last.tool}`)}${seat.last.what ? ` (${seat.last.what})` : ''}${seat.last.refused ? `, ${t('seat.refused')}` : ''}`, ago: ago(seat.lastAt, now) })}
                  </span>
                )}
                <div className="row">
                  <button className="chip" onClick={() => copy(seat.key)}>{t('seat.copy')}</button>
                  <button className="chip" title={t('seat.newKeyTip')} onClick={() => run({ op: 'rotate', char: c.id })}>{t('seat.newKey')}</button>
                  <button className={`chip ${armed === c.id ? 'on' : ''}`} onClick={() => (armed === c.id ? run({ op: 'remove', char: c.id }) : setArmed(c.id))}>{armed === c.id ? t('seat.removeSure') : t('seat.remove')}</button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
