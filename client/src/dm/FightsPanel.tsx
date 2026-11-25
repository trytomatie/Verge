// The DM's Fights tab (right rail): the active scene's named areas (shared/areas.ts; marked with boxes on the
// map, outlined there for the DM only) and its prepared fights (server/encounters.ts): a list with Start, Edit
// and Remove, and a simple editor (creatures with counts and where they stand, hidden at first, tactics, when
// it starts, an opening line). All DM-only: players never get areas or prepared fights.
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { doorBox } from '../../../shared/doors.ts';
import type { FightGroup, GameState, Id, PreparedFight, Scene } from '../../../shared/types.ts';
import { Section, send } from '../ui.tsx';
import { Segmented, Toggle } from '../toggle.tsx';
import { PreparedDifficulty } from './DifficultyTag.tsx';

type When = 'hand' | 'area' | 'door';
type Draft = { id?: Id; name: string; groups: FightGroup[]; hidden: boolean; tactics: string; when: When; area: Id; door: Id; narration: string };

const doorName = (sc: Scene, id: Id) => {
  const d = sc.doors?.find(x => x.id === id);
  if (!d) return '?';
  const b = doorBox(d);
  return t('fi.door', { x: b.x, y: b.y });
};
const areaName = (sc: Scene, id?: Id) => sc.areas?.find(a => a.id === id)?.name || '?';

/** "Kobold x3 in the cellar, Archer x1 on 2 cells" */
function what(state: GameState, sc: Scene, e: PreparedFight) {
  return e.groups.map(g => `${state.library[g.libraryId]?.sheet.name || '?'}${g.count > 1 ? ` x${g.count}` : ''} ${g.area ? t('fi.inArea', { area: areaName(sc, g.area) }) : t('fi.onCells', { n: g.cells?.length || 0 })}`).join(', ');
}
function when(sc: Scene, e: PreparedFight) {
  const tr = e.trigger;
  if (!tr) return t('fi.byHand');
  return 'area' in tr ? t('fi.onArea', { area: areaName(sc, tr.area) }) : t('fi.onDoor', { door: doorName(sc, tr.door) });
}

export function FightsPanel({ state, onMark, marking }: { state: GameState; onMark: (name: string) => void; marking?: string }) {
  const sc = state.scenes[state.activeScene];
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  if (!sc) return null;
  const blank = (): Draft => {
    const lib = Object.keys(state.library)[0] || '';
    const area = sc.areas?.[0]?.id || '';
    return { name: '', groups: lib ? [{ libraryId: lib, count: 1, area: area || undefined }] : [], hidden: false, tactics: '', when: 'hand', area, door: sc.doors?.[0]?.id || '', narration: '' };
  };
  const edit = (e: PreparedFight): Draft => ({
    id: e.id, name: e.name, groups: e.groups.map(g => ({ ...g })), hidden: !!e.hidden, tactics: e.tactics || '', narration: e.narration || '',
    when: !e.trigger ? 'hand' : 'area' in e.trigger ? 'area' : 'door',
    area: e.trigger && 'area' in e.trigger ? e.trigger.area : sc.areas?.[0]?.id || '',
    door: e.trigger && 'door' in e.trigger ? e.trigger.door : sc.doors?.[0]?.id || '',
  });
  const mark = () => {
    const n = name.trim();
    if (!n) return;
    onMark(n);
    setName('');
  };

  return (
    <div className="col fightspanel" style={{ gap: 10 }}>
      <Section title={t('ar.title')}>
        {marking && <span className="dim" role="status">{t('ar.marking', { name: marking })}</span>}
        {!sc.areas?.length && <span className="dim">{t('ar.none')}</span>}
        {sc.areas?.map(a => (
          <div key={a.id} className="row" data-area={a.name}>
            <span className="grow">{a.name}</span>
            <span className="dim">{t('ar.cells', { n: a.cells.length })}</span>
            <button className="chip" title={t('ar.markTip')} onClick={() => onMark(a.name)}>{t('ar.more')}</button>
            <button className="chip" onClick={() => send({ type: 'areaRemove', id: a.id })}>{t('ar.remove')}</button>
          </div>
        ))}
        <form className="row" onSubmit={e => (e.preventDefault(), mark())}>
          <input className="field grow" value={name} onChange={e => setName(e.target.value)} placeholder={t('ar.namePh')} aria-label={t('ar.namePh')} />
          <button className="btn" type="submit" disabled={!name.trim()} title={t('ar.markTip')}>{t('ar.mark')}</button>
        </form>
      </Section>

      <Section title={t('fi.title')} right={!draft && <button className="chip" onClick={() => setDraft(blank())}>{t('fi.new')}</button>}>
        {draft && <FightEditor state={state} sc={sc} draft={draft} setDraft={setDraft} />}
        {!sc.encounters?.length && !draft && <span className="dim">{t('fi.none')}</span>}
        {sc.encounters?.map(e => (
          <div key={e.id} className="card col" data-fight={e.name} style={{ gap: 3 }}>
            <div className="row">
              <b className="grow">{e.name}</b>
              {e.done && <span className="dim">{t('fi.started')}</span>}
            </div>
            <span className="dim">{what(state, sc, e)}</span>
            <span className="dim">{when(sc, e)}{e.hidden ? ` · ${t('fi.hiddenShort')}` : ''}</span>
            <PreparedDifficulty state={state} e={e} />
            <div className="row" style={{ gap: 4 }}>
              <button className="btn gold" onClick={() => send({ type: 'encounterStart', id: e.id })}>{e.done ? t('fi.again') : t('fi.start')}</button>
              <button className="chip" onClick={() => setDraft(edit(e))}>{t('fi.edit')}</button>
              <button className="chip" onClick={() => send({ type: 'encounterRemove', id: e.id })}>{t('fi.remove')}</button>
            </div>
          </div>
        ))}
      </Section>
    </div>
  );
}

