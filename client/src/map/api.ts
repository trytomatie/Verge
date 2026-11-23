// The contract between the app shell (layouts, action bar) and the map renderer (MapView).
import type { Action } from '../../../shared/protocol.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import type { Me } from '../net.ts';

/** Targeting mode, set by the action bar while the player picks targets for an action. */
export type Aim =
  | { kind: 'token'; from: Id; count: number; rangeFt?: number; label: string } // pick `count` tokens (click; Enter/right-click finishes early)
  | { kind: 'area'; from: Id; shape: 'circle' | 'cone' | 'line' | 'cube'; sizeFt: number; rangeFt: number; label: string }; // place a template

export type AimResult = { targets?: Id[]; at?: [number, number]; dir?: [number, number] } | null; // null = cancelled

export interface MapViewProps {
  state: GameState;
  me: Me;
  /** The player's own token (for WASD and the movement range); undefined for the DM. */
  myToken?: Id;
  send: (a: Action) => Promise<{ ok: boolean; error?: string; errorKey?: string; errorParams?: Record<string, string | number> }>;
  selected?: Id | null;
  onSelect?: (tokenId: Id | null) => void; // click on a token / empty ground
  aim?: Aim | null;
  onAim?: (r: AimResult) => void;
  /** Right-click on a token (not while aiming; right-click then finishes/cancels the aim). Viewport (client) px. */
  onTokenMenu?: (tokenId: Id, screenX: number, screenY: number) => void;
  /** Hit chance etc. shown next to a hovered token while aiming (the shell computes it). */
  hint?: (tokenId: Id) => string | undefined;
  /** The DM's brush (fog / walls): left-drag paints squares ("x,y"), handed over on release. */
  brush?: Brush | null;
  onBrush?: (squares: string[]) => void;
  /** An NPC dragged from the DM's library (data type NPC_DRAG) and dropped on a square; Alt/Shift = hidden. */
  onDropNpc?: (libraryId: Id, x: number, y: number, hidden: boolean) => void;
}

export type Brush = { mode: 'reveal' | 'hide' | 'wall' | 'erase'; size: number };
export const NPC_DRAG = 'application/x-verge-npc';
