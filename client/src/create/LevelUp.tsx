// The level-up screen: one framed page per new level, BG3-style. Hit points (roll on the server or take the
// average), the subclass when it is due, the new features with their picks (a pick may unlock more, e.g. a
// pact boon), the Ability Score Improvement, new spells, the prepared list, then a summary and Confirm.
// Everything offered comes from the class data via shared/create.ts levelOffer; the server checks it again.
import { useState } from 'react';
import { slotsFor } from '../../../shared/classes/common.ts';
import { featureSpells, levelOffer, pickedBefore, schoolLimit, spellCounts, spellPickKind, swappable, validateLevel, type LevelInput, type Picks } from '../../../shared/create.ts';
import { hasKey, t, tm } from '../../../shared/i18n/index.ts';
import { ABILITIES, type Ability, type Character } from '../../../shared/types.ts';
import { abbr, send, sign, skillLabel, toast } from '../ui.tsx';
import { CLASSES } from '../../../shared/classes/index.ts';
import { usePixelTip } from '../pixeltip.tsx';
import { asList, FeatureBox, Group, label, schoolProps, SpellGrid } from './parts.tsx';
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
  const o = levelOffer(sh, inp.subclass, picks, withAsi(sh.abilities, inp.feat ? (featAb ? { [featAb]: 1 } : {}) : inp.asi));
  if (!o) return null;
  const err = validateLevel(sh, inp);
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
  const slots = plan ? slotsFor(plan.sc.kind, o.level) : [];
  const swapFrom = swappable(sh, plan); // known casters may replace one known spell

  const confirm = async () => {
    setBusy(true);
    const r = await send({ type: 'levelUp', char: c.id, input: inp, override: dm && !!err });
    setBusy(false);
    if (r.ok) (toast(t('lv.done', { name: sh.name, level: o.level })), onClose());
  };

  return (
    <div className="cc-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col cc cc-lv" role="dialog" aria-label={t('lv.title', { name: sh.name })} onKeyDown={e => e.stopPropagation()}>
        <div className="row cc-head">
          <span className="ttl cc-title">{t('lv.title', { name: sh.name })}</span>
          <span className="cc-lvl">{t('lv.level', { from: sh.level, to: o.level })}</span>
          <span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="cc-lv-body">
          <div className="col scroll cc-main">
            {tip.node}
            <Group title={t('lv.hp')}>
              <div className="cc-chips">
                <button className={`chip ${inp.hp === 'roll' ? 'on' : ''}`} onClick={() => set({ hp: 'roll' })}>{t('lv.roll', { n: o.hitDie, bonus: o.hpBonus ? sign(o.hpBonus) : '' })}</button>
                <button className={`chip ${inp.hp === 'avg' ? 'on' : ''}`} onClick={() => set({ hp: 'avg' })}>{t('lv.avg', { n: o.avgHp })}</button>
              </div>
            </Group>
            {o.subclasses.length > 0 && (
              <Group title={t('cc.subclass')}>
                <div className="cc-chips">{o.subclasses.map(s => <button key={s.id} className={`chip ${inp.subclass === s.id ? 'on' : ''}`} {...tip.on(() => sh.classId && <SubclassTip def={CLASSES[sh.classId]} sub={s} />)} onClick={() => set({ subclass: s.id, choices: {}, cantrips: [], spells: [] })}>{t(`sub.${s.id}`)}</button>)}</div>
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
            <span>{t('lv.level', { from: sh.level, to: o.level })}{o.sub ? ` · ${t(`sub.${o.sub.id}`)}` : ''}</span>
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
