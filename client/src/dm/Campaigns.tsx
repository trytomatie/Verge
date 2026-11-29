// The DM's Campaigns panel: list (Built-in, then Custom), switch, create (empty or from a template),
// duplicate, export/import and delete (the first click says what is lost, the second does it; never the open
// campaign; a custom campaign folder without a save is removed by hand). Reset (a campaign with a seed) keeps the
// old save as a backup that Restore brings back. Save states: named copies of a campaign's game to load again
// (a load keeps the game it replaces as an automatic state). Talks to /api/campaigns (server/app.ts,
// server/campaigns.ts).
import { useEffect, useRef, useState } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';
import './setup.css';

type Info = { id: string; name: string; seed: boolean; builtIn: boolean; saved: boolean; backup?: number; states?: number };
type List = { active: string; list: Info[]; states?: SaveState[] };
type SaveState = { id: string; name: string; t: number; auto?: boolean; start?: boolean };
type Added = { scenes: string[]; characters: string[]; library: string[]; quests: string[]; handouts: string[]; shops: string[] };
type Pulled = { added: Added; files: string[] };

async function call(body?: object): Promise<List | null> {
  const r = await fetch('/api/campaigns', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    toast(errorText(j) || t('camp.failed'));
    return null;
  }
  return j;
}

/** A campaign's save states. First the Current version (the game as it is now): New keeps a copy of it as a
 *  save state ("Save 3", rename by clicking Rename). Then the saved ones: load (two clicks: the first says
 *  what happens), rename, delete. A seed campaign lists its Start too. */