function FightEditor({ state, sc, draft, setDraft }: { state: GameState; sc: Scene; draft: Draft; setDraft: (d: Draft | null) => void }) {
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const setGroup = (i: number, p: Partial<FightGroup>) => set({ groups: draft.groups.map((g, j) => (j === i ? { ...g, ...p } : g)) });
  const lib = Object.values(state.library);
  const areas = sc.areas || [];
  const save = async () => {
    const trigger = draft.when === 'area' && draft.area ? { area: draft.area } : draft.when === 'door' && draft.door ? { door: draft.door } : null;
    const groups = draft.groups.map(g => (g.area ? { libraryId: g.libraryId, count: g.count, area: g.area } : { libraryId: g.libraryId, count: g.count, cells: g.cells }));
    const r = await send({ type: 'encounterPrep', id: draft.id, name: draft.name, groups, hidden: draft.hidden, tactics: draft.tactics, narration: draft.narration, trigger });
    if (r.ok) setDraft(null);
  };
  return (
    <form className="card col fighteditor" style={{ gap: 6 }} onSubmit={e => (e.preventDefault(), save())}>
      <input className="field" value={draft.name} onChange={e => set({ name: e.target.value })} placeholder={t('fi.name')} aria-label={t('fi.name')} />
      <span className="ttl">{t('fi.what')}</span>
      {!lib.length && <span className="dim">{t('fi.noLib')}</span>}
      {!areas.length && <span className="dim">{t('fi.needArea')}</span>}
      {draft.groups.map((g, i) => (
        <div key={i} className="row" style={{ gap: 4 }} data-group={i}>
          <select className="field grow" value={g.libraryId} onChange={e => setGroup(i, { libraryId: e.target.value })} aria-label={t('fi.creature')}>
            {lib.map(n => <option key={n.id} value={n.id}>{n.sheet.name}</option>)}
          </select>
          <input className="field" type="number" min={1} max={20} style={{ width: 48 }} value={g.count} onChange={e => setGroup(i, { count: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} aria-label={t('fi.count')} />
          <select className="field" value={g.area || ''} onChange={e => setGroup(i, { area: e.target.value || undefined })} aria-label={t('fi.where')}>
            {!g.area && g.cells?.length ? <option value="">{t('fi.onCells', { n: g.cells.length })}</option> : !g.area && <option value="">{t('fi.pickArea')}</option>}
            {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <button type="button" className="icon-btn" aria-label={t('fi.removeGroup')} onClick={() => set({ groups: draft.groups.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      {lib.length > 0 && <button type="button" className="chip" onClick={() => set({ groups: [...draft.groups, { libraryId: lib[0].id, count: 1, area: areas[0]?.id }] })}>{t('fi.addGroup')}</button>}
      <Toggle on={draft.hidden} onChange={hidden => set({ hidden })} label={t('fi.hidden')} title={t('fi.hiddenTip')} />
      <span className="ttl">{t('fi.when')}</span>
      <Segmented<When> value={draft.when} label={t('fi.when')} onChange={w => set({ when: w })}
        options={[{ v: 'hand', label: t('fi.whenHand') }, { v: 'area', label: t('fi.whenArea') }, { v: 'door', label: t('fi.whenDoor') }]} />
      {draft.when === 'area' && (
        <select className="field" value={draft.area} onChange={e => set({ area: e.target.value })} aria-label={t('fi.whenArea')}>
          {!areas.length && <option value="">{t('fi.pickArea')}</option>}
          {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      )}
      {draft.when === 'door' && (
        <select className="field" value={draft.door} onChange={e => set({ door: e.target.value })} aria-label={t('fi.whenDoor')}>
          {!sc.doors?.length && <option value="">{t('fi.noDoor')}</option>}
          {sc.doors?.map(d => <option key={d.id} value={d.id}>{doorName(sc, d.id)}</option>)}
        </select>
      )}
      <textarea className="field" rows={2} value={draft.tactics} onChange={e => set({ tactics: e.target.value })} placeholder={t('fi.tacticsPh')} aria-label={t('fi.tactics')} />
      <input className="field" value={draft.narration} onChange={e => set({ narration: e.target.value })} placeholder={t('fi.linePh')} aria-label={t('fi.line')} />
      <div className="row" style={{ gap: 4 }}>
        <button type="submit" className="btn gold">{t('fi.save')}</button>
        <button type="button" className="chip" onClick={() => setDraft(null)}>{t('fi.cancel')}</button>
      </div>
    </form>
  );
}
