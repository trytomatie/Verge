// The DM's card for the stream page (/stream): the link with its own key for OBS, copy, and a new link (the old
// one stops working: server/app.ts rotateStreamKey). Mounted with one line wherever it fits (the Settings tab).
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';

type Info = { key?: string; publicUrl?: string };

export function StreamLink() {
  const [info, setInfo] = useState<Info>({});
  const [sure, setSure] = useState(false);
  const [shown, setShown] = useState(false); // the key stays hidden until Show (the DM may be streaming this screen)
  useEffect(() => void fetch('/api/stream').then(r => (r.ok ? r.json() : {})).then(setInfo, () => {}), []);
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('ui.copied')));
  const renew = async () => {
    if (!sure) return setSure(true); // two clicks: the first arms it
    setSure(false);
    const r = await fetch('/api/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rotate' }) });
    if (r.ok) (setInfo(await r.json()), toast(t('spage.newDone')));
  };
  if (!info.key) return null;
  const local = `${location.origin}/stream?key=${info.key}`;
  const web = info.publicUrl ? `${info.publicUrl}/stream?key=${info.key}` : '';
  const masked = (url: string) => (shown ? url : url.replace(/key=.*$/, `key=${'•'.repeat(10)}`));
  return (
    <div className="col stream-link">
      <span className="ttl">{t('spage.title')}</span>
      <span className="dim" style={{ fontSize: 14 }}>{t('spage.text')}</span>
      <div className="row"><span>{t('spage.link')}</span><code className="grow dim" style={{ overflowWrap: 'anywhere' }} data-shown={shown}>{masked(local)}</code><button className="chip" onClick={() => copy(local)}>{t('ui.copy')}</button></div>
      {web && <div className="row"><span>{t('spage.linkWeb')}</span><code className="grow dim" style={{ overflowWrap: 'anywhere' }} data-shown={shown}>{masked(web)}</code><button className="chip" onClick={() => copy(web)}>{t('ui.copy')}</button></div>}
      <div className="row"><button className="chip" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? t('setup.stream.hideKey') : t('setup.stream.showKey')}</button></div>
      <span className="dim" style={{ fontSize: 14 }}>{t('spage.options')}</span>
      <div className="row">
        <button className={`chip ${sure ? 'on' : ''}`} title={t('spage.newTip')} onClick={renew} onBlur={() => setSure(false)}>{sure ? t('spage.newSure') : t('spage.newLink')}</button>
      </div>
    </div>
  );
}
