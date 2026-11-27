// The level-up screen: one framed page per new level, BG3-style. Hit points (roll on the server or take the
// average), the subclass when it is due, the new features with their picks (a pick may unlock more, e.g. a
// pact boon), the Ability Score Improvement, new spells, the prepared list, then a summary and Confirm.
// Everything offered comes from the class data via shared/create.ts levelOffer; the server checks it again.
// Multiclassing: the first group picks the class that gains the level (levelClasses: own classes first, others greyed
// when an ability is below 13); a new class brings its multiclass skill / tool picks.
import { useState } from 'react';
import { sheetSlots } from '../../../shared/classes/common.ts';
import { TOOL_GROUPS } from '../../../shared/backgrounds.ts';
import { featureSpells, levelClasses, levelOffer, pickedBefore, schoolLimit, spellCounts, spellPickKind, swappable, validateLevel, type LevelInput, type Picks } from '../../../shared/create.ts';
import { hasKey, t, tm } from '../../../shared/i18n/index.ts';
import { ABILITIES, type Ability, type Character } from '../../../shared/types.ts';
import { abbr, send, sign, skillLabel, toast } from '../ui.tsx';
import { CLASSES } from '../../../shared/classes/index.ts';
import { usePixelTip } from '../pixeltip.tsx';
import { asList, Choose, FeatureBox, Group, label, schoolProps, SpellGrid } from './parts.tsx';
import { AbilityTip, SubclassTip } from './tips.tsx';
import { FeatPick, featSummary } from './FeatPick.tsx';
import { featAbility } from '../../../shared/feat-rules.ts';
import { Segmented } from '../toggle.tsx';
import { useGame } from '../net.ts';

