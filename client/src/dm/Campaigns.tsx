// The DM's Campaigns panel: list (Built-in, then Custom), switch, create (empty or from a template),
// duplicate, export/import and delete (two clicks; never the open campaign; a custom campaign folder
// without a save is removed by hand). Talks to /api/campaigns (server/app.ts, server/campaigns.ts).
import { useEffect, useRef, useState } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';

type Info = { id: string; name: string; seed: boolean; builtIn: boolean; saved: boolean };
type List = { active: string; list: Info[] };

async function call(body?: object): Promise<List | null> {
  const r = await fetch('/api/campaigns', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    toast(errorText(j) || t('camp.failed'));
    return null;
  }
  return j;
}

/** online: players at the table now (a new campaign opens at once and they move along). */
export function Campaigns({ online = 0 }: { online?: number }) {
  const [data, setData] = useState<List | null>(null);
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  const [armed, setArmed] = useState(''); // the campaign whose delete was clicked once
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => void call().then(setData), []);

  const run = async (body: object, done?: string) => {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    setArmed('');
    if (r) {
      setData(r);
      if (done) toast(done);
    }
    return r;
  };
  // Create opens the new campaign right away (connected players follow, as on Switch)
  const create = async () => {
    const made = (await run({ op: 'create', name, template })) as (List & { id?: string }) | null;
    if (!made?.id) return;
    setName('');
    await run({ op: 'switch', id: made.id }, t('camp.createdOpen', { name: name.trim() }));
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await f.text());
    } catch {
      return toast(t('camp.badFile'));
    }
    await run({ op: 'import', data: parsed }, t('camp.imported'));
    if (file.current) file.current.value = '';
  };

  if (!data) return <span className="dim">{t('app.loading')}</span>;
  return (
    <div className="col camps">
      {[true, false].map(builtIn => [
        <span key={`g-${builtIn}`} className="ttl camp-group">{t(builtIn ? 'camp.builtin' : 'camp.custom')}</span>,
        ...data.list.filter(c => !!c.builtIn === builtIn).map(c => {
        const active = c.id === data.active;
        return (
          <div key={c.id} className={`row camp ${active ? 'on' : ''}`}>
            <div className="col grow" style={{ gap: 0 }}>
              <span className={active ? 'ttl' : ''}>{c.name}</span>
              <span className="dim camp-id">{c.id}</span>
            </div>
            {active ? <span className="dim">{t('camp.open')}</span> : (
              <button className="chip" disabled={busy} onClick={() => run({ op: 'switch', id: c.id }, t('camp.switched', { name: c.name }))}>{t('camp.switch')}</button>
            )}
            <button className="chip" disabled={busy} onClick={() => run({ op: 'duplicate', id: c.id }, t('camp.duplicated'))} title={t('camp.duplicateTip')}>{t('camp.duplicate')}</button>
            <a className="chip" href={`/api/campaigns/export?id=${encodeURIComponent(c.id)}`} download={`${c.id}.verge.json`}>{t('camp.export')}</a>
            {!active && c.saved && (
              <button className={`chip ${armed === c.id ? 'on' : ''}`} disabled={busy}
                onClick={() => (armed === c.id ? run({ op: 'delete', id: c.id, confirm: true }, t('camp.deleted')) : setArmed(c.id))}
                title={c.seed ? t('camp.resetTip') : t('camp.deleteTip')}>
                {armed === c.id ? t('camp.deleteSure') : c.seed ? t('camp.reset') : t('camp.delete')}
              </button>
            )}
          </div>
        );
        }),
      ])}
      <span className="dim">{t('camp.customHint')}</span>
      <form className="col" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), name.trim() && void create())}>
        <span className="ttl">{t('camp.new')}</span>
        <input className="field" value={name} onChange={e => setName(e.target.value)} placeholder={t('camp.namePh')} maxLength={60} aria-label={t('camp.name')} />
        <select className="field" value={template} onChange={e => setTemplate(e.target.value)} aria-label={t('camp.template')}>
          <option value="">{t('camp.empty')}</option>
          {data.list.map(c => <option key={c.id} value={c.id}>{t('camp.from', { name: c.name })}</option>)}
        </select>
        <button className="btn gold" disabled={busy || !name.trim()}>{t('camp.create')}</button>
        <span className="dim">{online ? t('camp.createMoves', { n: online }) : t('camp.createOpens')}</span>
      </form>
      <button className="btn" disabled={busy} onClick={() => file.current?.click()}>{t('camp.import')}</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => importFile(e.target.files?.[0])} />
    </div>
  );
}
