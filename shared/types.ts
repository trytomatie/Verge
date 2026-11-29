// The game state. The server owns it; clients get a filtered copy (see server/view.ts).
// Positions are in grid cells (integers); the map image lines up through Scene.grid. A cell is grid.feet feet:
// 5 ft squares, or 1 ft cells on fine scenes (shared/grid.ts).
import type { ClassId } from './classes/types.ts';
import type { Slot } from './items.ts';
import type { AudioState, Voice } from './audio.ts';
import type { SheetFeat } from './feats.ts';
import type { Applied } from './magic.ts';
import type { SurfaceMap } from './surfaces.ts';
import type { StreamView } from './stream.ts';
import type { ClockSpot, TimeOfDay } from './time.ts';
import type { NpcTraits, Stage } from './romance.ts';

export type Id = string;
export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export type Side = 'party' | 'enemy' | 'neutral';

export interface Attack {
  name: string;
  bonus: number; // to hit
  damage: string; // "1d6+3 piercing"
  range?: string; // "80/320 ft" or "reach 10 ft"; empty = melee 5 ft
  hand?: 'off'; // the off-hand weapon (two-weapon fighting): a bonus action, no ability bonus to damage
  icon?: string; // a pixel icon id the DM chose (icon_lib_weapon_katana); none = picked by the name
  oneHand?: string; // never stored: weaponsOf's versatile weapon in both hands keeps its one-handed damage here (a throw uses it)
}

/** Our own minimal 5e sheet, used for PCs and NPCs alike (NPCs simply leave most of it empty). */
export interface Sheet {
  name: string;
  race?: string;
  raceId?: string; // shared/races.ts id (sheets made by character creation); subrace id below
  subrace?: string;
  cls?: string; // shown text: "Rogue 1" or "Cleric 1 (Life)"
  level: number;
  // class data (shared/classes); PCs have it, NPCs usually not (their rules come from the cls text and features)
  classId?: ClassId;
  subclass?: string; // subclass id ('life', 'champion')
  // multiclassing (shared/classes/common.ts classLevels): every class with its level and subclass, the first is
  // classId / subclass above and `level` is the total. Unset = a single class (classId at `level`).
  classes?: { id: ClassId; level: number; subclass?: string }[];
  choices?: Record<string, string | string[]>; // feature id -> pick(s): 'fighting-style': 'defense', 'expertise': ['stealth', ...]
  profs?: { skills: string[]; expertise?: string[]; armor: string[]; weapons: string[]; tools: string[] }; // proficiencies (skills/saves totals stay in skills/saves)
  xp?: number; // experience points from XP rewards (server/rewards.ts); a PHB threshold crossed grants the level
  hitDiceUsed?: number; // spent hit dice (there are `level` of them, size from the class)
  prepared?: string[]; // prepared spells of prepared casters; unset = every spell in `spells` counts as prepared
  background?: string;
  role?: string; // one line: "the city's worst pickpocket"
  portrait?: string; // asset url
  portraitDm?: boolean; // the DM set an outside portrait link on this PC: shown (shared/portrait.ts); players only use same-site pictures
  sprite?: string; // sprite id (assets/sprites/index.json)
  voice?: Voice; // speech blips (shared/audio.ts); unset = defaultVoice from name and size
  abilities: Record<Ability, number>;
  ac: number;
  speed: number;
  speeds?: { fly?: number; swim?: number; climb?: number; burrow?: number; hover?: boolean }; // other speeds in ft (stat blocks); flyers path over difficult terrain and low obstacles
  initBonus: number;
  hp: { cur: number; max: number; temp: number };
  saves: Partial<Record<Ability, number>>; // total bonus, only where it differs from the ability mod
  saveProf: Ability[];
  skills: Record<string, number>; // total bonus by skill key ("sleight_of_hand": 7)
  attacks: Attack[];
  spells: string[]; // spell names; rules look them up
  granted?: { key: string; per?: number }[]; // spells the DM granted (MCP grant_spell): per unset = cast with slots (also in `spells`, always prepared, kept on level-ups); per = innate, uses per long rest (0 = at will)
  slots?: number[]; // max spell slots per level, index 0 = level 1
  spellcasting?: CreatureCasting; // creatures (Creature Editor): DC, attack and innate spells; slot spells stay in spells/slots
  features: string[];
  inventory: string[];
  gold: number; // gp; decimals are silver and copper (shared/items.ts coins)
  equip?: Partial<Record<Slot, string>>; // worn/held item names (inventory lines stay in the bag); unset = guessed (shared/equip.ts)
  stash?: Record<string, Attack>; // attacks of unequipped weapons ("Name|main"), restored when equipped again
  notes?: string; // free text (description, traits)
  resist?: string[]; // damage types taken at half ("fire"); NPC stat blocks
  immune?: string[]; // damage types ignored
  vulnerable?: string[]; // damage types taken double
  feats?: SheetFeat[]; // feats taken instead of an Ability Score Improvement (shared/feats.ts)
  attuned?: string[]; // names of the magic items it is attuned to (at most 3; shared/magic.ts)
  itemFx?: Applied; // what magic items added to AC, speed, scores and max HP (shared/magic.ts syncItems)
  gearRules?: boolean; // under the equipment rules (shared/gear.ts: ammunition, loading, versatile, thrown, spell components); set by creation, once on load with starting ammunition (server/store.ts)
}

/** A creature's own spellcasting (NPC stat blocks; PCs get theirs from the class). Spells cast with slots are
 *  `Sheet.spells` + `Sheet.slots` like a PC's; innate spells need no slot (per day, 0 = at will; used up in
 *  `Character.resources["day:<key>"]`, back on a long rest). */