export function LevelUp({ c, dm, onClose }: { c: Character; dm?: boolean; onClose: () => void }) {
  const sh = c.sheet;
  const [inp, setInp] = useState<LevelInput>({ hp: 'avg' });
  const [busy, setBusy] = useState(false);
  const tip = usePixelTip();
  const featsOn = useGame().state?.settings.feats !== false; // the optional feat rule (table rules)
  const [mode, setMode] = useState<'asi' | 'feat'>('asi');
  const set = (p: Partial<LevelInput>) => setInp(o => ({ ...o, ...p }));
  const picks: Picks = inp.choices || {};
  const featAb = featAbility(inp.feat);
  const o = levelOffer(sh, inp.subclass, picks, withAsi(sh.abilities, inp.feat ? (featAb ? { [featAb]: 1 } : {}) : inp.asi), inp.cls);
  if (!o) return null;
  const options = levelClasses(sh);
  const pickClass = (cls: typeof inp.cls) => setInp({ hp: inp.hp, cls: cls === sh.classId ? undefined : cls });
  const err = validateLevel(sh, inp, { noFeats: !featsOn });
  const have = new Set(sh.spells.map(s => s.trim().toLowerCase()));
  const known = new Set([...(sh.profs?.skills || []), ...(sh.profs?.tools || []).map(x => x.replace(/-/g, '_'))]);
  const plan = o.plan;
  const spFeats = o.features.filter(f => spellPickKind(plan, f));
  const n = plan ? spellCounts(plan, o.before, o.features) : { cantrips: 0, known: 0 };
  const taken = new Set([...have, ...featureSpells(o.features, picks), ...asList(inp.cantrips), ...asList(inp.spells), ...(inp.swap?.to ? [inp.swap.to] : [])]);
  const free = (list: string[], mine: string[]) => list.filter(k => !taken.has(k) || mine.includes(k));
  const setPick = (id: string, v: string[], count: number) => set({ choices: { ...picks, [id]: count === 1 ? v[0] ?? '' : v } });
  const asiUsed = Object.values(inp.asi || {}).reduce((a, b) => a + (b || 0), 0);
  const bump = (a: Ability, d: number) => {
    const cur = inp.asi?.[a] || 0;
    const next = Math.max(0, Math.min(2, cur + d));
    if (d > 0 && (asiUsed >= 2 || sh.abilities[a] + next > 20)) return;
    set({ asi: { ...inp.asi, [a]: next } });
  };
  const book = plan?.book ? [...[...have].filter(k => plan.spellList.includes(k)), ...asList(inp.spells), ...spFeats.filter(f => spellPickKind(plan, f) === 'known').flatMap(f => asList(picks[f.id]))] : [];
  const prepPool = plan ? (plan.book ? book : plan.spellList).filter(k => !plan.always.includes(k)) : [];
  const prepNow = inp.prepared ?? (plan?.book ? (sh.prepared || []).map(s => s.toLowerCase()) : [...have].filter(k => prepPool.includes(k)));
  // slots after the level: the whole sheet's (the multiclass table when there are several classes)
  const after = o.newClass ? [...(sh.classes || [{ id: sh.classId!, level: sh.level, subclass: sh.subclass }]), { id: o.def.id, level: 1 }] : (sh.classes || []).map(e => (e.id === o.def.id ? { ...e, level: o.level } : e));
  const slots = plan || sh.classes ? sheetSlots({ ...sh, slots: undefined, level: o.total, classes: after.length > 1 ? after : undefined }) : [];
  const classLine = `${t(`cls.${o.def.id}`)} ${o.level - 1 || ''}${o.level > 1 ? ' → ' : ''}${o.level}`;
  const swapFrom = swappable(sh, plan); // known casters may replace one known spell

  const confirm = async () => {
    setBusy(true);
    const r = await send({ type: 'levelUp', char: c.id, input: inp, override: dm && !!err });
    setBusy(false);
    if (r.ok) (toast(t('lv.done', { name: sh.name, level: o.total })), onClose());
  };

  return (
    <div className="cc-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col cc cc-lv" role="dialog" aria-label={t('lv.title', { name: sh.name })} onKeyDown={e => e.stopPropagation()}>
        <div className="row cc-head">
          <span className="ttl cc-title">{t('lv.title', { name: sh.name })}</span>
          <span className="cc-lvl">{t('lv.level', { from: sh.level, to: o.total })}</span>
          <span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="cc-lv-body">
          <div className="col scroll cc-main">
            {tip.node}
            {options.length > 1 && (
              <Group title={t('lv.class')}>
                <span className="dim">{t('lv.classHint')}</span>
                <div className="cc-chips">{options.map(x => (
                  <button key={x.cls} className={`chip ${o.def.id === x.cls ? 'on' : ''}`} disabled={x.missing.length > 0}
                    title={x.missing.length ? t('lv.classNeeds', { abs: x.missing.map(g => g.map(abbr).join('/')).join(', ') }) : undefined}
                    onClick={() => pickClass(x.cls)}>{t(`cls.${x.cls}`)}{x.level ? ` ${x.level}` : ''}</button>
                ))}</div>
              </Group>
            )}
            {o.newClass && (o.multiSkills.count > 0 || o.multiTools.length > 0) && (
              <Group title={t('lv.multiProfs')}>
                {o.multiSkills.count > 0 && <Choose title={t('ccw.skills')} count={o.multiSkills.count} options={o.multiSkills.from} value={asList(inp.multiSkills)} labelOf={skillLabel} disabled={x => known.has(x)} onChange={v => set({ multiSkills: v })} />}
                {o.multiTools.map((g, i) => <Choose key={g + i} title={label('prof', g)} count={1} options={TOOL_GROUPS[g]} value={asList(inp.multiTools?.[i])} labelOf={x => label('prof', x)}
                  onChange={v => { const next = [...(inp.multiTools || [])]; next[i] = v[0]; set({ multiTools: next }); }} />)}
              </Group>
            )}
            <Group title={t('lv.hp')}>
              <div className="cc-chips">
                <button className={`chip ${inp.hp === 'roll' ? 'on' : ''}`} onClick={() => set({ hp: 'roll' })}>{t('lv.roll', { n: o.hitDie, bonus: o.hpBonus ? sign(o.hpBonus) : '' })}</button>
                <button className={`chip ${inp.hp === 'avg' ? 'on' : ''}`} onClick={() => set({ hp: 'avg' })}>{t('lv.avg', { n: o.avgHp })}</button>
              </div>
            </Group>
            {o.subclasses.length > 0 && (
              <Group title={t('cc.subclass')}>
                <div className="cc-chips">{o.subclasses.map(s => <button key={s.id} className={`chip ${inp.subclass === s.id ? 'on' : ''}`} {...tip.on(() => <SubclassTip def={CLASSES[o.def.id]} sub={s} />)} onClick={() => set({ subclass: s.id, choices: {}, cantrips: [], spells: [] })}>{t(`sub.${s.id}`)}</button>)}</div>
              </Group>
            )}
            <Group title={t('lv.features')}>
              <div className="col">
                {o.features.filter(f => !spellPickKind(plan, f)).map(f => (
                  <FeatureBox key={f.id} f={f} level={o.level} value={asList(picks[f.id])} onChange={f.choices ? v => setPick(f.id, v, f.choices!.count) : undefined}
                    disabled={x => (f.choices?.key === 'sp' ? have.has(x) : f.choices?.key !== 'skill' ? pickedBefore(sh, f, picks).has(x) : f.id.startsWith('expertise') ? !known.has(x) || (sh.profs?.expertise || []).includes(x) : known.has(x))} />
                ))}
                {!o.features.some(f => !spellPickKind(plan, f)) && <span className="dim">{t('lv.nothing')}</span>}
              </div>
            </Group>
            {o.asi && featsOn && (
              <Group title={t('lv.asiOrFeat')}>
                <Segmented label={t('lv.asiOrFeat')} value={mode} options={[{ v: 'asi', label: t('lv.mode.asi') }, { v: 'feat', label: t('lv.mode.feat') }]}
                  onChange={m => (setMode(m), set(m === 'feat' ? { asi: undefined } : { feat: undefined }))} />
                {mode === 'feat' && <FeatPick sh={sh} value={inp.feat} onChange={f => set({ feat: f })} />}
              </Group>
            )}
            {o.asi && (!featsOn || mode === 'asi') && (
              <Group title={t('lv.asi')} right={<span className={`cc-count ${asiUsed === 2 ? 'ok' : ''}`}>{t('cc.picked', { n: asiUsed, max: 2 })}</span>}>
                <span className="dim">{t('lv.asiHint')}</span>
                <div className="cc-abils">
                  {ABILITIES.map(a => (
                    <div key={a} className="cc-abil" {...tip.on(() => <AbilityTip a={a} base={sh.abilities[a]} asi={inp.asi?.[a]} />)}>
                      <span className="k">{abbr(a)}</span>
                      <span className="m">{sh.abilities[a] + (inp.asi?.[a] || 0)}</span>
                      <div className="row" style={{ gap: 2 }}>
                        <button className="chip" disabled={!inp.asi?.[a]} onClick={() => bump(a, -1)} aria-label={`${abbr(a)} -`}>−</button>
                        <button className="chip" disabled={asiUsed >= 2 || sh.abilities[a] + (inp.asi?.[a] || 0) >= 20} onClick={() => bump(a, 1)} aria-label={`${abbr(a)} +`}>+</button>
                      </div>
                    </div>
                  ))}
                </div>
              </Group>
            )}
            {plan && (
              <>
                {spFeats.map(f => (
                  <SpellGrid key={f.id} title={hasKey(`hb.${f.id}`) ? t(`hb.${f.id}`) : f.name} count={f.choices!.count} options={free(f.choices!.options, asList(picks[f.id]))} value={asList(picks[f.id])}
                    onChange={v => set({ choices: { ...picks, [f.id]: v } })} />
                ))}
                {!o.before && plan.fixedCantrips.length > 0 && <SpellGrid title={t('cc.cantrips')} count={0} options={[]} value={[]} locked={plan.fixedCantrips} />}
                {n.cantrips > 0 && <SpellGrid title={t('lv.newCantrips')} count={n.cantrips} options={free(plan.cantripList.filter(k => !plan.fixedCantrips.includes(k)), asList(inp.cantrips))} value={asList(inp.cantrips)} onChange={v => set({ cantrips: v })} />}
                {n.known > 0 && <SpellGrid title={plan.book ? t('lv.bookAdd') : t('lv.newSpells')} count={n.known} options={free(plan.spellList, asList(inp.spells))} value={asList(inp.spells)} onChange={v => set({ spells: v })} {...schoolProps(schoolLimit(plan, have, asList(inp.spells)))} />}
                {swapFrom.length > 0 && <SpellGrid title={t('lv.swap')} note={t('lv.swapFrom')} count={1} options={swapFrom} value={inp.swap ? [inp.swap.from] : []}
                  onChange={v => set({ swap: v[0] ? { from: v[0], to: inp.swap?.to || '' } : undefined })} />}
                {inp.swap && <SpellGrid title={t('lv.swapTo')} count={1} options={free(plan.spellList, [inp.swap.to]).filter(k => k !== inp.swap!.from)} value={inp.swap.to ? [inp.swap.to] : []}
                  onChange={v => set({ swap: { from: inp.swap!.from, to: v[0] || '' } })} {...schoolProps(schoolLimit(plan, [...have].filter(k => k !== inp.swap!.from), [...asList(inp.spells), ...(inp.swap.to ? [inp.swap.to] : [])]))} />}
                {plan.prepared > 0 && <SpellGrid title={t('cc.prepared')} count={plan.prepared} options={prepPool} value={prepNow.filter(k => prepPool.includes(k))} onChange={v => set({ prepared: v })} />}
                {plan.always.length > 0 && <SpellGrid title={t('cc.always')} count={0} options={[]} value={[]} locked={plan.always} />}
              </>
            )}
          </div>
          <aside className="col cc-side cc-summary">
            <span className="ttl">{t('lv.summary')}</span>
            <span>{t('lv.level', { from: sh.level, to: o.total })} · {classLine}{o.sub ? ` · ${t(`sub.${o.sub.id}`)}` : ''}</span>
            <span>{t('lv.hp')}: {sh.hp.max} → {inp.hp === 'avg' ? sh.hp.max + o.avgHp : `${sh.hp.max} + d${o.hitDie}${o.hpBonus ? sign(o.hpBonus) : ''}`}</span>
            {o.profTo !== o.profFrom && <span className="cc-up">{t('lv.prof', { from: sign(o.profFrom), to: sign(o.profTo) })}</span>}
            {slots.length > 0 && <span>{t('lv.slots', { slots: slots.join(' / ') })}</span>}
            {o.features.map(f => <span key={f.id} className="cc-up">+ {hasKey(`hb.${f.id}`) ? t(`hb.${f.id}`) : f.name}{picks[f.id] && !spellPickKind(plan, f) ? `: ${asList(picks[f.id]).map(x => (f.choices!.key === 'skill' ? skillLabel(x) : label(f.choices!.key, x))).join(', ')}` : ''}</span>)}
            {o.asi && ABILITIES.filter(a => inp.asi?.[a]).map(a => <span key={a} className="cc-up">{abbr(a)} {sign(inp.asi![a]!)}</span>)}
            {o.asi && inp.feat && <span className="cc-up">+ {t('lv.mode.feat')}: {featSummary(inp.feat)}</span>}
            {inp.swap?.to && <span className="cc-up">{label('sp', inp.swap.from)} → {label('sp', inp.swap.to)}</span>}
            <span className="grow" />
            <span className={err ? 'cc-err' : 'cc-ok'}>{err ? t('cc.missing', { what: tm(err) }) : t('cc.ready')}</span>
            <button className="btn gold" disabled={busy || (!!err && !dm)} onClick={confirm}>{t('lv.confirm')}</button>
          </aside>
        </div>
      </div>
    </div>
  );
}

const withAsi = (ab: Record<Ability, number>, asi?: Partial<Record<Ability, number>>) => {
  const out = { ...ab };
  for (const a of ABILITIES) out[a] += asi?.[a] || 0;
  return out;
};
