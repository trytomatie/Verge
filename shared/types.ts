// The game state. The server owns it; clients get a filtered copy (see server/view.ts).
// Positions are in grid squares (integers); the map image lines up through Scene.grid.

export type Id = string;
export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export type Side = 'party' | 'enemy' | 'neutral';

export interface Attack {
  name: string;
  bonus: number; // to hit
  damage: string; // "1d6+3 piercing"
  range?: string; // "80/320 ft" or "reach 10 ft"; empty = melee 5 ft
}

/** Our own minimal 5e sheet, used for PCs and NPCs alike (NPCs simply leave most of it empty). */
export interface Sheet {
  name: string;
  race?: string;
  cls?: string; // "Rogue 1" or "Cleric 1 (Life)"
  level: number;
  background?: string;
  role?: string; // one line: "the city's worst pickpocket"
  portrait?: string; // asset url
  sprite?: string; // sprite id (assets/sprites/index.json)
  abilities: Record<Ability, number>;
  ac: number;
  speed: number;
  initBonus: number;
  hp: { cur: number; max: number; temp: number };
  saves: Partial<Record<Ability, number>>; // total bonus, only where it differs from the ability mod
  saveProf: Ability[];
  skills: Record<string, number>; // total bonus by skill key ("sleight_of_hand": 7)
  attacks: Attack[];
  spells: string[]; // spell names; rules look them up
  slots?: number[]; // max spell slots per level, index 0 = level 1
  features: string[];
  inventory: string[];
  gold: number;
  notes?: string; // free text (description, traits)
}

/** A creature in the campaign: a PC or one placed copy of an NPC (each copy has its own HP). */
export interface Character {
  id: Id;
  kind: 'pc' | 'npc';
  side: Side;
  sheet: Sheet;
  libraryId?: Id; // NPC copies remember their template
  player?: Id; // the player who controls this PC
  ai?: boolean; // played by the AI when no player controls it
  conditions: string[]; // "prone", "hidden", "concentrating:Hex"
  deathSaves?: { ok: number; fail: number };
  resources?: Record<string, number>; // used slots / feature uses: "slot1": 1, "rage": 1
}

/** NPC library entry (the template). Secrets and notes are DM-only. */
export interface NpcTemplate {
  id: Id;
  sheet: Sheet;
  side: Side;
  description?: string;
  secrets?: string;
  voice?: string; // how they talk, for the AI
  barks?: Record<string, string[]>; // "taunt", "death", "hurt" -> lines
}

export interface Token {
  id: Id;
  charId?: Id; // undefined = a plain marker
  name?: string; // shown when there is no character
  x: number;
  y: number;
  size: number; // squares (1 = medium)
  hidden?: boolean; // DM-only
  facing?: 'down' | 'up' | 'left' | 'right';
}

export interface Scene {
  id: Id;
  name: string;
  map?: { url: string; w: number; h: number }; // image size in px
  grid: { size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number };
  tokens: Record<Id, Token>;
  fog?: { revealed: string[] }; // revealed squares "x,y"; undefined = no fog
  // Blocked squares "x,y" (walls, pillars, deep water): tokens can't stand on or walk through them; every
  // other square is walkable. Part of the map, so players see them too. Rules: shared/collision.ts.
  walls?: string[];
  notes?: string; // DM-only
}

export interface Combatant {
  tokenId: Id;
  init: number;
}

export interface Economy {
  action: boolean; // true = still available
  bonus: boolean;
  reaction: boolean;
  moved: number; // feet moved this turn
  creative: number; // creative action charges left this fight
}

export interface Combat {
  round: number;
  turn: number; // index into order
  order: Combatant[];
  economy: Record<Id, Economy>; // by character id
  tactics?: string; // AI-set monster tactics for this fight
}

export interface LogEntry {
  n: number;
  t: number; // ms epoch
  kind: 'say' | 'narr' | 'roll' | 'act' | 'sys';
  text: string; // English (the AI reads this; clients fall back to it)
  key?: string; // translation key (shared/i18n): clients render t(key, params) in their own language
  params?: Record<string, string | number>;
  who?: string; // speaker / actor name
  secret?: boolean; // DM-only
  ai?: boolean; // made by the AI (labelled)
}

export interface QueueItem {
  id: Id;
  kind: 'creative' | 'ruling' | 'join' | 'ai';
  text: string;
  from?: string;
  data?: unknown;
}

export interface Player {
  id: Id;
  name: string;
  charId?: Id;
  online?: boolean;
}

export interface Settings {
  creativeCharges: number; // per fight, default 2
  aiRole: 'off' | 'full' | 'codm' | 'npcs';
  dmCalcs: boolean; // true = the DM rules on verdicts instead of the engine
  animMs: number; // walk animation per square, 0 = off
  prep?: boolean; // "preparing the scene": players see a curtain, no map, tokens or map events
}

export interface Talk {
  id: Id;
  npc: string;
  tokenId?: Id;
  line: string;
  to?: Id; // character id the options are for
  options: { text: string; skill?: string; dc?: number }[];
}

export interface GameState {
  v: 1;
  campaign: { id: Id; name: string };
  settings: Settings;
  activeScene: Id;
  scenes: Record<Id, Scene>;
  characters: Record<Id, Character>;
  library: Record<Id, NpcTemplate>;
  players: Record<Id, Player>;
  combat: Combat | null;
  log: LogEntry[];
  queue: QueueItem[];
  narration?: { text: string; n: number };
  talk?: Talk | null;
  notes?: string; // campaign notes, DM-only
  logN: number;
}

/** Who is acting: the DM, the AI (as DM-side), or a player. */
export type Actor = { role: 'dm' } | { role: 'ai' } | { role: 'player'; id: Id };
