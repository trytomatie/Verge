// Action schemas for the core handlers (server/table.ts `core`) and undo / redo (handled in act()).
import { z } from 'zod';
import { act, arr, bool, id, jsonObj, line, LONG, NAME, num, sq, str, TEXT } from './base.ts';

const SQUARES = 100_000; // a whole fine-grid scene's squares
const squares = () => arr(sq(), SQUARES).optional();

/** The table settings a `settings` patch may change (shared/types.ts Settings); any other key is refused. */
const settingsPatch = z.strictObject({
  creativeCharges: num().min(0).max(100),
  aiRole: z.enum(['off', 'full', 'codm', 'npcs']),
  aiMode: z.enum(['budget', 'light', 'heavy']),
  dmCalcs: bool(),
  animMs: num().min(0).max(10_000),
  potionBonus: bool(),
  prep: bool(),
  allowCreate: bool(),
  noPlayerDraw: bool(),
  approval: bool(),
  aiApproves: bool(),
  aiGrants: bool(),
  allowNames: arr(str(NAME), 1000),
  showDamage: bool(),
  playerEndTurn: bool(),
  enemyHp: z.enum(['pct', 'bar', 'hidden', 'full']),
  hitChance: bool(),
  critRule: z.enum(['double', 'max']),
  flanking: bool(),
  deathSavesPublic: bool(),
  playersRollInit: bool(),
  feats: bool(),
  prepRest: bool(),
  playerHints: bool(),
  surfaces: bool(),
  twitchChannel: str(NAME),
  readyCheck: bool(),
  difficulty: z.enum(['story', 'normal', 'hard', 'brutal']),
  setupHidden: bool(),
  autoLoot: bool(),
  lootCoins: bool(),
}).partial();

export const coreActions = [
  act('undo', {}),
  act('redo', {}),
  // force + reason: the AI DM moves a fighter past its movement (server/table.ts move)
  act('move', { token: id(), x: num(), y: num(), free: bool().optional(), run: bool().optional(), force: bool().optional(), reason: str(TEXT).optional() }),
  act('say', { text: line(TEXT), token: id().optional(), as: str(NAME).optional(), to: id().optional() }),
  act('narrate', { text: str(LONG), banner: bool().optional() }),
  act('roll', { expr: str(NAME).optional(), label: str(NAME).optional(), secret: bool().optional(), adv: num().optional(), as: str(NAME).optional() }),
  act('ping', { x: num(), y: num() }),
  act('setHp', { char: id(), hp: num().optional(), delta: num().optional(), temp: num().optional() }),
  act('claim', { char: id() }),
  act('release', {}),
  act('assign', { player: id(), char: id().optional() }),
  act('assignBattle', { char: id(), player: id().optional() }),
  act('placeToken', { charId: id().optional(), libraryId: id().optional(), name: str(NAME).optional(), x: num(), y: num(), hidden: bool().optional(), size: num().optional(), prop: z.object({ url: str(NAME), px: num(), door: bool().optional(), obj: id().optional(), block: z.enum(['full', 'low']).optional(), movable: bool().optional(), hp: z.object({ cur: num().optional(), max: num() }).optional(), side: str(NAME).optional(), container: bool().optional(), use: str(NAME).optional(), seat: bool().optional() }).optional(), facing: z.enum(['down', 'up', 'left', 'right']).optional(), scene: id().optional() }),
  act('removeToken', { token: id() }),
  act('shove', { token: id(), object: id(), pull: bool().optional() }),
  act('sit', { token: id(), object: id() }),
  act('updateToken', { token: id(), hidden: bool().optional(), size: num().optional(), name: str(NAME).optional(), facing: z.enum(['down', 'up', 'left', 'right']).optional(), use: z.string().max(400).optional() }),
  act('scene', { id: id(), party: bool().optional(), now: bool().optional() }),
  act('setSheet', { char: id(), patch: jsonObj() }),
  act('setConditions', { char: id(), conditions: arr(str(NAME), 100) }),
  act('setSide', { char: id(), side: str(NAME), team: str(NAME).nullish() }),
  act('setKnockOut', { char: id(), on: bool() }),
  act('settings', { patch: settingsPatch }),
  act('queueDone', { id: id() }),
  act('aiGrantDecide', { id: id(), ok: bool().optional() }), // server/aigrants.ts: the DM allows or turns down an AI grant
  act('notes', { scene: id().optional(), text: str(LONG) }),
  act('walls', { scene: id().optional(), add: squares(), remove: squares(), set: squares(), low: bool().optional(), doors: bool().optional(), rough: bool().optional() }),
  act('fog', { scene: id().optional(), all: str(NAME).optional(), reveal: squares(), hide: squares(), auto: bool().optional() }),
  act('sfx', { name: str(NAME) }),
] as const;
