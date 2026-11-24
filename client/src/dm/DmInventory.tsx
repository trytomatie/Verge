// The DM's "Inventory..." window (token menu and character card): the same bag and paper doll the player sees
// (Inventory with doll), with full control: equip, unequip, attune, drink, drop and give for that character.
// The server already lets the DM act for any character (controls() in server/table.ts).
// Opened through openInventory(charId); DmInventoryHost is mounted once on the DM screen. Esc closes it.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { Inventory } from '../ui.tsx';
import { openGiveItem } from './GiveItem.tsx';

let opener: ((id: Id | null) => void) | null = null;
export const openInventory = (id: Id) => opener?.(id);

export function DmInventoryHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<Id | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(null));
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [open]);
  const c = open ? state.characters[open] : undefined;
  if (!c) return null;
  const title = t('dmInv.title', { name: c.sheet.name });
  return createPortal(
    <div className="win col scroll" role="dialog" aria-label={title}
      style={{ position: 'fixed', left: 8, top: 8, maxHeight: 'calc(100vh - 160px)', width: 'min(580px, calc(100vw - 16px))', zIndex: 30 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{title}</span>
        <span className="row" style={{ gap: 4 }}>
          <button className="chip" onClick={() => openGiveItem(c.id)}>{t('tm.giveItem')}</button>
          <button className="icon-btn" onClick={() => setOpen(null)} aria-label={t('ui.close')}>✕</button>
        </span>
      </div>
      <Inventory key={c.id} state={state} c={c} doll />
    </div>,
    document.body,
  );
}
