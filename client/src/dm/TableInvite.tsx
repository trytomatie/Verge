// The DM's "Players join" card (the Settings tab): the link players open and the table password from
// verge.config.json (/api/session hands both to the DM only). The link is this PC's home-network address
// (server/lan.ts), not localhost, which only works on the DM's own PC; while preparing there is no link at all. The password stays hidden until Show (the DM may be
// streaming this screen); Copy works either way. The internet link (a Cloudflare tunnel, /api/tunnel) starts and
// stops here: its address arrives a few seconds after Start and changes if cloudflared restarts, so the card asks
// again while it runs.
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';

type Info = { password?: string; publicUrl?: string; lanUrl?: string; localOnly?: boolean };
type Tunnel = { running: boolean; url: string; missing: boolean };

const tunnelApi = (op?: 'open' | 'close'): Promise<Tunnel | null> =>
  fetch('/api/tunnel', op ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op }) } : {})
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);

export function TableInvite() {
  const [info, setInfo] = useState<Info>({});
  const [shown, setShown] = useState(false);
  const [tun, setTun] = useState<Tunnel | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void fetch('/api/session').then(r => (r.ok ? r.json() : {})).then(setInfo, () => {}), []);
  useEffect(() => void tunnelApi().then(setTun), []);
  // while it runs: every 2 s until the link is there, then every 15 s (a restarted tunnel gets a new link)
  useEffect(() => {
    if (!tun?.running) return;
    const id = setTimeout(() => void tunnelApi().then(v => v && setTun(v)), tun.url ? 15_000 : 2_000);
    return () => clearTimeout(id);
  }, [tun]);
  if (!info.password) return null;
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const web = tun ? tun.url : info.publicUrl || '';
  // localhost only as the fallback: no network, or the table listens on this PC only
  const home = info.lanUrl || location.origin;
  const links = info.localOnly ? [] : [home, ...(web && web !== home ? [web] : [])];
  const toggle = async () => {
    setBusy(true);
    const v = await tunnelApi(tun?.running ? 'close' : 'open');
    setBusy(false);
    if (!v) return toast(t('invite.web.failed'));
    setTun(v);
    if (v.missing) toast(t('invite.web.missing'));
  };
  return (
    <div className="col table-invite">
      <span className="ttl">{t('invite.title')}</span>
      {links.map((l, i) => (
        <div key={l} className="row">
          <span>{t(i ? 'invite.linkWeb' : info.lanUrl ? 'invite.linkHome' : 'invite.link')}</span>
          <code className="grow dim" style={{ overflowWrap: 'anywhere' }}>{l}</code>
          <button className="chip" onClick={() => copy(l)}>{t('ui.copy')}</button>
        </div>
      ))}
      {info.localOnly && <span className="dim">{t('invite.preparing')}</span>}
      {tun && !info.localOnly && (
        <div className="row">
          <span className="grow dim">
            {tun.missing ? t('invite.web.missing') : tun.running ? (tun.url ? t('invite.web.on') : t('invite.web.starting')) : t('invite.web.off')}
          </span>
          <button className="chip" aria-pressed={tun.running} disabled={busy} title={t('invite.web.tip')} onClick={toggle}>
            {tun.running ? t('invite.web.stop') : t('invite.web.start')}
          </button>
        </div>
      )}
      <div className="row">
        <span>{t('login.password')}</span>
        <code className="grow" aria-label={t('login.password')} data-shown={shown}>{shown ? info.password : '•'.repeat(10)}</code>
        <button className="chip" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? t('invite.hide') : t('invite.show')}</button>
        <button className="chip" onClick={() => copy(info.password!)}>{t('ui.copy')}</button>
      </div>
    </div>
  );
}
