// Switches that don't look like buttons (Toggle, Segmented), and the dice buttons with their pixel icons.
// Standalone (no ui.tsx import), so settings in audio/ and sfx.tsx can use them without an import cycle.
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { t } from '../../shared/i18n/index.ts';
import uiElements from '../../assets/ui/elements.json';

const HAVE = new Set(Object.keys((uiElements as { elements: Record<string, unknown> }).elements));

/** A UI kit icon (assets/ui/1x/<id>.png) when it's drawn, else nothing (callers keep their text). */
export const UiIcon = ({ id, className }: { id: string; className?: string }) =>
  HAVE.has(id) ? <img className={`uiico ${className || ''}`} src={`/assets/ui/1x/${id}.png`} alt="" draggable={false} /> : null;

/** An on/off switch, drawn unlike a button: a recessed track with a sliding knob (gold when on) next to flat
 *  label text. A native button with role="switch", so Space/Enter toggle it. */
export function Toggle({ on, onChange, label, icon, title, className, ariaLabel }: { on: boolean; onChange: (on: boolean) => void; label: ReactNode; icon?: string; title?: string; className?: string; ariaLabel?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={ariaLabel} className={`tog ${on ? 'on' : ''} ${className || ''}`} title={title} onClick={() => onChange(!on)}>
      <i className="tog-track" aria-hidden><i className="tog-knob" /></i>
      {icon && <UiIcon id={icon} />}
      {label !== '' && <span className="tog-lbl">{label}</span>}
    </button>
  );
}

/** A segmented switch for mutually exclusive states (Dis | Normal | Adv): one recessed track, the chosen
 *  segment lit. A radiogroup; arrow keys move the choice. */
export function Segmented<V extends string | number>({ value, options, onChange, label, className, title }: {
  value: V; options: { v: V; label: ReactNode; icon?: string }[]; onChange: (v: V) => void; label: string; className?: string; title?: string;
}) {
  const at = options.findIndex(o => o.v === value);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (at + d + options.length) % options.length;
    onChange(options[i].v);
    e.currentTarget.querySelectorAll('button')[i]?.focus();
  };
  return (
    <div className={`seg ${className || ''}`} role="radiogroup" aria-label={label} title={title} onKeyDown={key}>
      {options.map(o => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={o.v === value} tabIndex={o.v === value || (at < 0 && o === options[0]) ? 0 : -1}
          className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.icon && <UiIcon id={o.icon} />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Dis | Normal | Adv for a d20 roll: -1, 0, 1. */
export const AdvSwitch = ({ adv, setAdv }: { adv: number; setAdv: (n: number) => void }) => (
  <Segmented label={t('dice.mode')} value={adv} onChange={setAdv} className="advsw"
    options={[{ v: -1, label: t('dice.dis'), icon: 'icon_dice_dis' }, { v: 0, label: t('dice.normal') }, { v: 1, label: t('dice.adv'), icon: 'icon_dice_adv' }]} />
);

/** A square die button: the die's pixel icon over a small "d20" label (text only until the icon is drawn). */
export function DieButton({ d, count, onClick, onContextMenu, title }: { d: number; count?: number; onClick: () => void; onContextMenu?: (e: MouseEvent) => void; title?: string }) {
  const id = `icon_dice_d${d}`;
  return (
    <button type="button" className={`chip diebtn ${count ? 'on' : ''} ${HAVE.has(id) ? 'drawn' : ''}`} data-die={d} onClick={onClick} onContextMenu={onContextMenu} title={title} aria-label={count ? `${count}×d${d}` : `d${d}`}>
      <UiIcon id={id} />
      <span className="dl">d{d}</span>
      {!!count && <span className="dn">{count}</span>}
    </button>
  );
}
