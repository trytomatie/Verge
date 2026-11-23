// The level-up's feat step (optional rule, Settings.feats): every feat as a chip with its pixel tooltip
// (rule text, half-feat, prerequisite, how much the engine does), unmet prerequisites greyed out; the picked
// feat's ability +1 and its choices below, drawn like the other picks. Rules: shared/feat-rules.ts.
import { choiceKey, featOptions, preOk, preText } from '../../../shared/feat-rules.ts';
import { FEATS, featOf, type FeatDef, type SheetFeat } from '../../../shared/feats.ts';
import { t, tm } from '../../../shared/i18n/index.ts';
import type { Sheet } from '../../../shared/types.ts';
import { featIconOf } from '../icons.ts';
import { kitIcon, TipBox, usePixelTip } from '../pixeltip.tsx';
import { UiIcon } from '../toggle.tsx';
import { abbr, skillLabel } from '../ui.tsx';
import { Choose, label, SpellGrid } from './parts.tsx';
import { OptionTip } from './tips.tsx';

const SRC_ORDER = ['phb', 'xge', 'tce'] as const;

/** A feat's tooltip: the rule, the +1, the prerequisite, the source and how much is automated. */
export function FeatTip({ d, sh }: { d: FeatDef; sh?: Sheet }) {
  const pre = preText(d);
  const taken = !!sh?.feats?.some(f => f.id === d.id);
  return (
    <TipBox title={t(`feat.${d.id}`)} cat={t(`feat.src.${d.src}`)} src={kitIcon(featIconOf(d.id))} big>
      {d.ab && <span className="tip-big">{t('feat.half', { abs: d.ab.map(a => abbr(a)).join(' / ') })}</span>}
      <span>{t(`feat.${d.id}.text`)}</span>
      {pre && <span className={sh && !preOk(d, sh) ? 'cc-err' : 'dim'}>{t('feat.pre', { what: tm(pre) })}</span>}
      {taken && <span className="cc-err">{t('feat.taken')}</span>}
      <span className="dim">{t(`feat.auto.${d.auto || 'none'}`)}</span>
    </TipBox>
  );
}

const optLabel = (key: string, o: string) => (key === 'skill' ? skillLabel(o) : label(key, o));

export function FeatPick({ sh, value, onChange }: { sh: Sheet; value?: SheetFeat; onChange: (f: SheetFeat | undefined) => void }) {
  const tip = usePixelTip();
  const d = featOf(value?.id);
  const picks = value?.picks || {};
  const set = (p: Partial<SheetFeat>) => value && onChange({ ...value, ...p });
  const setPick = (id: string, v: string[]) => {
    // a changed class (Magic Initiate) or skill (Prodigy) clears the picks that depend on it
    const next = { ...picks, [id]: v };
    for (const ch of d?.choices || []) if (ch.spell?.listFrom === id || (ch.from === 'expertise' && id !== ch.id)) next[ch.id] = (next[ch.id] || []).filter(x => featOptions(ch, sh, next).includes(x));
    set({ picks: next });
  };
  return (
    <>
      {tip.node}
      <span className="dim">{t('lv.featPick')}</span>
      {SRC_ORDER.map(src => (
        <div key={src} className="col">
          <span className="dim">{t(`feat.src.${src}`)}</span>
          <div className="cc-chips">
            {FEATS.filter(f => f.src === src).map(f => {
              const on = value?.id === f.id;
              const off = !on && (!preOk(f, sh) || !!sh.feats?.some(x => x.id === f.id));
              return (
                <button key={f.id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} aria-disabled={off || undefined}
                  {...tip.on(() => <FeatTip d={f} sh={sh} />)} onClick={() => !off && onChange(on ? undefined : { id: f.id, ...(f.ab?.length === 1 ? { ab: f.ab[0] } : {}) })}
                  style={off ? { opacity: 0.45 } : undefined}>
                  <UiIcon id={featIconOf(f.id)} />{t(`feat.${f.id}`)}{f.ab ? ' +1' : ''}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {d?.ab && d.ab.length > 1 && (
        <Choose title={t('feat.abPick')} count={1} options={d.ab} value={value?.ab ? [value.ab] : []} onChange={v => set({ ab: v[0] as SheetFeat['ab'] })}
          labelOf={a => `${abbr(a)} ${sh.abilities[a as keyof Sheet['abilities']]}`} disabled={a => sh.abilities[a as keyof Sheet['abilities']] >= 20} tipOf={a => <OptionTip k="ab" o={a} />} />
      )}
      {d?.choices?.map(ch => {
        const opts = featOptions(ch, sh, picks);
        const v = picks[ch.id] || [];
        if (ch.from === 'spell') return <SpellGrid key={ch.id} title={t(`featc.${ch.id}`)} count={ch.count} options={opts} value={v} onChange={x => setPick(ch.id, x)} />;
        return (
          <Choose key={ch.id} title={t(`featc.${ch.id}`)} count={ch.count} options={opts} value={v} onChange={x => setPick(ch.id, x)}
            labelOf={o => optLabel(choiceKey(ch, o), o)} tipOf={o => <OptionTip k={choiceKey(ch, o)} o={o} />} />
        );
      })}
    </>
  );
}

/** The summary line of a feat pick ("Resilient (WIS +1)"). */
export const featSummary = (f: SheetFeat) => `${t(`feat.${f.id}`)}${f.ab ? ` (${abbr(f.ab)} +1)` : ''}`;