function States({ id, active, onList }: { id: string; active: boolean; onList: (l: List) => void }) {
  const [states, setStates] = useState<SaveState[] | null>(null);
  const [renaming, setRenaming] = useState(''); // the state whose name is being edited
  const [name, setName] = useState('');
  const [armed, setArmed] = useState(''); // the state whose Load was clicked once
  const [busy, setBusy] = useState(false);
  const run = async (body: object, done?: string) => {
    setBusy(true);
    const r = await call({ id, ...body });
    setBusy(false);
    setArmed('');
    if (r) {
      setStates(r.states || []);
      onList(r);
      if (done) toast(done);
    }
    return r;
  };
  useEffect(() => void run({ op: 'states' }), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!states) return <span className="dim">{t('app.loading')}</span>;
  return (
    <div className="col camp-states" data-states={id}>
      <div className="col camp-state" data-state="current">
        <span className="camp-state-name now">{t('setup.camp.stateCurrent')}</span>
        <div className="row camp-tools">
          <span className="dim">{active ? t('setup.camp.stateCurrentLive') : t('setup.camp.stateCurrentSaved')}</span>
          <button className="chip" disabled={busy} title={t('setup.camp.stateNewTip')}
            onClick={() => run({ op: 'saveState' }).then(r => r?.states && toast(t('setup.camp.stateSaved', { name: [...r.states].filter(s => !s.start).sort((a, b) => b.t - a.t)[0]?.name || '' })))}>
            {t('setup.camp.stateNew')}
          </button>
        </div>
      </div>
      {states.map(s => (
        <div key={s.id} className="col camp-state">
          {renaming === s.id ? (
            <form className="row camp-tools" onSubmit={e => (e.preventDefault(), void run({ op: 'renameState', state: s.id, name }).then(r => r && setRenaming('')))}>
              <input className="field grow" autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={60} aria-label={t('setup.camp.stateName')} />
              <button className="chip" disabled={busy || !name.trim()}>{t('setup.camp.stateRenameDo')}</button>
              <button type="button" className="chip" onClick={() => setRenaming('')}>{t('setup.camp.cancel')}</button>
            </form>
          ) : (
            <span className="camp-state-name">{s.start ? t('setup.camp.stateStart') : s.name}</span>
          )}
          <div className="row camp-tools">
            {!s.start && <span className="dim">{new Date(s.t).toLocaleString()}{s.auto ? ` · ${t('setup.camp.stateAuto')}` : ''}</span>}
            <button className={`chip ${armed === s.id ? 'on' : ''}`} disabled={busy} aria-expanded={armed === s.id} onClick={() => setArmed(armed === s.id ? '' : s.id)}>{t('setup.camp.stateLoad')}</button>
            {!s.start && renaming !== s.id && <button className="chip" disabled={busy} onClick={() => (setRenaming(s.id), setName(s.name))}>{t('setup.camp.stateRename')}</button>}
            {!s.start && <button className="chip" disabled={busy} title={t('setup.camp.stateDeleteTip')} onClick={() => run({ op: 'deleteState', state: s.id }, t('setup.camp.stateDeleted'))}>{t('setup.camp.stateDelete')}</button>}
          </div>
          {armed === s.id && (
            <div className="col camp-warn" role="alert">
              <span>{t('setup.camp.stateLoadWarn', { name: s.start ? t('setup.camp.stateStart') : s.name })}{active ? ` ${t('setup.camp.stateLoadLive')}` : ''}</span>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn red" disabled={busy} onClick={() => run({ op: 'loadState', state: s.id }, t('setup.camp.stateLoaded', { name: s.start ? t('setup.camp.stateStart') : s.name }))}>{t('setup.camp.stateLoadDo')}</button>
                <button className="btn" onClick={() => setArmed('')}>{t('setup.camp.cancel')}</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Add what's new from a campaign into the open game (server/pull.ts): pick the campaign, see what comes
 *  (scenes, characters, library, quests, handouts, shops, files; nothing already in the game changes), then Add.
 *  The game before it is kept as a save state. */
function Pull({ list, active, onList }: { list: Info[]; active: string; onList: (l: List) => void }) {
  const seeds = list.filter(c => c.seed);
  const me = list.find(c => c.id === active);
  // the open campaign's own seed, else the one whose name it starts with (a copy: "Cradle (copy)")
  const guess = seeds.find(c => c.id === active) || seeds.filter(c => me?.name.startsWith(c.name)).sort((a, b) => b.name.length - a.name.length)[0] || seeds[0];
  const [from, setFrom] = useState(guess?.id || '');
  const [plan, setPlan] = useState<Pulled | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPlan(null);
    if (from) void call({ op: 'pullPreview', from }).then(r => setPlan(r as unknown as Pulled | null));
  }, [from]);
  const add = async () => {
    setBusy(true);
    const r = await call({ op: 'pull', from });
    setBusy(false);
    if (!r) return;
    onList(r);
    toast(t('setup.camp.pullDone'));
    setPlan({ added: { scenes: [], characters: [], library: [], quests: [], handouts: [], shops: [] }, files: [] });
  };
  const groups = plan ? (Object.entries(plan.added) as [keyof Added, string[]][]).filter(([, l]) => l.length) : [];
  const empty = plan && !groups.length && !plan.files.length;
  return (
    <div className="col camp-states camp-pull">
      <span className="dim">{t('setup.camp.pullHint')}</span>
      <select className="field" value={from} onChange={e => setFrom(e.target.value)} aria-label={t('setup.camp.pullFrom')}>
        {seeds.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {!plan ? <span className="dim">{t('app.loading')}</span> : empty ? <span className="dim">{t('setup.camp.pullNothing')}</span> : (
        <div className="col" style={{ gap: 2 }}>
          {groups.map(([k, l]) => <span key={k}><b>{t(`setup.camp.pull.${k}`, { n: l.length })}</b> <span className="dim">{l.slice(0, 12).join(', ')}{l.length > 12 ? ' …' : ''}</span></span>)}
          {!!plan.files.length && <span><b>{t('setup.camp.pull.files', { n: plan.files.length })}</b></span>}
          <button className="btn gold" disabled={busy} onClick={() => void add()}>{t('setup.camp.pullDo')}</button>
        </div>
      )}
    </div>
  );
}

/** online: players at the table now (a new campaign opens at once and they move along). */
export function Campaigns({ online = 0 }: { online?: number }) {
  const [data, setData] = useState<List | null>(null);
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  const [armed, setArmed] = useState(''); // the campaign whose delete was clicked once
  const [busy, setBusy] = useState(false);
  const [statesOf, setStatesOf] = useState(''); // the campaign whose save states are shown
  const [pulling, setPulling] = useState(false); // the open campaign's Add-new panel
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
          <div key={c.id} className={`col camp camp-box ${active ? 'on' : ''}`} data-camp={c.id}>
            {/* the id (folder name) only on hover: the DM thinks in names */}
            <span className={`camp-name ${active ? 'ttl' : ''}`} title={t('setup.camp.idTip', { id: c.id })}>{c.name}</span>
            <div className="row camp-tools">
              {active ? <span className="dim">{t('camp.open')}</span> : (
                <button className="chip" disabled={busy} onClick={() => run({ op: 'switch', id: c.id }, t('camp.switched', { name: c.name }))}>{t('camp.switch')}</button>
              )}
              <button className="chip" disabled={busy} onClick={() => run({ op: 'duplicate', id: c.id }, t('camp.duplicated'))} title={t('camp.duplicateTip')}>{t('camp.duplicate')}</button>
              <a className="chip" href={`/api/campaigns/export?id=${encodeURIComponent(c.id)}`} download={`${c.id}.verge.json`}>{t('camp.export')}</a>
              <button className={`chip ${statesOf === c.id ? 'on' : ''}`} aria-expanded={statesOf === c.id} title={t('setup.camp.statesTip')}
                onClick={() => setStatesOf(statesOf === c.id ? '' : c.id)}>
                {c.states ? t('setup.camp.statesN', { n: c.states }) : t('setup.camp.states')}
              </button>
              {active && (
                <button className={`chip ${pulling ? 'on' : ''}`} aria-expanded={pulling} title={t('setup.camp.pullTip')} onClick={() => setPulling(!pulling)}>{t('setup.camp.pull')}</button>
              )}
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
            {active && pulling && <Pull list={data.list} active={data.active} onList={setData} />}
            {statesOf === c.id && <States id={c.id} active={active} onList={setData} />}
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
