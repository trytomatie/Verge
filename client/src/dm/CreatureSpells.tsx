// The Creature Editor's "Spellcasting" section (optional, a switch) and the spell block of its preview.
// Data: Sheet.spellcasting (ability, DC/attack auto or by hand, caster level, innate groups) + Sheet.spells and
// Sheet.slots like a PC's; the server cleans it (shared/statblock.ts cleanTemplate). Quick fill takes the slot
// table of a class level (shared/classes); the picker searches SPELLS by name, level and class.
import { useMemo, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { CLASSES } from '../../../shared/classes/index.ts';
import { slotsFor } from '../../../shared/classes/common.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS, spellKey, title, type CasterClass } from '../../../shared/spells.ts';
import { CAST_ABILITIES, castingNumbers, INNATE_PER } from '../../../shared/statblock.ts';
import type { CreatureCasting, NpcTemplate, Sheet } from '../../../shared/types.ts';
import { Toggle } from '../toggle.tsx';
import { iconFor } from '../icons.ts';
import { sign } from '../ui.tsx';
import './creature-spells.css';

const CASTER_CLASSES = (Object.keys(CLASSES) as (keyof typeof CLASSES)[]).filter(id => CLASSES[id].spellcasting);
const SPELL_CLASSES: CasterClass[] = ['bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard'];
const byLevel = (a: string, b: string) => (SPELLS[a]?.lvl ?? 9) - (SPELLS[b]?.lvl ?? 9) || a.localeCompare(b);
const spName = (k: string) => (SPELLS[k] ? t(`sp.${k}`) : title(k));
const lvlName = (l: number) => (l ? t('ce.sc.lvl', { n: l }) : t('ce.sc.cantrip'));

/** A spell's pixel icon (the bar's). */
export function SpellIcon({ k }: { k: string }) {
  const ic = iconFor({ id: `spell:${k}`, name: title(k), kind: 'spell' } as HotbarEntry);
  return <img className={`csp-ico ${ic.big ? '' : 'small'}`} src={ic.src} alt="" draggable={false} />;
}

type Target = 'slots' | number; // where the picker adds: the slot list or innate group i

export function SpellcastingGroup({ tpl, setSh }: { tpl: NpcTemplate; setSh: (patch: Partial<Sheet>) => void }) {
  const sh = tpl.sheet;
  const sc = sh.spellcasting;
  const on = !!sc;
  const [target, setTarget] = useState<Target>('slots');
  const [fillCls, setFillCls] = useState<string>('wizard');
  const [fillLvl, setFillLvl] = useState(Math.max(1, sh.level || 1));
  const auto = castingNumbers(tpl, sc?.ability || 'int');
  const setSc = (patch: Partial<CreatureCasting>) => setSh({ spellcasting: { ...(sc || { ability: 'int', dc: auto.dc, atk: auto.atk }), ...patch } });
  const toggle = (v: boolean) => (v ? setSh({ spellcasting: { ability: 'int', dc: auto.dc, atk: auto.atk } }) : setSh({ spellcasting: undefined, slots: undefined, spells: [] }));
  const slots = sh.slots || [];
  const setSlot = (i: number, n: number) => {
    const next = Array.from({ length: 9 }, (_, j) => (j === i ? n : slots[j] || 0));
    while (next.length && !next[next.length - 1]) next.pop();
    setSh({ slots: next.length ? next : undefined });
  };
  const fill = () => {
    const cs = CLASSES[fillCls as keyof typeof CLASSES]?.spellcasting;
    if (!cs) return;
    setSh({ slots: slotsFor(cs.kind, fillLvl), spellcasting: { ...(sc || auto), ability: cs.ability as CreatureCasting['ability'], level: fillLvl, ...(sc?.fixed ? {} : castingNumbers(tpl, cs.ability)) } as CreatureCasting });
  };
  const innate = sc?.innate || [];
  const setInnate = (list: CreatureCasting['innate']) => setSc({ innate: list?.length ? list : undefined });
  const add = (k: string) => {
    if (target === 'slots') {
      if (!sh.spells.map(spellKey).includes(k)) setSh({ spells: [...sh.spells, k].sort(byLevel) });
    } else setInnate(innate.map((g, i) => (i === target && !g.spells.includes(k) ? { ...g, spells: [...g.spells, k].sort(byLevel) } : g)));
  };
  const known = new Set([...sh.spells.map(spellKey), ...innate.flatMap(g => g.spells)]);
  const fixed = !!sc?.fixed;

  if (!on)
    return <Toggle on={false} onChange={toggle} label={t('ce.sc.on')} />;
  return (
    <div className="col csp">
      <Toggle on onChange={toggle} label={t('ce.sc.on')} />
      <div className="ce-grid">
        <label className="ce-l"><span>{t('ce.sc.ability')}</span>
          <select className="field" value={sc!.ability} onChange={e => setSc({ ability: e.target.value as CreatureCasting['ability'], ...(fixed ? {} : castingNumbers(tpl, e.target.value as CreatureCasting['ability'])) })}>
            {CAST_ABILITIES.map(a => <option key={a} value={a}>{t(`ce.sc.ab.${a}`)}</option>)}
          </select>
        </label>
        <label className="ce-l"><span>{t('ce.sc.dc')}</span>
          {fixed ? <input className="field ce-num" type="number" value={sc!.dc} onChange={e => setSc({ dc: Math.max(1, Math.min(40, Math.round(+e.target.value || 0))) })} /> : <span className="ce-val" title={t('ce.sc.autoTip')}>{auto.dc}</span>}
        </label>
        <label className="ce-l"><span>{t('ce.sc.atk')}</span>
          {fixed ? <input className="field ce-num" type="number" value={sc!.atk} onChange={e => setSc({ atk: Math.max(-10, Math.min(30, Math.round(+e.target.value || 0))) })} /> : <span className="ce-val" title={t('ce.sc.autoTip')}>{sign(auto.atk)}</span>}
        </label>
        <label className="ce-l" title={t('ce.sc.levelTip')}><span>{t('ce.sc.level')}</span>
          <input className="field ce-num" type="number" min={1} max={20} placeholder={String(sh.level || 1)} value={sc!.level ?? ''} onChange={e => setSc({ level: e.target.value ? Math.max(1, Math.min(20, Math.round(+e.target.value))) : undefined })} />
        </label>
      </div>
      <Toggle on={fixed} onChange={v => setSc(v ? { fixed: true, dc: sc!.dc || auto.dc, atk: sc!.atk ?? auto.atk } : { fixed: undefined, ...auto })} label={t('ce.sc.manual')} title={t('ce.sc.autoTip')} />

      <span className="dim csp-sub">{t('ce.sc.slots')}</span>
      <div className="row wrap csp-slots">
        {Array.from({ length: 9 }, (_, i) => (
          <label key={i} className="csp-slot"><span>{i + 1}</span>
            <input className="field" type="number" min={0} max={9} value={slots[i] || 0} onChange={e => setSlot(i, Math.max(0, Math.min(9, Math.round(+e.target.value || 0))))} aria-label={t('ce.sc.lvl', { n: i + 1 })} />
          </label>
        ))}
      </div>
      <div className="row wrap csp-fill">
        <span className="dim">{t('ce.sc.fill')}</span>
        <input className="field ce-num" type="number" min={1} max={20} value={fillLvl} onChange={e => setFillLvl(Math.max(1, Math.min(20, Math.round(+e.target.value || 1))))} aria-label={t('ce.sc.fillLevel')} />
        <select className="field" value={fillCls} onChange={e => setFillCls(e.target.value)} aria-label={t('ce.sc.fillClass')}>
          {CASTER_CLASSES.map(id => <option key={id} value={id}>{t(`cls.${id}`)}</option>)}
        </select>
        <button className="chip" onClick={fill}>{t('ce.sc.fillBtn')}</button>
      </div>

      <div className="row csp-sub">
        <span className="dim grow">{t('ce.sc.slotSpells')}</span>
        <button className={`chip ${target === 'slots' ? 'on' : ''}`} onClick={() => setTarget('slots')}>{t('ce.sc.addHere')}</button>
      </div>
      <Chips keys={sh.spells.map(spellKey).sort(byLevel)} onRemove={k => setSh({ spells: sh.spells.filter(x => spellKey(x) !== k) })} />

      <div className="row csp-sub">
        <span className="dim grow">{t('ce.sc.innate')}</span>
        <button className="chip" onClick={() => { setInnate([...innate, { per: 1, spells: [] }]); setTarget(innate.length); }}>{t('ce.sc.addInnate')}</button>
      </div>
      {innate.map((g, i) => (
        <div key={i} className="col csp-innate">
          <div className="row">
            <select className="field" value={g.per} onChange={e => setInnate(innate.map((x, j) => (j === i ? { ...x, per: +e.target.value } : x)))} aria-label={t('ce.sc.innate')}>
              {[...new Set([...INNATE_PER, g.per])].map(n => <option key={n} value={n}>{n ? t('ce.sc.perDay', { n }) : t('ce.sc.atWill')}</option>)}
            </select>
            <span className="grow" />
            <button className={`chip ${target === i ? 'on' : ''}`} onClick={() => setTarget(i)}>{t('ce.sc.addHere')}</button>
            <button className="icon-btn" onClick={() => { setInnate(innate.filter((_, j) => j !== i)); setTarget('slots'); }} aria-label={t('ce.remove')}>✕</button>
          </div>
          <Chips keys={g.spells} onRemove={k => setInnate(innate.map((x, j) => (j === i ? { ...x, spells: x.spells.filter(y => y !== k) } : x)))} />
        </div>
      ))}

      <SpellPicker known={known} onAdd={add} where={target === 'slots' ? t('ce.sc.slotSpells') : innate[target] ? (innate[target].per ? t('ce.sc.perDay', { n: innate[target].per }) : t('ce.sc.atWill')) : ''} />
    </div>
  );
}

function Chips({ keys, onRemove }: { keys: string[]; onRemove: (k: string) => void }) {
  if (!keys.length) return <span className="dim csp-empty">{t('ce.sc.empty')}</span>;
  return (
    <div className="row wrap ce-chips">
      {keys.map(k => (
        <span key={k} className="chip on csp-chip" title={lvlName(SPELLS[k]?.lvl ?? 0)}>
          <SpellIcon k={k} />{spName(k)}
          <button className="icon-btn" onClick={() => onRemove(k)} aria-label={t('ce.remove')}>✕</button>
        </span>
      ))}
    </div>
  );
}

function SpellPicker({ known, onAdd, where }: { known: Set<string>; onAdd: (k: string) => void; where: string }) {
  const [q, setQ] = useState('');
  const [lvl, setLvl] = useState('');
  const [cls, setCls] = useState('');
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Object.keys(SPELLS)
      .filter(k => (!lvl || SPELLS[k].lvl === +lvl) && (!cls || SPELLS[k].classes.includes(cls as CasterClass)) && (!s || k.includes(s) || t(`sp.${k}`).toLowerCase().includes(s)))
      .sort(byLevel)
      .slice(0, 48);
  }, [q, lvl, cls]);
  return (
    <div className="col csp-pick">
      <span className="dim csp-sub">{t('ce.sc.pick', { where })}</span>
      <div className="row wrap" style={{ gap: 4 }}>
        <input className="field grow" value={q} placeholder={t('ce.sc.search')} onChange={e => setQ(e.target.value)} aria-label={t('ce.sc.search')} />
        <select className="field" value={lvl} onChange={e => setLvl(e.target.value)} aria-label={t('ce.sc.anyLevel')}>
          <option value="">{t('ce.sc.anyLevel')}</option>
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(l => <option key={l} value={l}>{lvlName(l)}</option>)}
        </select>
        <select className="field" value={cls} onChange={e => setCls(e.target.value)} aria-label={t('ce.sc.anyClass')}>
          <option value="">{t('ce.sc.anyClass')}</option>
          {SPELL_CLASSES.map(c => <option key={c} value={c}>{t(`cls.${c}`)}</option>)}
        </select>
      </div>
      <div className="csp-results">
        {hits.length ? hits.map(k => (
          <button key={k} className={`csp-hit ${known.has(k) ? 'on' : ''}`} disabled={known.has(k)} onClick={() => onAdd(k)} title={t(`sp.${k}.text`)}>
            <SpellIcon k={k} /><span className="grow">{spName(k)}</span><span className="dim">{SPELLS[k].lvl || t('ce.sc.cantripShort')}</span>
          </button>
        )) : <span className="dim">{t('ce.sc.none')}</span>}
      </div>
    </div>
  );
}

