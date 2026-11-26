// Pieces shared by character creation and the level-up screen: option grids, spell slots, sprite thumbs,
// labels for data keys. Everything is drawn with the pixel kit (theme.css `cc-` block).
import { useEffect, useState, type ReactNode } from 'react';
import { hasKey, t, tm } from '../../../shared/i18n/index.ts';
import type { ClassFeature } from '../../../shared/classes/types.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { animOf, sheetUrl, type SpriteInfo } from '../map/anim.ts';
import { loadLooks, lookSheet } from '../map/looks.ts';
import { isLook } from '../../../shared/look.ts';
import { iconFor } from '../icons.ts';
import { usePixelTip } from '../pixeltip.tsx';
import { OptionTip, SpellTip } from './tips.tsx';
import type { schoolLimit } from '../../../shared/create.ts';

/** The label of an option: `<key>.<option>` when translated, else the option made readable. */
export const label = (key: string, opt: string) => (hasKey(`${key}.${opt}`) ? t(`${key}.${opt}`) : opt.replace(/[_-]/g, ' ').replace(/(^|\s)([a-z])/g, (_m, a, b) => a + b.toUpperCase()));
export const spellLabel = (k: string) => label('sp', k);
export const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);
/** A feature's text at a class level: its own text() message (numbers by level), else the plain hb.<id>.text. */
export const featText = (f: ClassFeature, level = f.level) => (f.text ? tm(f.text(level)) : hasKey(`hb.${f.id}.text`) ? t(`hb.${f.id}.text`, { lvl: level }) : '');

/** A framed group with a gold title and an optional counter on the right. */
export function Group({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="cc-group">
      <div className="row cc-group-h"><span className="ttl">{title}</span><span className="grow" />{right}</div>
      {children}
    </section>
  );
}

/** Pick `count` of `options` (toggle chips; one pick replaces the other when count is 1); `tipOf` = an option's tooltip. */
export function Choose({ title, count, options, value, onChange, labelOf, disabled, tipOf }: {
  title: string; count: number; options: string[]; value: string[]; onChange: (v: string[]) => void; labelOf: (o: string) => string; disabled?: (o: string) => boolean; tipOf?: (o: string) => ReactNode;
}) {
  const tip = usePixelTip();
  const need = Math.min(count, options.length);
  const toggle = (o: string) => {
    if (value.includes(o)) return onChange(value.filter(x => x !== o));
    if (count === 1) return onChange([o]);
    if (value.length < count) onChange([...value, o]);
  };
  return (
    <Group title={title} right={<span className={`cc-count ${value.length === need ? 'ok' : ''}`}>{t('cc.picked', { n: value.length, max: need })}</span>}>
      {tip.node}
      <div className="cc-chips">
        {options.map(o => {
          const on = value.includes(o);
          const off = !on && (!!disabled?.(o) || (count > 1 && value.length >= count));
          return <button key={o} type="button" className={`chip ${on ? 'on' : ''}`} disabled={off} aria-pressed={on} onClick={() => toggle(o)} {...(tipOf ? tip.on(() => tipOf(o)) : {})}>{labelOf(o)}</button>;
        })}
      </div>
    </Group>
  );
}

/** Spells as square slots (the action bar's icon, the name under it, the description as a tooltip). */
/** SpellGrid props for a school-bound caster (Arcane Trickster, Eldritch Knight): the rule as a line, and the spells
 *  from other schools greyed once the free picks are used. */
export function schoolProps(lim: ReturnType<typeof schoolLimit>): { note?: string; blocked?: (k: string) => string | undefined } {
  if (!lim) return {};
  const schools = lim.schools.map(x => t(`cct.school.${x}`)).join(t('cc.or'));
  const vars = { schools, used: lim.used, max: lim.max };
  return { note: t('cc.schoolNote', vars), blocked: k => (lim.blocked(k) ? t('cc.schoolBlocked', vars) : undefined) };
}

/** `blocked`: options that can't be picked right now, with the reason shown greyed in their tooltip (an Arcane Trickster's
 *  picks from other schools used up); `note`: a line under the title explaining the rule; `free`: how many more may be
 *  ticked when several grids share one count (`count` is then ignored). */
