// The DM screen's "Getting started" card (top-right of the map, in the join stack): the first steps of a new table,
// each a button to the place where it is done: New campaign (Campaigns tab), Add a map (scene editor), Add monsters
// and NPCs (NPC tab), Invite players (the invite popup). Done steps get a tick (shared/setup.ts setupSteps). It shows
// until the DM hides it (settings.setupHidden, saved with the campaign, so every browser and the next session agree;
// Settings brings it back) or every step is done.
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { setupSteps, showSetup } from '../../../shared/setup.ts';
import type { GameState } from '../../../shared/types.ts';
import { send } from '../ui.tsx';
import { Toggle } from '../toggle.tsx';
import { openSceneEditor } from './SceneEditor.tsx';
import { InvitePopup } from './TableControls.tsx';
import './setup.css';

/** Window event asking the side panel to show a tab (detail: the tab key); DmView's Browse listens. */
export const DM_TAB = 'verge:dm-tab';
export const showDmTab = (tab: string) => window.dispatchEvent(new CustomEvent(DM_TAB, { detail: tab }));

export function GettingStarted({ state, onPanel }: { state: GameState; onPanel: () => void }) {
  const [invite, setInvite] = useState(false);
  if (!showSetup(state)) return invite ? <InvitePopup onClose={() => setInvite(false)} /> : null;
  const done = setupSteps(state);
  const tab = (k: string) => (showDmTab(k), onPanel());
  const step = (key: string, label: string, run: () => void, ok?: boolean) => (
    <li className={`setup-step ${ok ? 'done' : ''}`} data-step={key}>
      {ok ? <span className="setup-tick" role="img" aria-label={t('setup.start.done')}>✓</span> : <span className="setup-tick" aria-hidden />}
      <button className={`chip ${ok ? '' : 'on'}`} onClick={run}>{label}</button>
    </li>
  );
  return (
    <section className="win col setup-card" aria-label={t('setup.start.title')}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{t('setup.start.title')}</span>
        <button className="icon-btn" onClick={() => send({ type: 'settings', patch: { setupHidden: true } })} title={t('setup.start.hideTip')} aria-label={t('setup.start.hide')}>✕</button>
      </div>
      <span className="dim setup-lead">{t('setup.start.lead')}</span>
      <ol className="col setup-steps">
        {step('campaign', t('setup.start.campaign'), () => tab('campaigns'))}
        {step('map', t('setup.start.map'), () => openSceneEditor('new'), done.map)}
        {step('creatures', t('setup.start.creatures'), () => tab('npcs'), done.creatures)}
        {step('players', t('setup.start.players'), () => setInvite(true), done.players)}
      </ol>
      <span className="dim setup-foot">{t('setup.start.foot')}</span>
      {invite && <InvitePopup onClose={() => setInvite(false)} />}
    </section>
  );
}

/** Settings: bring the card back (or put it away). */
export function GettingStartedToggle({ state }: { state: GameState }) {
  return <Toggle on={!state.settings.setupHidden} onChange={on => send({ type: 'settings', patch: { setupHidden: !on } })} label={t('setup.start.show')} title={t('setup.start.showTip')} />;
}
