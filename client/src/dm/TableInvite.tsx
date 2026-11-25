// The DM's "Players join" card (the Settings tab): the link players open and the table password from
// verge.config.json (/api/session hands both to the DM only). The password stays hidden until Show (the DM may be
// streaming this screen); Copy works either way.
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';

type Info = { password?: string; publicUrl?: string };

export function TableInvite() {
  const [info, setInfo] = useState<Info>({});
  const [shown, setShown] = useState(false);
  useEffect(() => void fetch('/api/session').then(r => (r.ok ? r.json() : {})).then(setInfo, () => {}), []);
  if (!info.password) return null;
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const links = [location.origin, ...(info.publicUrl && info.publicUrl !== location.origin ? [info.publicUrl] : [])];
  return (
    <div className="col table-invite">
      <span className="ttl">{t('invite.title')}</span>
      {links.map((l, i) => (
        <div key={l} className="row">
          <span>{t(i ? 'invite.linkWeb' : 'invite.link')}</span>
          <code className="grow dim" style={{ overflowWrap: 'anywhere' }}>{l}</code>
          <button className="chip" onClick={() => copy(l)}>{t('ui.copy')}</button>
        </div>
      ))}
      <div className="row">
        <span>{t('login.password')}</span>
        <code className="grow" aria-label={t('login.password')} data-shown={shown}>{shown ? info.password : '•'.repeat(10)}</code>
        <button className="chip" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? t('invite.hide') : t('invite.show')}</button>
        <button className="chip" onClick={() => copy(info.password!)}>{t('ui.copy')}</button>
      </div>
    </div>
  );
}