export interface CreatureCasting {
  ability: 'int' | 'wis' | 'cha';
  dc: number; // spell save DC: 8 + proficiency by CR + ability modifier unless `fixed` (shared/statblock.ts cleanTemplate)
  atk: number; // spell attack bonus, likewise
  fixed?: boolean; // dc/atk were set by hand (or an imported stat block differs)
  level?: number; // caster level: cantrip damage tiers (default: the sheet's level)
  innate?: { per: number; spells: string[] }[];
}

/** A creature in the campaign: a PC or one placed copy of an NPC (each copy has its own HP). */
export interface Character {
  id: Id;
  kind: 'pc' | 'npc';
  side: Side;
  sheet: Sheet;
  libraryId?: Id; // NPC copies remember their template
  player?: Id; // the player who controls this PC
  kept?: boolean; // the DM gave it to that player for good: nobody else can claim it, even while they are offline (table.ts assign)
  ai?: boolean; // played by the AI when no player controls it
  conditions: string[]; // "prone", "hidden", "concentrating:Hex"
  deathSaves?: { ok: number; fail: number };
  resources?: Record<string, number>; // used slots / feature uses: "slot1": 1, "rage": 1
  effects?: SpellEffect[]; // lasting spells this creature cast (server/rules/spells.ts)
  grappledBy?: Id; // the creature grappling this one (it has 'grappled', the grappler 'grappling'; server/rules/bactions.ts)
  ready?: ReadyAction; // a readied action waiting for its trigger (server/rules/bactions.ts)
  ask?: ReactionAsk; // a reaction the engine offers its player right now (Shield, Hellish Rebuke)
  form?: TempForm; // a temporary body (Wild Shape, Polymorph)
  timed?: TimedCond[]; // conditions that end at the start or end of someone's next turn (server/rules/spells.ts)
  levelUps?: number; // levels the DM granted that the player hasn't taken yet (server/rules/create.ts)
  team?: string; // a faction inside its side: two creatures that both have a team are hostile when the teams differ (core.ts hostile); unset = its side decides
  knockOut?: boolean; // an NPC that falls unconscious at 0 HP instead of dying (unset: its library entry's knockOut, else it dies)
  owner?: Id; // the creature that commands it (a summon, a dominated creature): its player or the AI plays it (shared/hotbar.ts holderOf)
}

/** A readied action (PHB Ready): a bar entry and the trigger it waits for, until the creature's next turn starts.
 *  reach: a hostile creature moves within its reach; range: within the entry's range; attacks: a hostile creature
 *  (or `who`) attacks; acts: the creature on token `who` acts; other: free text the DM resolves. */
export interface ReadyAction {
  action: string; // a HotbarEntry id
  trigger: 'reach' | 'range' | 'attacks' | 'acts' | 'other';
  who?: Id; // a token: the creature it waits for
  text?: string; // trigger 'other': what it waits for, in words
  item?: string; // the entry's pick (a spell option)
  slot?: number; // a readied spell: the slot spent when it was readied
  effect?: Id; // a readied spell: the concentration effect holding it
  fired?: Id; // the trigger happened (by this token): answered after the action (server/rules/bactions.ts)
}

/** A condition for a short while: it ends at the start or end of `of`'s next turn (`set`: the turn stamp it came on). */
export interface TimedCond {
  cond: string;
  end: 'start' | 'end';
  of: Id;
  set: number;
}

/** A temporary body: meanwhile the sheet holds the form's stats; `saved` = the sheet fields it replaced,
 *  put back when it ends (server/rules/classes/druid.ts). */
export interface TempForm {
  id: string; // e.g. a beast id
  name: string;
  saved: Partial<Sheet>;
  size?: number; // the token's own size, back when the form ends
  full?: boolean; // every ability score was replaced (Polymorph), not only STR/DEX/CON (Wild Shape)
}

/** A lasting spell, kept on its caster. Its conditions sit on the targets until it ends. */
export interface SpellEffect {
  id: Id;
  spell: string; // spell key (shared/spells)
  slot: number; // the level it was cast at (0 = cantrip)
  left: number; // rounds left; counts down at the start of the caster's turn
  targets: Id[]; // character ids holding its conditions
  conc?: boolean;
  conds?: string[]; // on each target, removed when it ends
  self?: string[]; // on the caster (marks: "mark:hex:<token>")
  save?: { ab: Ability; dc: number }; // the targets save again at the end of each of their turns
  hp?: number; // Aid: maximum HP added to each target
  dc?: number; // auras: the save DC
  on?: Id; // the token a repeatable spell first hit
  zone?: ZoneState; // an area that stays on the map (server/rules/zones.ts)
  pick?: string; // the option chosen when cast (Enlarge/Reduce, a damage type, a curse)
  until?: 'end'; // a 1-round spell: ends at the end of the caster's next turn (not at its start)
  set?: number; // the turn stamp it was cast on (shared/hotbar.ts turnInfo)
  tally?: Record<Id, [number, number]>; // repeat saves counted: successes, failures (Flesh to Stone, Contagion)
  // server/rules/control.ts
  later?: boolean; // only carries damage for the end of the target's next turn (Melf's Acid Arrow)
  picks?: Record<Id, string>; // the option picked for each target (Eyebite: asleep / panicked / sickened)
  kept?: number; // the turn stamp the caster last kept it going (Crown of Madness)
  sides?: Record<Id, Side>; // sides the targets had before it took them over (Dominate, Calm Emotions)
  away?: Record<Id, { scene: Id; token: Token }>; // tokens it took off the map, put back when it ends (Banishment)
  sizes?: Record<Id, number>; // token sizes before it changed them (Enlarge/Reduce)
  marker?: Id; // its token on the map (Spiritual Weapon, Grasping Vine)
  summoned?: Id[]; // characters it brought (removed when it ends unless the spell says they stay)
  full?: boolean; // it lasted its whole duration (Banishment: a native of another plane stays there)
  used?: number; // shots used of a spell with `shots` (Magic Stone's pebbles, Flame Arrows' ammunition)
  held?: boolean; // a readied spell, not let go yet: only holds the caster's concentration (server/rules/bactions.ts)
}

