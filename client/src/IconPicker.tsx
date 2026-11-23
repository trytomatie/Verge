// A searchable grid of every pixel icon we have (assets/ui/elements.json icon_*), for custom content: the DM picks
// an icon for a creature's attack (Creature Creator). The button shows the chosen icon (or an empty slot).
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import ui from '../../assets/ui/elements.json' with { type: 'json' };
import { t } from '../../shared/i18n/index.ts';

const ALL = Object.keys((ui as { elements: Record<string, unknown> }).elements).filter(k => k.startsWith('icon_') && !k.startsWith('icon_stat_')).sort();
/** Words to search an icon by: "icon_lib_food_meat_leg" -> "lib food meat leg". */
const words = (id: string) => id.slice(5).replace(/_/g, ' ');
export const HAVE_ICON = new Set(ALL);

/** A slot button with the chosen icon; click opens the picker. value = an icon id ('' = none, the default icon). */
export function IconPickButton({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="islot iconpick-btn" title={value ? words(value) : t('icp.choose')} aria-label={t('icp.choose')} onClick={() => setOpen(true)}>
        {value && HAVE_ICON.has(value) && <img src={`/assets/ui/1x/${value}.png`} alt="" />}
      </button>
      {open && <IconPicker value={value} onPick={id => { onChange(id); setOpen(false); }} onClose={() => setOpen(false)} />}
    </>
  );
}

export function IconPicker({ value, onPick, onClose }: { value?: string; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return ALL.filter(id => terms.every(w => words(id).includes(w)));
  }, [q]);
  return createPortal(
    <div className="ce-back iconpick-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col iconpick" role="dialog" aria-label={t('icp.title')}>
        <div className="row">
          <span className="ttl grow">{t('icp.title')}</span>
          <span className="dim">{list.length}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="row">
          <input className="field grow" autoFocus placeholder={t('icp.search')} value={q} onChange={e => setQ(e.target.value)} />
          <button className="chip" onClick={() => onPick('')}>{t('icp.none')}</button>
        </div>
        <div className="iconpick-grid scroll">
          {list.map(id => (
            <button key={id} className={`islot ${id === value ? 'on' : ''}`} title={words(id)} onClick={() => onPick(id)}>
              <img src={`/assets/ui/1x/${id}.png`} alt={words(id)} loading="lazy" />
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