/** The preview's spell block, 5e stat block style. */
export function SpellBlock({ tpl }: { tpl: NpcTemplate }) {
  const sh = tpl.sheet, sc = sh.spellcasting;
  if (!sc) return null;
  const list = (keys: string[]) => keys.map(spName).join(', ').toLowerCase();
  const slotSpells = sh.spells.map(spellKey).filter(k => SPELLS[k]);
  const levels = [...new Set(slotSpells.map(k => SPELLS[k].lvl))].sort((a, b) => a - b);
  const n = sc.fixed ? sc : castingNumbers(tpl, sc.ability); // the server recomputes the auto numbers on save
  const intro = { name: sh.name, level: sc.level || sh.level || 1, ab: t(`ce.sc.ab.${sc.ability}`), dc: n.dc, atk: sign(n.atk) };
  return (
    <div className="csp-block">
      {slotSpells.length > 0 && (
        <p><b><i>{t('ce.sb.title')}</i></b> {t('ce.sb.intro', intro)}
          {levels.map(l => (
            <span key={l} className="csp-line">{l ? t('ce.sb.level', { n: l, slots: sh.slots?.[l - 1] || 0 }) : t('ce.sb.cantrips')}: <i>{list(slotSpells.filter(k => SPELLS[k].lvl === l))}</i></span>
          ))}
        </p>
      )}
      {!!sc.innate?.length && (
        <p><b><i>{t('ce.sb.innate')}</i></b> {t('ce.sb.innateIntro', intro)}
          {sc.innate.map((g, i) => <span key={i} className="csp-line">{g.per ? t('ce.sc.perDay', { n: g.per }) : t('ce.sc.atWill')}: <i>{list(g.spells)}</i></span>)}
        </p>
      )}
    </div>
  );
}
