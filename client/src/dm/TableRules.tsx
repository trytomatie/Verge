// DM settings, "Table rules" (like Mithos's Table Options): each rule is a GameState.settings field whose
// unset value is the default behaviour (shared/types.ts Settings). The engine/view read them.
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, Settings } from '../../../shared/types.ts';
import { send } from '../ui.tsx';
import { DIFFICULTY_SETTINGS, difficultyOf } from '../../../shared/difficulty.ts';

type Bool = { [K in keyof Settings]-?: Settings[K] extends boolean | undefined ? K : never }[keyof Settings];
/** Toggles: the setting, its default (when unset), and whether "on" means the setting is false (inverted). */
const TOGGLES: [Bool, boolean, boolean?][] = [
  ['showDamage', true],
  ['playerEndTurn', true],
  ['hitChance', true],
  ['deathSavesPublic', true],
  ['flanking', false],
  ['playersRollInit', false],
  ['feats', true],
  ['prepRest', false],
  ['surfaces', false],
  ['autoLoot', true],
  ['lootCoins', true],
  ['dmCalcs', false],
];

export function TableRules({ state }: { state: GameState }) {
  const st = state.settings;
  const set = (patch: Partial<Settings>) => send({ type: 'settings', patch });
  return (
    <div className="col rules">
      <span className="ttl">{t('rules.title')}</span>
      <label className="row" title={t('diff.settingTip')}>
        {t('diff.setting')}
        <select className="field" aria-label={t('diff.setting')} value={difficultyOf(state)} onChange={e => set({ difficulty: e.target.value as Settings['difficulty'] })}>
          {DIFFICULTY_SETTINGS.map(d => <option key={d} value={d}>{t(`diff.opt.${d}`)}</option>)}
        </select>
      </label>
      {TOGGLES.map(([k, def, inv]) => {
        const v = (st[k] ?? def) as boolean;
        return (
          <label key={k} className="row" title={t(`rules.${k}.tip`)}>
            <input type="checkbox" checked={inv ? !v : v} onChange={e => set({ [k]: inv ? !e.target.checked : e.target.checked })} /> {t(`rules.${k}`)}
          </label>
        );
      })}
      <label className="row" title={t('rules.enemyHp.tip')}>
        {t('rules.enemyHp')}
        <select className="field" value={st.enemyHp || 'pct'} onChange={e => set({ enemyHp: e.target.value as Settings['enemyHp'] })}>
          <option value="pct">{t('rules.enemyHp.pct')}</option>
          <option value="bar">{t('rules.enemyHp.bar')}</option>
          <option value="hidden">{t('rules.enemyHp.hidden')}</option>
          <option value="full">{t('rules.enemyHp.full')}</option>
        </select>
      </label>
      <label className="row" title={t('rules.critRule.tip')}>
        {t('rules.critRule')}
        <select className="field" value={st.critRule || 'double'} onChange={e => set({ critRule: e.target.value as Settings['critRule'] })}>
          <option value="double">{t('rules.critRule.double')}</option>
          <option value="max">{t('rules.critRule.max')}</option>
        </select>
      </label>
      <label className="row">{t('set.gambits')} <input className="field" type="number" min={0} max={9} style={{ width: 56 }} value={st.creativeCharges} onChange={e => set({ creativeCharges: Number(e.target.value) })} /></label>
    </div>
  );
}