/** Where a lasting spell area is: the aimed square and the caster's square when it was cast (a wall stands
 *  across that line); `hits` = the turn stamp a creature was last hit on (once a turn); `dealt` = damage so far. */
export interface ZoneState {
  at: [number, number];
  from: { x: number; y: number; size: number };
  hits?: Record<Id, number>;
  dealt?: number;
  size?: number; // its radius / size in ft when a higher slot made it bigger (Fog Cloud)
}

/** A spell area on the map as everyone sees it (derived after every action by server/rules/zones.ts syncZones):
 *  the cells it covers, for drawing and for the rules that read the scene (difficult terrain, sight). */
export interface SceneZone {
  id: Id; // the effect's id
  spell: string;
  by: Id; // the caster
  cells: string[]; // "x,y"
}

/** "Use Shield?": a reaction offered to a player; a held hit waits for the answer. */
export interface ReactionAsk {
  id: Id;
  spell: string; // '' when it is a class feature
  feature?: string; // a class feature's id (server/rules/classes.ts offerReaction)
  by: Id; // the attacker's character id
  byName: string;
  total?: number; // the attack roll (Shield)
  ac?: number;
  hit?: { char: Id; damage: number; crit?: boolean; type?: string; cond?: string; by?: Id };
  oa?: OpportunityPause; // an opportunity attack: the mover's walk waits for the answer (server/rules/opportunity.ts)
  counter?: { key: string; targets: Id[]; slot: number; level: number; at?: [number, number]; dir?: string; pick?: string }; // Counterspell: the spell waits for the answer
  missile?: { key: string; targets: Id[]; slot: number }; // Shield against Magic Missile: the darts wait for the answer
  absorb?: { type: string; n: number }; // Absorb Elements: the damage just taken (a yes gives back what resistance would have saved)
  ready?: { target?: Id; oa?: OpportunityPause }; // a readied action's trigger came (target: the triggering token; oa: the walk waits)
}

/** A walk paused where it left a player's reach: the rest of it, or the action to run again after the answer. */
export interface OpportunityPause {
  id: Id; // shared by every prompt of one pause: the walk goes on once all are answered
  token: Id; // the mover
  path: [number, number][]; // the rest of the walk
  free?: boolean; // WASD (positions off the grid)
  then?: { type: string; args: Record<string, unknown>; actor: Actor }; // monsterTurn / use: run again after walking on
  done?: Id[]; // characters who already had their chance at this walk
}

/** A light on the map, placed by the DM (Scene.lights); radii in feet. */
export interface LightSource {
  id: Id;
  x: number;
  y: number;
  bright: number;
  dim: number;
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
  // stat block extras (Creature Creator, shared/statblock.ts); traits and multiattack are "Name. text" in sheet.features
  size?: 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan'; // sets the token size when placed
  type?: string; // "humanoid (goblinoid)"
  cr?: string; // "1/4", "3"
  hpDice?: string; // "2d6+2"
  senses?: string; // "darkvision 60 ft., passive Perception 9"
  languages?: string;
  condImmune?: string[];
  tactics?: string; // monsterTurn keywords for this creature, added to the fight's tactics (server/rules/monster.ts)
  knockOut?: boolean; // its copies fall unconscious at 0 HP instead of dying (named NPCs)
}

/** A request from the DM to the AI ("create a creature: ..."), answered by an MCP tool. DM-only. */
export interface AiRequest {
  id: Id;
  kind: string; // 'creature' | 'scene' | ...
  text: string;
  status: 'open' | 'done' | 'failed';
  result?: Id; // what was made (library id for a creature, scene id for a scene)
  reason?: string; // why it failed
  t: number;
  job?: Id; // the job it shows as in the DM queue (server/jobs.ts); finishing either finishes both
}

/** One AI session connected over MCP (server/heavy.ts): its role ('main' = the single AI of budget/light
 *  mode), name, whether it waits for news (listening), works (busy) or went quiet (gone), and what it does. */
export interface AiSession {
  key: string;
  role: 'main' | 'dispatch' | 'live' | 'worker';
  name: string;
  status: 'listening' | 'busy' | 'gone';
  doing?: string;
  last: number;
}

/** Is the AI DM at the table (server/presence.ts): here (reacts at once), dozing (a watcher wakes it on the
 *  next event, a few seconds), waking (an event came, it's starting up) or away (no MCP traffic). */
export type AiPresence = 'here' | 'dozing' | 'waking' | 'away';

/** The app-run AI DM (server/aidm.ts) as the DM screen shows it: listening (waits for news), thinking (a run is
 *  going), offline (switched on but can't run: why), error (backing off after a failed run, or the hourly cap). */
export interface AiDmView {
  status: 'off' | 'listening' | 'thinking' | 'offline' | 'error';
  why?: 'roleOff' | 'checking' | 'missing' | 'login' | 'testMode' | 'capped' | 'failed';
  runs: number; // this server session
  hour: number; // runs in the last hour
  maxPerHour: number;
  error?: string; // the last failure (cleared by a run that works)
  retryAt?: number;
  last?: { at: number; ms: number; ok: boolean; why: string };
  usage?: { session: AiDmUsage; hour: AiDmUsage; live?: AiDmUsage; counts: boolean }; // counts: this CLI prints usage (claude, codex)
}
/** Token usage summed over app-run AI DM runs (server/usage.ts): `in` counts every input token, `cached` the
 *  ones read from cache; cost = the CLI's estimate at API prices (only claude gives one), over `costRuns` runs. */
export interface AiDmUsage {
  runs: number;
  in: number;
  cached: number;
  cacheWrite: number;
  out: number;
  cost: number;
  costRuns: number;
}

