// The DM's Campaigns panel: list (Built-in, then Custom), switch, create (empty or from a template),
// duplicate, export/import and delete (the first click says what is lost, the second does it; never the open
// campaign; a custom campaign folder without a save is removed by hand). Reset (a campaign with a seed) keeps the
// old save as a backup that Restore brings back. Talks to /api/campaigns (server/app.ts, server/campaigns.ts).
import { useEffect, useRef, useState } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';
import './setup.css';

type Info = { id: string; name: string; seed: boolean; builtIn: boolean; saved: boolean; backup?: number };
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
        const when = c.backup ? new Date(c.backup).toLocaleString() : '';
        return (
          <div key={c.id} className={`col camp-box ${active ? 'on' : ''}`} data-camp={c.id}>
            <div className={`row camp ${active ? 'on' : ''}`}>
              {/* the id (folder name) only on hover: the DM thinks in names */}
              <span className={`grow camp-name ${active ? 'ttl' : ''}`} title={t('setup.camp.idTip', { id: c.id })}>{c.name}</span>
              {active ? <span className="dim">{t('camp.open')}</span> : (
                <button className="chip" disabled={busy} onClick={() => run({ op: 'switch', id: c.id }, t('camp.switched', { name: c.name }))}>{t('camp.switch')}</button>
              )}
              <button className="chip" disabled={busy} onClick={() => run({ op: 'duplicate', id: c.id }, t('camp.duplicated'))} title={t('camp.duplicateTip')}>{t('camp.duplicate')}</button>
              <a className="chip" href={`/api/campaigns/export?id=${encodeURIComponent(c.id)}`} download={`${c.id}.verge.json`}>{t('camp.export')}</a>
              {!active && c.saved && (
                <button className={`chip ${armed === c.id ? 'on' : ''}`} disabled={busy} aria-expanded={armed === c.id}
                  onClick={() => setArmed(armed === c.id ? '' : c.id)} title={c.seed ? t('camp.resetTip') : t('camp.deleteTip')}>
                  {c.seed ? t('camp.reset') : t('camp.delete')}
                </button>
              )}
            </div>
            {/* the first click only explains what goes; the second one, here, does it */}
            {armed === c.id && (
              <div className="col camp-warn" role="alert">
                <span>{c.seed ? t('setup.camp.resetWarn', { name: c.name }) : t('setup.camp.deleteWarn', { name: c.name })}</span>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn red" disabled={busy} onClick={() => run({ op: 'delete', id: c.id, confirm: true }, c.seed ? t('setup.camp.resetDone', { name: c.name }) : t('camp.deleted'))}>
                    {c.seed ? t('setup.camp.resetDo') : t('setup.camp.deleteDo')}
                  </button>
                  <button className="btn" onClick={() => setArmed('')}>{t('setup.camp.cancel')}</button>
                </div>
              </div>
            )}
            {c.backup && (
              <div className="row camp-backup">
                <span className="dim grow">{t('setup.camp.backup', { time: when })}</span>
                {active ? <span className="dim">{t('setup.camp.restoreActive')}</span> : (
                  <button className="chip" disabled={busy} title={t('setup.camp.restoreTip')} onClick={() => run({ op: 'restore', id: c.id }, t('setup.camp.restored', { name: c.name }))}>{t('setup.camp.restore')}</button>
                )}
              </div>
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
