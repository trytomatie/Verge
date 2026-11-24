// "Change look…" on a token (token menu): the map sprite (ready-made or built from parts) and the portrait of a
// character, with the creature editor's picker. The DM can change anyone; a player their own PC (the engine's
// setSheet allows a player sprite and portrait on their own sheet). Opened through openLook(charId); LookHost is
// mounted once on the DM screen and once on the player screen.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../shared/i18n/index.ts';
import type { GameState, Id } from '../../shared/types.ts';
import { LookPicker } from './dm/CreatureEditor.tsx';
import { send } from './ui.tsx';

let opener: ((id: Id | null) => void) | null = null;
/** Opens the look dialog for a character. */
export const openLook = (id: Id) => opener?.(id);

export function LookHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<Id | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  const c = open ? state.characters[open] : undefined;
  if (!c) return null;
  return <LookDialog key={c.id} state={state} char={c.id} onClose={() => setOpen(null)} />;
}

function LookDialog({ state, char, onClose }: { state: GameState; char: Id; onClose: () => void }) {
  const c = state.characters[char];
  const [sprite, setSprite] = useState(c.sheet.sprite || '');
  const [portrait, setPortrait] = useState(c.sheet.portrait || '');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);
  const save = async () => {
    const r = await send({ type: 'setSheet', char, patch: { sprite: sprite || null, portrait: portrait || null } });
    if (r.ok) onClose(); // a refusal shows as a toast
  };
  const heading = t('look.dlgTitle', { name: c.sheet.name });
  return createPortal(
    <div className="ce-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col look-dlg" role="dialog" aria-label={heading}>
        <div className="row">
          <span className="ttl grow">{heading}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="scroll look-dlg-body">
          <LookPicker state={state} sprite={sprite} portrait={portrait} onSprite={setSprite} onPortrait={setPortrait} />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
          <button className="btn" onClick={onClose}>{t('ce.cancel')}</button>
          <button className="btn" onClick={() => void save()}>{t('ce.save')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
