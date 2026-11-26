// The DM's table controls in the top bar and Settings: "Invite players" (a popup with the Players join card),
// the "Saved" indicator (server/app.ts sends each write of the save to the DM), and, in the Windows app
// (desktop/preload.ts exposes window.vergeDesk on the DM window), "Open to players" while preparing and
// "Stop table". In a plain browser the app's controls don't show.
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { useGame } from '../net.ts';
import { TableInvite } from './TableInvite.tsx';
import './flow.css';

type Desk = { openToPlayers(): Promise<boolean>; stopTable(): Promise<boolean> };
/** The Windows app's DM-screen bridge, or undefined in a browser. */
export const desk = (): Desk | undefined => (window as unknown as { vergeDesk?: Desk }).vergeDesk;

type Session = { localOnly?: boolean };
let sessionAsk: Promise<Session> | null = null;
/** The DM's /api/session (asked once per page: preparing doesn't change without a new DM window). */
export function useDmSession(): Session {
  const [s, setS] = useState<Session>({});
  useEffect(() => {
    sessionAsk ??= fetch('/api/session').then(r => (r.ok ? r.json() : {}), () => ({}));
    void sessionAsk.then(setS);
  }, []);
  return s;
}

/** Preparing in the Windows app: players can't join yet; the button reopens the table for everyone. */
export function PrepControls() {
  const [busy, setBusy] = useState(false);
  const d = desk();
  return (
    <span className="row prep-controls" style={{ gap: 6 }} role="status">
      <span className="prep-note">{t('flow.prepNote')}</span>
      {d && (
        <button className="chip on" disabled={busy} onClick={() => (setBusy(true), void d.openToPlayers().finally(() => setBusy(false)))} title={t('flow.openPlayersTip')}>
          {busy ? t('flow.opening') : t('desk.openPlayers')}
        </button>
      )}
    </span>
  );
}

/** "Invite players" and its popup: the links, the password behind Show, Copy invite (dm/TableInvite.tsx). */
export function InviteButton({ label }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={label ? 'linkish dim' : 'chip'} onClick={() => setOpen(true)} aria-haspopup="dialog">{label || t('flow.invite')}</button>
      {open && <InvitePopup onClose={() => setOpen(false)} />}
    </>
  );
}

/** The Invite players popup itself (also opened from the Getting started card); Esc or a click outside closes it. */
export function InvitePopup({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="invite-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col invite-pop" role="dialog" aria-label={t('flow.invite')}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="ttl">{t('flow.invite')}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <TableInvite bare />
        <span className="dim">{t('flow.inviteSettings')}</span>
      </div>
    </div>
  );
}

/** "Saved" after each write of the save (bright for a moment), "Not saved" while a write fails and is retried. */
export function SavedBadge() {
  const { saved } = useGame();
  if (!saved) return null;
  const time = new Date(saved.at).toLocaleTimeString();
  // keyed by the write: each save restarts the CSS flash (flow.css saved-flash)
  return saved.ok ? (
    <span key={saved.at} className="saved-badge" role="status" title={t('flow.savedAt', { time })}>{t('flow.saved')}</span>
  ) : (
    <span className="saved-badge bad" role="alert" title={t('flow.saveFailedTip')}>{t('flow.saveFailed')}</span>
  );
}

/** Settings, in the Windows app: Stop table (two clicks) saves, stops the server and shows the launcher again. */
export function StopTable() {
  const d = desk();
  const [armed, setArmed] = useState(false);
  if (!d) return null;
  return (
    <div className="col stop-table">
      <span className="ttl">{t('flow.tableTitle')}</span>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className={`chip ${armed ? 'on' : ''}`} onClick={() => (armed ? void d.stopTable() : setArmed(true))}>{armed ? t('flow.stopSure') : t('desk.stop')}</button>
        {armed && <button className="chip" onClick={() => setArmed(false)}>{t('flow.stopCancel')}</button>}
      </div>
      <span className="dim">{t('flow.stopHint')}</span>
    </div>
  );
}