/** A background job for the AI: a big piece of content (NPC, map, scene, shop, quest...) built while the live
 *  DM keeps playing (server/jobs.ts). DM-only. */
export interface Job {
  id: Id;
  kind: 'npc' | 'map' | 'scene' | 'shop' | 'quest' | 'item' | 'other';
  brief: string;
  from: 'dm' | 'ai' | 'player';
  status: 'waiting' | 'working' | 'ready' | 'failed' | 'cancelled';
  worker?: string;
  claimedAt?: number;
  result?: { text: string; refs?: { type: 'library' | 'scene' | 'shop' | 'quest' | 'handout' | 'item'; id: string }[] };
  error?: string;
  created: number;
  updated: number;
  priority?: number;
}

export interface Token {
  id: Id;
  charId?: Id; // undefined = a plain marker
  name?: string; // shown when there is no character
  x: number;
  y: number;
  size: number; // cells per side (1 = medium on 5 ft squares, 5 on fine scenes: shared/grid.ts sizeCells)
  hidden?: boolean; // DM-only
  facing?: 'down' | 'up' | 'left' | 'right';
  pic?: string; // a loot pile's picture: a catalog marker (/assets/objects/<id>.png, 64 px per square: shared/markers.ts)
  loot?: { items: string[]; gold: number; thrown?: boolean }; // a loot pile (chest/bag marker): players next to it take from it; thrown: a thrown weapon landed here (picking it up puts it back in hand)
  // a map object (bed, crate, door) on a marker token: its picture stands on the token's square and sorts with the
  // creatures by depth (client/src/map/tokens.ts). px: the picture's pixels per 5 ft square. door: shown only while
  // the door on its square is closed (an open door leaves the doorway painted in the map; Scene.doors blocks).
  // obj: its object catalog id (assets/objects/catalog.json); block: 'full' blocks movement and sight, 'low' blocks
  // movement and gives half cover (shared/collision.ts objectCells); movable: players can push or pull it; hp: it
  // can be broken (weapon attacks always hit an object); side: the picture turned 90 degrees (facing left), shown while
  // the token faces left, mirrored while it faces right (Token.facing); container: it holds loot (Token.loot, opened like a loot pile, never leaves
  // the map when emptied); seat: a creature can sit on it (the sit action, Token.pose); use: what using it does (a ladder, a hatch: the player's Use goes to the DM as a gambit).
  prop?: { url: string; px: number; door?: boolean; obj?: string; block?: 'full' | 'low'; movable?: boolean; hp?: { cur: number; max: number }; side?: string; container?: boolean; use?: string; seat?: boolean };
  seenAt?: string; // "x,y": it attacked from this square, so players know where it is (shown to them until it moves)
  pose?: 'sit'; // sitting on a seat object (Token.prop.seat) on its square; any move stands it up
}

export interface Scene {
  id: Id;
  name: string;
  // image size in px; over: an optional picture of the same size drawn above the tokens (wall tops and rims a
  // character stands behind, transparent elsewhere; made by tools/pixellab/map.mjs)
  map?: { url: string; w: number; h: number; over?: string };
  // a map built from a tile kit (server/kits.ts): the kit and the kit tile on each 5 ft square (row by row), so a
  // saved kit mask rebuilds the scene's walls and overlay
  kit?: { id: string; tiles: number[] };
  grid: { size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number };
  tokens: Record<Id, Token>;
  // Fog of war: revealed squares "x,y" (undefined = no fog). It lifts by itself where the PCs see
  // (server/sight.ts liftFog, on scenes where vision matters) unless the DM set fogManual.
  fog?: { revealed: string[] };
  fogManual?: boolean;
  // Spell areas on the map, derived from the running spells after every action (server/rules/zones.ts syncZones):
  // what to draw, difficult terrain (moving into a cell costs double: shared/collision.ts), magical darkness and fog
  // (nobody sees into or through them: shared/vision.ts; Devil's Sight and True Seeing see through the darkness),
  // and wind (Gust of Wind: moving toward `at` costs double).
  zones?: SceneZone[];
  difficult?: string[];
  rough?: string[]; // difficult terrain the DM painted ("x,y"); syncZones adds it to `difficult` (DM-only, players get `difficult`)
  obscured?: { dark?: string[]; fog?: string[] };
  winds?: { cells: string[]; at: [number, number] }[];
  // Surfaces on the ground (optional rule Settings.surfaces; shared/surfaces.ts, server/rules/surfaces.ts): "x,y" -> fire,
  // water, ice, grease, oil, acid or steam with its rounds left. surfaceHits: "charId|kind" -> the turn stamp a creature
  // was last hurt or tripped by that kind (once a turn in a fight).
  surfaces?: SurfaceMap;
  surfaceHits?: Record<string, number>;
  // Blocked squares "x,y" (walls, pillars, deep water): tokens can't stand on or walk through them; every
  // other square is walkable. Part of the map, so players see them too. Rules: shared/collision.ts.
  walls?: string[];
  // The wall squares that are low (tables, counters, crates): they block movement like any wall and give
  // half cover, but never block sight or light. Always a subset of walls.
  low?: string[];
  // Doors (shared/doors.ts): groups of cells. A closed door blocks movement, sight and light like a wall; an
  // open one blocks nothing. A door cell overrides a wall on the same cell. Replaced on every change, never
  // changed in place (collision and vision cache on the list).
  doors?: Door[];
  entry?: string; // "x,y": where the party arrives when the DM switches to this scene ("bring the party")
  // Light and vision (shared/vision.ts): the scene's light level (default bright), the DM's placed lights,
  // and for players only the squares their PCs see now (one digit per square, see visionFor).
  light?: 'bright' | 'dim' | 'dark';
  // How the scene sounds (client/src/audio/cues.ts spaceOf: the reverb and the footsteps): the DM's choice; unset =
  // guessed from the name, the ambience and the light.
  space?: 'outdoor' | 'indoor' | 'cave';
  lights?: LightSource[];
  vis?: string;
  // Wire only (shared/grid.ts packScene): walls, low, fog and vis of big scenes as run lengths; net.ts unpacks.
  packed?: { walls?: string; low?: string; fog?: string; vis?: string };
  drawings?: Drawing[]; // pen, shapes, spell templates, text labels (shared/drawings.ts); layer 'dm' is DM-only
  notes?: string; // DM-only
  lair?: boolean; // the fight is in a creature's lair: its lair actions go off on initiative 20 (server/rules/monster-actions.ts)
  // Named areas ("the bar", "the ridge"): DM-only sets of cells the AI and the DM talk about (shared/areas.ts).
  areas?: Area[];
  // Prepared fights for this scene (server/encounters.ts): DM-only, started by hand or by a trigger.
  encounters?: PreparedFight[];
}