export function SpellGrid({ title, count, options, value, onChange, locked = [], blocked, note, free }: {
  title: string; count: number; options: string[]; value: string[]; onChange?: (v: string[]) => void; locked?: string[]; blocked?: (k: string) => string | undefined; note?: string; free?: number;
}) {
  const shared = free !== undefined; // several grids share one count (the Prepare spells window's levels): no counter here
  const need = Math.min(count, options.length);
  const toggle = (k: string) => {
    if (!onChange) return;
    if (value.includes(k)) onChange(value.filter(x => x !== k));
    else if (shared) free > 0 && onChange([...value, k]);
    else if (count === 1) onChange([k]);
    else if (value.length < count) onChange([...value, k]);
  };
  const full = shared ? free <= 0 : count > 1 && value.length >= count;
  const tip = usePixelTip();
  return (
    <Group title={title} right={onChange && !shared ? <span className={`cc-count ${value.length === need ? 'ok' : ''}`}>{t('cc.picked', { n: value.length, max: need })}</span> : undefined}>
      {tip.node}
      {note && <span className="dim cc-note">{note}</span>}
      <div className="cc-spells">
        {[...locked, ...options.filter(k => !locked.includes(k))].map(k => {
          const lock = locked.includes(k);
          const on = lock || value.includes(k);
          const ic = iconFor({ name: k, kind: 'spell' } as HotbarEntry);
          const why = !on ? blocked?.(k) : undefined; // greyed but hoverable: the tooltip says why
          const fixed = lock || !onChange || !!why; // shown, not picked: stays focusable for its tooltip
          return (
            <button key={k} type="button" className={`cc-spell ${on ? 'on' : ''} ${lock ? 'lock' : ''} ${why ? 'blocked' : ''}`} {...tip.on(() => <>{why && <div className="cc-why">{why}</div>}<SpellTip k={k} /></>)} aria-pressed={on} aria-label={spellLabel(k)}
              aria-disabled={fixed || undefined} title={why} disabled={!fixed && !on && full} onClick={() => !fixed && toggle(k)}>
              <span className="cc-slot"><img src={ic.src} alt="" /></span>
              <span className="n">{spellLabel(k)}</span>
            </button>
          );
        })}
      </div>
    </Group>
  );
}

/** A feature: name, our text, and its picks when it has any. */
export function FeatureBox({ f, level, value, onChange, disabled }: { f: ClassFeature; level?: number; value?: string[]; onChange?: (v: string[]) => void; disabled?: (o: string) => boolean }) {
  const text = featText(f, level);
  return (
    <div className="cc-feat">
      <b>{hasKey(`hb.${f.id}`) ? t(`hb.${f.id}`) : f.name}</b>
      {text && <span className="dim">{text}</span>}
      {f.choices && onChange && (
        <Choose title={t('cc.choose', { n: f.choices.count })} count={f.choices.count} options={f.choices.options} value={value || []} onChange={onChange}
          labelOf={o => label(f.choices!.key, o)} disabled={disabled} tipOf={o => <OptionTip k={f.choices!.key} o={o} f={f} level={level} />} />
      )}
    </div>
  );
}

let spriteList: Promise<SpriteInfo[]> | null = null;
/** Character sprites (assets/sprites/index.json; effect sheets left out). */
export const sprites = () => (spriteList ??= fetch('/assets/sprites/index.json').then(r => (r.ok ? r.json() : [])).then((l: SpriteInfo[]) => l.filter(s => s.kind !== 'fx')).catch(() => []));
export function useSprites() {
  const [list, setList] = useState<SpriteInfo[]>([]);
  useEffect(() => void sprites().then(setList), []);
  return list;
}
const frameOf = (s: SpriteInfo) => animOf(s.anims, 'idle', 'down')?.[0] || animOf(s.anims, 'walk', 'down')?.[0] || [0, 0];

/** One frame of a sprite at an integer scale, nearest-neighbour. */
export function SpriteThumb({ s, size = 64 }: { s: SpriteInfo; size?: number }) {
  const c = frameOf(s);
  const k = Math.max(1, Math.floor(size / Math.max(s.w, s.h)));
  return <span className="cc-sprite" style={{ width: s.w, height: s.h, zoom: k, backgroundImage: `url(${sheetUrl(s)})`, backgroundPosition: `${-c[0]}px ${-c[1]}px` }} />;
}

/** A square portrait cut from the sprite's head (top middle of its first frame), as a small PNG data url.
 *  A built look ("look:..." id) is baked first and cut the same way. */
export async function spritePortrait(s: SpriteInfo): Promise<string> {
  const look = isLook(s.id) ? (await loadLooks(), lookSheet(s.id)) : null;
  if (isLook(s.id) && !look) return '';
  return new Promise(res => {
    const cut = (img: CanvasImageSource) => {
      const [fx, fy] = frameOf(s);
      const side = Math.round(Math.min(s.w, s.h) * 0.6);
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d')!;
      g.imageSmoothingEnabled = false;
      g.drawImage(img, fx + Math.round((s.w - side) / 2), fy + 2, side, side, 0, 0, 64, 64);
      res(cv.toDataURL('image/png'));
    };
    if (look) return cut(look.canvas);
    const img = new Image();
    img.onload = () => cut(img);
    img.onerror = () => res('');
    img.src = sheetUrl(s);
  });
}
