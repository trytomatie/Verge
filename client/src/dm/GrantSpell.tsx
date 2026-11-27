// The DM's "Grant spell…" picker (token menu and character card): every spell of levels 0-9 as square slots,
// searchable and filtered by level and class, the pixel tooltip on hover, and how the PC casts it: with its
// spell slots (always prepared, kept on level-ups) or innate, N per long rest / at will. Sends the engine's
// grantSpell {char, spell, per?}; ungrantSpell takes one away (the card's "Granted spells").
// Opened through openGrantSpell(charId); GrantSpellHost is mounted once on the DM screen.
// Pick mode (openGrantSpell({ pick })): no PC; "Add" hands {name, per} to the callback instead of granting.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS, statsOf, title, type CasterClass } from '../../../shared/spells.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { SpellTip } from '../create/tips.tsx';
import { iconFor } from '../icons.ts';
import { usePixelTip } from '../pixeltip.tsx';
import { Segmented } from '../toggle.tsx';
import { send } from '../ui.tsx';
import './grant-spell.css';

const MAX_LVL = 9;
const LEVELS = Array.from({ length: MAX_LVL + 1 }, (_, i) => i);
const CLASSES: CasterClass[] = ['bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard'];
const PER = [0, 1, 2, 3]; // innate uses per long rest (0 = at will)
const ALL = Object.keys(SPELLS).filter(k => SPELLS[k].lvl <= MAX_LVL).sort((a, b) => SPELLS[a].lvl - SPELLS[b].lvl || a.localeCompare(b));
const spName = (k: string) => t(`sp.${k}`);
export const spellIcon = (k: string) => iconFor({ id: `spell:${k}`, name: title(k), kind: 'spell' } as HotbarEntry);
/** How a grant is cast, for the card: "With spell slots", "2 per long rest", "At will". */
export const grantHow = (per?: number) => (per === undefined ? t('gs.slots') : per ? t('gs.perRest', { n: per }) : t('gs.atWill'));

/** A spell chosen in pick mode: its English name and per (unset = with spell slots, else innate per long rest). */
export type PickedSpell = { name: string; per?: number };
type Open = Id | { pick: (spell: PickedSpell) => void };
let opener: ((o: Open | null) => void) | null = null;
/** Opens the picker for a PC, or in pick mode ({ pick }) to choose a spell for something else (the reward editor). */
export const openGrantSpell = (o: Open) => opener?.(o);

export function GrantSpellHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  if (open && typeof open === 'object') return <GrantSpell onPick={open.pick} onClose={() => setOpen(null)} />;
  const c = open ? state.characters[open] : undefined;
  if (!c || c.kind !== 'pc') return null;
  return <GrantSpell key={c.id} c={c} onClose={() => setOpen(null)} />;
}

