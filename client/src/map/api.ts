// The contract between the app shell (layouts, action bar) and the map renderer (MapView).
import type { ClientAction as Action } from '../../../shared/actions/index.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import type { Me } from '../net.ts';
import type { SurfaceKind } from '../../../shared/surfaces.ts';

/** Targeting mode, set by the action bar while the player picks targets for an action. */
export type Aim =
  | { kind: 'token'; from: Id; count: number; rangeFt?: number; label: string } // pick `count` tokens (click; Enter/right-click finishes early)
  | { kind: 'area'; from: Id; shape: 'circle' | 'cone' | 'line' | 'cube' | 'wall'; sizeFt: number; widthFt?: number; rangeFt: number; label: string }; // place a template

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
  /** Right-click on empty ground (no token there, not aiming): the shell deselects / drops its tool. */
  onGroundMenu?: () => void;
  /** Right-click on a door (no token there, not aiming). A left click on a door opens / closes it (stage.ts). */
  onDoorMenu?: (doorId: Id, screenX: number, screenY: number) => void;
  /** Hit chance etc. shown next to a hovered token while aiming (the shell computes it). */
  hint?: (tokenId: Id) => string | undefined;
  /** The DM's brush (fog / walls): left-drag paints squares ("x,y"), handed over on release. */
  brush?: Brush | null;
  onBrush?: (squares: string[]) => void;
  /** An NPC dragged from the DM's library (data type NPC_DRAG) and dropped on a square; Alt/Shift = hidden. */
  onDropNpc?: (libraryId: Id, x: number, y: number, hidden: boolean) => void;
  /** The drawing tool (pen, shapes, text, template, measure, eraser): left-drag draws (map/drawings.ts). */
  draw?: DrawTool | null;
  /** The stream page (client/src/stream/): no input and no narration banner (the page shows subtitles); the
   *  camera keeps the `follow` tokens in the middle with smooth pans, at `scale` device px per sprite px (a whole
   *  number, so the pixel art stays crisp). `top` / `bottom`: screen px the page's own panels cover there; the
   *  camera centres between them and lets the map's edge scroll out from under them. Read when the map starts;
   *  the fields are read every frame. */
  watch?: { follow: Id[]; scale: number; top?: number; bottom?: number } | null;
}

/** surface: puts `surface` on the ground, or clears it (optional rule Settings.surfaces);
 *  spawn: a one-square brush that places library NPC `npc` where it's clicked; low: low furniture walls; rough: difficult terrain;
 *  door: door cells (touching cells make one door, shared/doors.ts). `shape` (wall / low / erase only): the
 *  wall line or box tool instead of free painting (map/wallshape.ts); its cells go to onBrush in one call. */
export type Brush = { mode: 'reveal' | 'hide' | 'wall' | 'low' | 'rough' | 'erase' | 'spawn' | 'light' | 'door' | 'surface' | 'area' | 'kit'; size: number; npc?: Id; shape?: 'line' | 'rect'; surface?: SurfaceKind | 'clear'; area?: string };
export const NPC_DRAG = 'application/x-verge-npc';

/** A drawing tool and its options (client/src/draw). sizeFt 0 = a template sized by the drag. */
export type DrawTool = {
  tool: 'pen' | 'line' | 'rect' | 'circle' | 'text' | 'template' | 'measure' | 'erase';
  color: string;
  width: number;
  layer: 'players' | 'dm';
  text?: string;
  shape?: 'sphere' | 'cube' | 'cone' | 'line';
  sizeFt?: number;
};
