// The DM's "Players join" card (the Settings tab, and the top bar's Invite players popup, dm/TableControls.tsx): the
// link players open and the table password from verge.config.json (/api/session hands both to the DM only). The link
// is this PC's home-network address (server/lan.ts), not localhost, which only works on the DM's own PC; while
// preparing there is no link at all. The password stays hidden until Show (the DM may be streaming this screen);
// Copy and Copy invite (link + password as one text to paste in a chat) work either way. The internet link (a
// Cloudflare tunnel, /api/tunnel) starts and stops here: its address arrives a few seconds after Start and changes
// if cloudflared restarts, so the card asks again while it runs. Opening it switches join approval on (server/app.ts).
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';

type Info = { password?: string; publicUrl?: string; lanUrl?: string; localOnly?: boolean };
type Tunnel = { running: boolean; url: string; missing: boolean };

const INSTALL = 'winget install --id Cloudflare.cloudflared';

const tunnelApi = (op?: 'open' | 'close'): Promise<Tunnel | null> =>
  fetch('/api/tunnel', op ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op }) } : {})
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);

/** bare: without its own title (inside the Invite players popup). */
export function TableInvite({ bare }: { bare?: boolean } = {}) {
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
  };
  // the invite to paste in a chat: the internet link while it runs (it works everywhere), else the home one
  const invite = t('flow.inviteText', { link: web || home, password: info.password });
  return (
    <div className="col table-invite">
      {!bare && <span className="ttl">{t('invite.title')}</span>}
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
          <span className="grow dim">{tun.running ? (tun.url ? t('invite.web.on') : t('invite.web.starting')) : t('invite.web.off')}</span>
          <button className="chip" aria-pressed={tun.running} disabled={busy} title={t('invite.web.tip')} onClick={toggle}>
            {tun.running ? t('invite.web.stop') : t('invite.web.start')}
          </button>
        </div>
      )}
      {tun?.missing && !info.localOnly && (
        <div className="col tunnel-missing" role="alert">
          <span>{t('invite.web.missing')}</span>
          <span className="dim">{t('invite.web.missingHow')}</span>
          <div className="row">
            <code className="grow" style={{ overflowWrap: 'anywhere' }}>{INSTALL}</code>
            <button className="chip" onClick={() => copy(INSTALL)}>{t('ui.copy')}</button>
          </div>
          <span className="dim">{t('invite.web.missingThen')}</span>
        </div>
      )}
      <div className="row">
        <span>{t('login.password')}</span>
        <code className="grow" aria-label={t('login.password')} data-shown={shown}>{shown ? info.password : '•'.repeat(10)}</code>
        <button className="chip" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? t('invite.hide') : t('invite.show')}</button>
        <button className="chip" onClick={() => copy(info.password!)}>{t('ui.copy')}</button>
      </div>
      {!info.localOnly && <button className="chip on" onClick={() => copy(invite)} title={t('flow.copyInviteTip')}>{t('flow.copyInvite')}</button>}
    </div>
  );
}
