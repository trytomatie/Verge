// Display units (feet / metres) for this browser: shared/units.ts holds the rule, this the saved choice and
// the switch next to the language picker. Unset = by language (German: metres).
import { useSyncExternalStore } from 'react';
import { t } from '../../shared/i18n/index.ts';
import { getUnits, isUnits, keepUnits, onUnits, setUnits, unitsChosen, type Units } from '../../shared/units.ts';
import { Segmented } from './toggle.tsx';

const KEY = 'verge.units';

/** The saved choice (?units= wins), applied before the first render. */
export function initUnits() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {}
  const q = new URLSearchParams(location.search).get('units');
  const u = [q, saved].find(isUnits);
  if (u) setUnits(u);
}

/** The language picker calls this before switching: the units on screen stay (saved as this browser's choice). */
export function keepUnitsOnLangSwitch() {
  if (unitsChosen()) return;
  const u = keepUnits();
  try {
    localStorage.setItem(KEY, u);
  } catch {}
}

/** Re-renders on a units change (App uses it near the top, like useLang). */
export const useUnits = () => useSyncExternalStore(onUnits, getUnits);

export function UnitsPicker() {
  const units = useUnits();
  const pick = (u: Units) => {
    setUnits(u);
    try {
      localStorage.setItem(KEY, u);
    } catch {}
  };
  return (
    <label className="row units-pick">
      {t('units.label')}
      <Segmented value={units} label={t('units.label')} onChange={pick} options={[{ v: 'ft', label: t('units.ft') }, { v: 'm', label: t('units.m') }]} />
    </label>
  );
}