/** A named area of a scene: cells "x,y" (DM-only; players never get it). */
export interface Area {
  id: Id;
  name: string;
  cells: string[];
}

/** One group of a prepared fight: `count` copies of a library creature, placed in an area or on given cells. */
export interface FightGroup {
  libraryId: Id;
  count: number;
  area?: Id;
  cells?: string[];
}

/** A prepared fight (server/encounters.ts): what, where, hidden or seen, tactics, when it starts, an opening line.
 *  `trigger`: a PC entering an area, or a door opening; none = started by hand. A trigger fires once (`done`). */
export interface PreparedFight {
  id: Id;
  name: string;
  groups: FightGroup[];
  hidden?: boolean;
  tactics?: string;
  trigger?: { area: Id } | { door: Id };
  narration?: string;
  done?: boolean;
}

/** A door: the cells it fills ("x,y"; a 5 ft door on a fine scene is a row of 5 cells), open or closed, and
 *  locked (players only learn that by trying it: `known`, see server/rules/doors.ts). */
export interface Door {
  id: Id;
  cells: string[];
  open?: boolean;
  locked?: boolean;
  known?: boolean;
}

/** A drawing on a scene. Points are in squares (fractions allowed, 0,0 = the grid's top left corner). */
export interface Drawing {
  id: Id;
  owner: Id; // the player's id, or 'dm' (the DM and the AI)
  layer: 'players' | 'dm'; // 'players': everyone sees it; 'dm': players never get it (view.ts)
  kind: 'pen' | 'line' | 'rect' | 'circle' | 'text' | 'template';
  pts: number[]; // x0,y0,x1,y1,...: pen = the stroke; line/rect/circle/template = start, end; text = where
  color: string; // one of PALETTE
  width: number; // sprite pixels (a square is 40)
  text?: string; // text labels
  shape?: 'sphere' | 'cube' | 'cone' | 'line'; // templates: the 5e area, sizeFt from the start point
  sizeFt?: number;
}

/** A handout the DM shows players: a picture (uploaded under /c/) and/or a text (letter, note, poster). */
export interface Handout {
  id: Id;
  title: string;
  text?: string;
  image?: string; // url
  shown?: number; // ms when last shown (players get it from then on; a newer time pops it up again)
  to?: Id[]; // player ids it was shown to; undefined = everyone. DM-only (stripped for players)
  t: number;
}

/** One line of a reward: an item (name, n = count), a spell (name), gold (n gp), xp (n), levels (n) or a free text line. */
export interface RewardLine {
  kind: 'item' | 'spell' | 'gold' | 'xp' | 'level' | 'text';
  name?: string;
  n?: number;
  per?: number; // spell: cast innate, this many per long rest (0 = at will); unset = with spell slots
}

/** A reward the DM prepared and hasn't given yet (server/rewards.ts); DM-only, players never see drafts. */
export interface RewardDraft {
  id: Id;
  title: string;
  text?: string;
  lines: RewardLine[]; // may be empty while it is being prepared
  to?: 'party' | Id[]; // unset: asked when it is given
  choose?: number;
}

/** A reward popup (server/rewards.ts): shown to the PCs in `to` (their players see it) and granted to each of
 *  them when shown, or, with `choose`, the lines each of them picks. */
export interface Reward {
  id: Id;
  title: string;
  text?: string; // flavour text
  lines: RewardLine[];
  to: Id[]; // the PCs who get it (players see only their own PCs here)
  party?: boolean; // made for the whole party: every player sees it
  choose?: number; // each PC picks this many lines (granted on take); unset = everything granted at once
  taken?: Record<Id, number[]>; // PC id -> picked line indexes
  t: number;
}

/** The journal (server/journal.ts): quests, party notes, people & places, session recaps. view.ts filters it. */
export interface Quest {
  id: Id;
  title: string;
  giver?: string; // the NPC who gave it (a name)
  text?: string; // description
  status: 'active' | 'completed' | 'failed';
  objectives: { id: Id; text: string; state: 'open' | 'done' | 'failed' }[];
  rewards?: string;
  hidden?: boolean; // players don't get it until revealed
  dm?: string; // DM-only notes (stripped for players)
  updates: { t: number; text: string }[]; // appended over time, newest last
  t: number;
  changed: number; // ms of the last change players should hear about ("Journal updated")
}
export interface PartyNote {
  id: Id;
  owner: Id; // player id
  title: string;
  text: string;
  shared?: boolean; // the party (and the DM) sees it; else only its owner
  t: number;
}
export interface JournalEntry {
  id: Id;
  kind: 'person' | 'place' | 'recap';
  title: string;
  text: string;
  portrait?: string; // a person: the library NPC's portrait
  libraryId?: Id;
  hidden?: boolean; // players don't get it until revealed
  upTo?: number; // a recap: the last log entry (logN) it covers
  t: number;
}
export interface Journal {
  quests: Quest[];
  notes: PartyNote[];
  entries: JournalEntry[];
  suggest?: { libraryId: Id; name: string }[]; // library NPCs who talked to the party, not yet in People (DM-only)
  met?: Id[]; // library ids already suggested once (DM-only)
}