function GrantSpell({ c, onPick, onClose }: { c?: Character; onPick?: (spell: PickedSpell) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [lvl, setLvl] = useState('');
  const [cls, setCls] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [mode, setMode] = useState<'slots' | 'innate'>('slots');
  const [per, setPer] = useState(1);
  const tip = usePixelTip();
  const slotsMax = c ? statsOf(c).slotsMax.length : MAX_LVL; // highest slot level the PC has (pick mode: no PC, any)
  const granted = new Map((c?.sheet.granted || []).map(g => [g.key, g.per]));
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ALL.filter(k => (!lvl || SPELLS[k].lvl === +lvl) && (!cls || SPELLS[k].classes.includes(cls as CasterClass)) && (!s || k.includes(s) || spName(k).toLowerCase().includes(s)));
  }, [q, lvl, cls]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);

  const choose = (k: string) => {
    setPick(k);
    // like the AI's grant_spell: a cantrip or a spell the PC has slots for is cast with slots, else innate 1/rest
    const g = granted.get(k);
    if (granted.has(k)) (setMode(g === undefined ? 'slots' : 'innate'), g !== undefined && setPer(g));
    else if (SPELLS[k].lvl > slotsMax) (setMode('innate'), setPer(1));
    else setMode('slots');
  };
  const grant = async () => {
    if (!pick) return;
    if (onPick || !c) return (onPick?.({ name: title(pick), per: mode === 'innate' ? per : undefined }), onClose());
    const r = await send({ type: 'grantSpell', char: c.id, spell: pick, per: mode === 'innate' ? per : undefined });
    if (r.ok) onClose();
  };
  const d = pick ? SPELLS[pick] : undefined;
  const noSlots = d && mode === 'slots' && d.lvl > slotsMax;

  const heading = c ? t('gs.title', { name: c.sheet.name }) : t('rwd.pickSpell');
  return createPortal(
    <div className="ce-back gsp-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col gsp" role="dialog" aria-label={heading}>
        {tip.node}
        <div className="row">
          <span className="ttl grow">{heading}</span>
          <span className="dim">{list.length}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="row wrap" style={{ gap: 4 }}>
          <input className="field grow" autoFocus value={q} placeholder={t('ce.sc.search')} onChange={e => setQ(e.target.value)} aria-label={t('ce.sc.search')} />
          <select className="field" value={lvl} onChange={e => setLvl(e.target.value)} aria-label={t('ce.sc.anyLevel')}>
            <option value="">{t('ce.sc.anyLevel')}</option>
            {LEVELS.map(l => <option key={l} value={l}>{l ? t('ce.sc.lvl', { n: l }) : t('ce.sc.cantrip')}</option>)}
          </select>
          <select className="field" value={cls} onChange={e => setCls(e.target.value)} aria-label={t('ce.sc.anyClass')}>
            <option value="">{t('ce.sc.anyClass')}</option>
            {CLASSES.map(x => <option key={x} value={x}>{t(`cls.${x}`)}</option>)}
          </select>
        </div>
        <div className="gsp-grid scroll" role="listbox" aria-label={t('gs.spells')}>
          {list.map(k => {
            const ic = spellIcon(k);
            return (
              <button key={k} role="option" aria-selected={pick === k} aria-label={spName(k)} className={`islot ${pick === k ? 'on' : ''} ${granted.has(k) ? 'gsp-has' : ''}`}
                onClick={() => choose(k)} onDoubleClick={() => (choose(k), setTimeout(() => document.getElementById('gsp-go')?.click()))} {...tip.on(() => <SpellTip k={k} />)}>
                <img src={ic.src} alt="" loading="lazy" />
                <span className="n">{SPELLS[k].lvl || t('ce.sc.cantripShort')}</span>
              </button>
            );
          })}
          {!list.length && <span className="dim">{t('ce.sc.none')}</span>}
        </div>
        <div className="gsp-foot col">
          <div className="row" style={{ gap: 8 }}>
            {pick ? <><img className="gsp-ico" src={spellIcon(pick).src} alt="" /><b className="grow">{spName(pick)}</b></> : <span className="dim grow">{t('gs.pickOne')}</span>}
            {pick && granted.has(pick) && <span className="dim">{t('gs.already', { how: grantHow(granted.get(pick)) })}</span>}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Segmented label={t('gs.how')} value={mode} onChange={setMode} options={[{ v: 'slots', label: t('gs.slots') }, { v: 'innate', label: t('gs.innate') }]} />
            {mode === 'innate' && (
              <Segmented label={t('gs.uses')} value={per} onChange={setPer} options={PER.map(n => ({ v: n, label: n ? t('gs.perRest', { n }) : t('gs.atWill') }))} />
            )}
            <span className="grow" />
            <button id="gsp-go" className="btn" disabled={!pick} onClick={grant}>{t(c ? 'gs.grant' : 'rwd.add')}</button>
          </div>
          <span className="dim gsp-note">{noSlots ? t('gs.noSlots', { n: d!.lvl }) : mode === 'slots' ? t('gs.slotsNote') : t('gs.innateNote')}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
