// A DM notes box (campaign notes, a scene's notes): a label above, a placeholder saying what goes in, saved when it
// loses focus, then a short "Saved" under it so the DM knows it went through.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import './setup.css';

export function NotesBox({ label, ph, value, rows, onSave }: { label: string; ph: string; value: string; rows: number; onSave: (text: string) => Promise<{ ok: boolean }> }) {
  const [v, setV] = useState(value);
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = async () => {
    if (v === value) return;
    const r = await onSave(v);
    if (!r.ok) return;
    setSaved(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 2500);
  };
  return (
    <label className="col notes-box">
      <span className="notes-label">{label}</span>
      <textarea className="field" rows={rows} value={v} placeholder={ph} onChange={e => (setV(e.target.value), setSaved(false))} onBlur={() => void save()} aria-label={label} />
      <span className="notes-saved" role="status">{saved ? t('setup.notes.saved') : ''}</span>
    </label>
  );
}