export interface Combatant {
  tokenId: Id;
  init: number;
  waiting?: boolean; // its player hasn't rolled initiative yet (settings.playersRollInit); sorted last
  late?: boolean; // rolled after its place came up this round: keeps it until the round ends, then slots in by `init`
}

export interface Economy {
  action: boolean; // true = still available
  bonus: boolean;
  reaction: boolean;
  moved: number; // feet moved this turn
  creative: number; // creative action charges left this fight
  attacks?: number; // weapon attacks left from this turn's Attack action (Extra Attack; server/rules/classes.ts hooks.attacks)
  hasteAction?: boolean; // Haste: one more action this turn (one weapon attack, Dash, Disengage or Hide)
  spells?: ('A' | 'A0' | 'B')[]; // spells cast this turn: A = leveled with the action, A0 = action cantrip, B = bonus action (shared/hotbar.ts spellBlock)
  loaded?: ('action' | 'bonus' | 'reaction')[]; // a loading weapon (crossbow) fired with these this turn: one shot each (shared/gear.ts loadingOf)
}

export interface Combat {
  round: number;
  turn: number; // index into order
  order: Combatant[];
  economy: Record<Id, Economy>; // by character id
  tactics?: string; // AI-set monster tactics for this fight
  lairRound?: number; // the round the lair action last went off (server/rules/monster-actions.ts)
  extra?: Record<Id, Id>; // battle extras: PC id -> the player who plays it for this fight (shared/hotbar.ts holderOf)
}

/** Fight replay (server/replay.ts records, view.ts fightFor filters, shared/replay.ts draws): one creature's
 *  token in a step. `see`: which players saw it then (unset = all, 0 = none: hidden, fogged, out of sight). */
export interface FightToken {
  id: Id;
  x: number;
  y: number;
  f?: Token['facing'];
  hp?: number;
  max?: number;
  c?: string[]; // conditions
  see?: Id[] | 0;
}
/** One step of a fight: after an action or at a turn change. `turn`: the token whose turn it is (unset after the end). */
export interface FightFrame {
  round: number;
  turn?: Id;
  tokens: FightToken[];
  log: LogEntry[]; // the lines this step added
}
/** How a token in a fight looks (enough to draw it after the creature is gone). */
export interface FightCast {
  name: string;
  kind: 'pc' | 'npc';
  side: Side;
  size: number;
  sprite?: string;
  portrait?: string;
}
/** A recorded fight: the scene's map (it may not be the active one later), who was in it, and the steps. */
export interface Fight {
  id: Id;
  scene: Id;
  name: string; // the scene's name
  map?: Scene['map'];
  grid: Scene['grid'];
  fog?: string; // the fog at the end, packed (shared/grid.ts packKeys); unset = no fog
  start: number; // ms epoch
  end?: number; // unset while the fight is on
  logN: number; // the last log line taken into a step
  cast: Record<Id, FightCast>;
  frames: FightFrame[];
}
/** A finished fight as every view lists it (the steps come on request: view.ts fightFor). */
export interface FightInfo {
  id: Id;
  name: string;
  start: number;
  end: number;
  rounds: number;
}

export interface LogEntry {
  n: number;
  t: number; // ms epoch
  kind: 'say' | 'narr' | 'roll' | 'act' | 'sys';
  text: string; // English (the AI reads this; clients fall back to it)
  key?: string; // translation key (shared/i18n): clients render t(key, params) in their own language
  params?: Record<string, string | number>;
  who?: string; // speaker / actor name
  pl?: Id; // a say a player sent (their id): the AI reads it as "player <name> says" (server/ailog.ts)
  secret?: boolean; // DM-only
  for?: Id; // a secret line this player sees too (what a magic item tells its user alone)
  ai?: boolean; // made by the AI (labelled)
  ruling?: { queue: Id; char: Id; allowed: boolean }; // a line of the DM's ruling on a gambit (the player's screen shows it)
}

export interface QueueItem {
  id: Id;
  kind: 'creative' | 'ruling' | 'join' | 'ai' | 'cast' | 'aiGrant'; // cast: what a spell makes or does, for the DM to rule on (shared/spells/notes.ts); aiGrant: the AI's grant to a player's PC, waiting for the DM (server/aigrants.ts)
  text: string;
  from?: string;
  data?: unknown;
}

export interface Player {
  id: Id;
  name: string;
  charId?: Id;
  online?: boolean;
  lobby?: 'waiting' | 'denied'; // not at the table yet (server/lobby.ts); unset = let in
  rolls?: number[]; // character creation: the server's 4d6-drop-lowest scores, until the character is made
  seat?: boolean; // an AI player seat (server/seats.ts): a model plays this PC over the player MCP endpoint
  claims?: Id; // a login for this known player's name from a browser without their cookie: waits for the DM (server/lobby.ts)
}

