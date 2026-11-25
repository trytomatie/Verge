// The time of day (state.time, shared/time.ts) for everyone: a small plaque at the top centre and, when the DM
// changes it, the new time big in the middle for ~2.5 s (once per change: `n`, never on load).
import { useEffect, useRef, useState } from 'react';
import { t } from '../../shared/i18n/index.ts';
import { hasTime, timeIcon, timeMsg, type TimeOfDay } from '../../shared/time.ts';
import { UiIcon } from './toggle.tsx';

export const ANNOUNCE_MS = 2600;

export const timeText = (tm: TimeOfDay) => {
  const m = timeMsg(tm);
  return t(m.key, m.params);
};

/** The plaque: "Day 3 · Evening" with a sun or moon; nothing while no time is set. */
export function TimePlaque({ time, className }: { time?: TimeOfDay; className?: string }) {
  if (!hasTime(time)) return null;
  const icon = timeIcon(time);
  return (
    <div className={`win row timeplaque ${className || ''}`} role="status" aria-label={t('time.label')} title={t('time.label')}>
      {icon && <UiIcon id={icon} />}
      <span className="ttl">{timeText(time)}</span>
    </div>
  );
}

/** The announcement of a new time, once per change seen while the page is open. */
export function TimeAnnounce({ time }: { time?: TimeOfDay }) {
  const seen = useRef(time?.n || 0);
  const [shown, setShown] = useState<{ n: number; tm: TimeOfDay } | null>(null);
  useEffect(() => {
    const n = time?.n || 0;
    if (n === seen.current) return;
    seen.current = n;
    if (!hasTime(time)) return setShown(null);
    setShown({ n, tm: time });
    const id = setTimeout(() => setShown(s => (s?.n === n ? null : s)), ANNOUNCE_MS);
    return () => clearTimeout(id);
  }, [time?.n]);
  if (!shown) return null;
  const icon = timeIcon(shown.tm);
  return (
    <div key={shown.n} className="win row timeannounce" role="status" aria-live="polite">
      {icon && <UiIcon id={icon} />}
      <span className="ttl">{timeText(shown.tm)}</span>
    </div>
  );
}