export interface Settings {
  creativeCharges: number; // per fight, default 2
  aiRole: 'off' | 'full' | 'codm' | 'npcs';
  aiMode?: 'budget' | 'light' | 'heavy'; // how the AI splits work (server/jobs.ts aiModeOf); unset = 'light'
  dmCalcs: boolean; // true = the DM rules on verdicts instead of the engine
  animMs: number; // walk animation per square, 0 = off
  potionBonus?: boolean; // house rule (BG3): drinking a potion is a bonus action
  prep?: boolean; // "preparing the scene": players see a curtain, no map, tokens or map events
  allowCreate?: boolean; // players may create their own characters (claim screen)
  noPlayerDraw?: boolean; // true = players may not draw on the map
  // lobby (server/lobby.ts)
  approval?: boolean; // new names wait for the DM's OK (switched on at start when tunnelled)
  aiApproves?: boolean; // the AI may approve/deny joins
  aiGrants?: boolean; // the AI may give players' PCs gold, items, levels and healing without the DM's OK (server/aigrants.ts; default off)
  allowNames?: string[]; // names let in without asking
  // table rules; unset = the default behaviour named here
  showDamage?: boolean; // false: players see no damage numbers (default: they do)
  playerEndTurn?: boolean; // false: only the DM side ends turns (default: players end their own)
  enemyHp?: 'pct' | 'bar' | 'hidden' | 'full'; // what players see of NPC HP (default 'pct'; full = the real numbers)
  hitChance?: boolean; // false: no hit chance while aiming (default: shown)
  critRule?: 'double' | 'max'; // crit damage: dice doubled (default) or max dice + a roll
  flanking?: boolean; // optional rule: melee with an ally on the opposite side has advantage (default off)
  deathSavesPublic?: boolean; // false: players see only their own death saves (default: everyone's)
  playersRollInit?: boolean; // true: online players roll their PC's initiative themselves (default: engine rolls)
  feats?: boolean; // false: no feats at Ability Score Improvement levels (default: the optional feat rule is on)
  prepRest?: boolean; // true: players change their prepared spells once after each long rest (default: any time outside a fight)
  playerHints?: boolean; // false: the AI DM gets no player hints and nothing is tracked (server/dmtools.ts; default on)
  surfaces?: boolean; // optional rule (BG3): spells leave fire, water, ice, grease, oil, acid on the ground that react (default off)
  twitchChannel?: string; // the Twitch channel whose chat the stream hooks read (server/stream.ts); not secret, no token
  readyCheck?: boolean; // false: scene switches happen at once (default: online players confirm first, server/sceneready.ts)
  difficulty?: 'story' | 'normal' | 'hard' | 'brutal'; // the fights' target (shared/difficulty.ts; default 'normal' = medium to hard)
  autoLoot?: boolean; // false: dead monsters leave no loot pile at the end of a fight (default on; server/rules/monster-actions.ts)
  lootCoins?: boolean; // false: monsters whose stat block lists no gear or gold leave no coins (default: a small roll by CR)
  setupHidden?: boolean; // DM screen: the Getting started card was put away for this campaign (shared/setup.ts showSetup)
}

/** A shop the DM sets up; players it is open to trade with it (server/shop.ts). */
export interface Shop {
  id: Id;
  name: string;
  keeper?: string; // the NPC behind the counter (name; speaks via say/talk)
  stock: { item: string; qty: number; price?: number }[]; // qty -1 = endless; price in gp before mult (default: the item's cost)
  mult: number; // price multiplier (1 = book prices)
  buyPct: number; // what the shop pays for an item, % of its value
  open: boolean;
  for?: Id[]; // character ids it is open to; unset = everyone
}

/** One line of the DM <-> AI DM chat (server/chat.ts). DM-only. */
export interface ChatLine {
  n: number;
  from: 'dm' | 'ai';
  text: string;
  t: number;
  ask?: Id; // a question of the AI (server/ask.ts) or the DM's answer to it; no reply_dm owed
}

/** A question the AI DM asks the human DM (MCP ask_dm, server/ask.ts). DM-only. */
export interface DmAsk {
  id: Id; // 'q-N'
  question: string;
  context?: string;
  options: { label: string; description?: string }[]; // 1-3 suggested answers
  status: 'open' | 'answered';
  answer?: string;
  choice?: number; // 1-based option the DM picked (unset: their own answer)
  t: number;
  at?: number; // when answered
}

export interface Talk {
  id: Id; // new for every line
  conv?: Id; // the same for every line of one conversation (server/rules/talk.ts); older saves lack it
  npc: string;
  tokenId?: Id;
  line: string;
  to?: Id; // character id the options are for
  options: { text: string; skill?: string; dc?: number; end?: boolean }[]; // end: a farewell, picking it ends the talk
  scene?: Id; // the scene it started on (a scene change ends it)
  end?: boolean; // the NPC's last line: no options; the window closes by itself at closeAt (server/app.ts)
  closeAt?: number; // ms epoch
}

/** One thing a character remembers ("Shared a kiss with Wen at the harvest fire"); server/memory.ts. */
export interface MemoryFact {
  id: string; // "f12", short so the AI can name it (forget fact=f12)
  t: number; // ms epoch, when it was recorded
  text: string;
  about?: Id[]; // character ids it concerns
  pin?: boolean; // important: never folded into `earlier`
  tags?: string[]; // topics, lower case ("promise", "wagon"): recall tag= reads only those (server/memory.ts autoTags adds promise / debt / kept)
  by?: 'player'; // written by the PC's own player (an AI seat's notes): the AI DM reads it as theirs, not as fact
}

/** A DM note topic (server/dmtools.ts): one secret or plot thread kept apart from the general notes, so it
 *  never scrolls out of the AI's view. Closed = resolved. DM-only. */
export interface NoteTopic {
  id: Id; // "t1"
  title: string;
  text: string; // lines, oldest first
  closed?: boolean;
  t: number; // last change, ms epoch
}

/** A call the DM made, kept so later calls match (server/dmtools.ts): "climbing the tavern wall: Athletics
 *  DC 12". Gambit rulings are saved by `rule` itself. DM-only. */
export interface Ruling {
  id: Id; // "u1"
  text: string;
  gambit?: boolean; // saved from a ruled gambit
  t: number;
}

/** When something last happened: real time (ms epoch) and the log number then (GameState.logN). */
export interface PaceMark {
  t: number;
  n: number;
}
/** The pacing meter (server/dmtools.ts trackPace): the last fight (any action while one runs), talk with an
 *  NPC, and discovery (quest added/updated, journal entry, reveal, loot, handout, reward). DM-only. */
export interface Pace {
  fight?: PaceMark;
  talk?: PaceMark;
  find?: PaceMark;
}

/** What a player tends to do (server/dmtools.ts trackHints), counted lightly: kinds of play, the tone of the
 *  dialogue options and words they pick, and the NPCs they talk to. DM-only; off with settings.playerHints. */
export interface PlayerHints {
  styles: Partial<Record<'talk' | 'fight' | 'sneak' | 'search' | 'tricks', number>>;
  tones: Record<string, number>; // flirt, joke, threaten, kind, ask, persuade, lie, insight
  npcs: Record<string, number>; // NPC name -> times spoken to
}

/** How a character feels about another (BG3-style approval): -100..100, a free label ("rival", "owes a debt")
 *  and the relationship stage, which the AI reaches only through the rules in server/romance.ts. */
export interface Feeling {
  score: number;
  label?: string;
  stage?: Stage; // friend / interested / romance
  since?: number; // the in-game day (state.time.day) it began
  visits?: number; // allowance periods (days, or scene visits without a day) it was touched in: days known without a day
  per?: string; // the current allowance period: "d3" (day 3) or "s:<sceneId>"
  gained?: number; // the AI's gains in `per` (at most DAY_GAIN_MAX)
  moment?: string; // the private moment the two had (needed for romance)
  checked?: Stage[]; // stages whose check was rolled (pass or fail): no second check
}

/** A character's memory, DM-only (GameState.memory, keyed by memKey: library NPC copies share their
 *  template's, everyone else has their own). */
export interface Memory {
  name: string; // whose memory, for lists (the template or character name when it was first written)
  facts: MemoryFact[]; // oldest first
  feelings: Record<Id, Feeling>; // by character id (mostly PCs)
  traits?: NpcTraits; // romance setting, likes, dislikes, boundaries (shared/romance.ts)
  summary?: string; // who this character is to the party, in short
  earlier?: string; // old facts folded together when there were too many
  n: number; // the last fact number used
  changed: number; // bumped on every change (the AI's context block shows it again then)
}

/** A scene switch waiting for the online players (server/sceneready.ts). Players get it as is: the target's
 *  name, not its contents. */
export interface SceneChange {
  to: Id;
  name: string; // the target scene's name when asked (players don't get the other scenes)
  by: 'dm' | 'ai';
  party: boolean; // bring the PCs along (switchScene)
  ready: Id[]; // player ids
  startedAt: number;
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
  shops?: Record<Id, Shop>;
  notes?: string; // campaign notes, DM-only
  topics?: NoteTopic[]; // DM notes by topic (server/dmtools.ts), DM-only
  rulings?: Ruling[]; // the DM's past calls, oldest first (server/dmtools.ts), DM-only
  pace?: Pace; // when the last fight, NPC talk and discovery happened (server/dmtools.ts), DM-only
  hints?: Record<Id, PlayerHints>; // what each player tends to do, by player id (server/dmtools.ts), DM-only
  memory?: Record<string, Memory>; // what characters remember, keyed by memKey (server/memory.ts), DM-only
  requests?: AiRequest[]; // DM -> AI requests (server/library.ts), DM-only
  chat?: ChatLine[]; // the DM <-> AI DM chat (server/chat.ts), DM-only
  asks?: DmAsk[]; // the AI DM's questions to the DM (server/ask.ts), DM-only
  jobs?: Job[]; // background jobs for the AI (server/jobs.ts), DM-only
  aiLink?: AiSession[]; // runtime only: the connected AI sessions, added to the DM's view by main.ts (server/heavy.ts)
  stream?: StreamView; // runtime only: the Twitch chat hooks, added to the DM's view by server/app.ts (server/stream.ts); never saved, players never get it
  aiPresence?: AiPresence; // runtime only: how fast the AI DM reacts, added to every view by main.ts (server/presence.ts); unset = AI off
  aiDm?: AiDmView; // runtime only: the app-run AI DM's status, the DM's view only (server/aidm.ts); unset = not switched on
  handouts?: Handout[]; // players get the ones shown to them (view.ts)
  rewards?: Reward[]; // reward popups (server/rewards.ts); players get the ones meant for them (view.ts)
  rewardDrafts?: RewardDraft[]; // prepared rewards (server/rewards.ts), DM-only
  journal?: Journal; // quests, party notes, people & places, recaps (server/journal.ts; filtered in view.ts)
  audio?: AudioState; // the music and ambience every client plays (server/audio.ts)
  time?: TimeOfDay; // the time of day banner and the calendar (server/time.ts); public
  clock?: ClockSpot; // the calendar clock widget's spot (server/time.ts placeClock); public; unset = shown in the default spot
  fights?: Fight[]; // the last few fights, step by step (server/replay.ts); views get only fightList
  fightList?: FightInfo[]; // view only: the finished fights in `fights` (view.ts)
  sceneChange?: SceneChange; // a scene switch waiting for the online players to be ready (server/sceneready.ts)
  rest?: RestWindow; // a short rest whose players are still spending hit dice (server/rules/hitdice.ts); public
  aliases?: Record<Id, Id>; // approved name claims: the claimant's login id -> the player it plays as (server/lobby.ts); server only
  logN: number;
}

/** The short rest's hit dice moment: `chars` = the creatures online players spend for (a card each), `done` = the
 *  ones finished; `song` = the Song of Rest die (0 = no singer), `sang` = who already got it, `spent` = dice and HP
 *  per creature so far. Ends when every one is done, the DM ends it, a fight starts or another rest is called. */
export interface RestWindow {
  kind: 'short';
  chars: Id[];
  done: Id[];
  song: number;
  sang: Id[];
  spent: Record<Id, { dice: number; hp: number }>;
  startedAt: number;
}

/** Who is acting: the DM, the AI (as DM-side), or a player. */
export type Actor = { role: 'dm' } | { role: 'ai' } | { role: 'player'; id: Id };
