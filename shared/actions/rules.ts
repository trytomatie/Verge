// Action schemas for server/rules/monster.ts, talk.ts, create.ts, classui.ts, doors.ts, surfaces.ts, hitdice.ts,
// server/encounters.ts and server/difficulty.ts (scaleFight).
import { z } from 'zod';
import { act, arr, bool, id, jsonObj, line, NAME, num, sq, str, TEXT } from './base.ts';

/** Cell lists can be long: a brush stroke on a fine (1 ft) scene covers thousands of cells. */
const CELLS = 100_000;
const cells = () => arr(sq(), CELLS);

/** A creation / level-up input (shared/create.ts CreateInput, LevelInput): checked by validateCreate /
 *  validateLevel, so free-form here. */
const input = () => jsonObj();

export const rulesActions = [
  // server/rules/monster.ts
  act('monsterTurn', { token: id().optional(), next: bool().optional() }),

  // server/rules/talk.ts
  act('talk', {
    npc: str(NAME).optional(),
    token: id().optional(),
    line: str(TEXT).optional(), // handler refuses an empty line itself
    to: id().optional(),
    options: arr(z.object({ text: str(TEXT).optional(), skill: str(NAME).optional(), dc: num().optional(), end: bool().optional() }), 20).optional(),
    end: bool().optional(), // the NPC's last line: no options, the window closes by itself
  }),
  act('talkReply', { choice: num().nullish(), text: line(TEXT).optional(), char: id().optional() }),
  act('talkEnd', {}),
  act('talkExpire', {}), // server/app.ts: an ended talk's reading time is up

  // server/rules/create.ts
  act('rollAbilities', {}),
  act('createCharacter', { input: input().optional(), override: bool().optional() }),
  act('grantLevel', { char: id(), n: num().optional() }),
  act('grantSpell', { char: id(), spell: str(NAME), per: num().nullish() }),
  act('ungrantSpell', { char: id(), spell: str(NAME) }),
  act('levelUp', { char: id(), input: input().optional(), override: bool().optional() }),

  // server/rules/classui.ts
  act('prepareSpells', { char: id(), spells: arr(str(NAME), 200), cls: str(NAME).optional() }),
  act('copySpell', { char: id(), spell: str(NAME), free: bool().optional() }),

  // server/rules/doors.ts
  act('door', { door: id().optional(), x: num().optional(), y: num().optional(), char: id().optional(), open: bool().optional(), locked: bool().optional(), scene: id().optional() }),
  act('doors', {
    scene: id().optional(),
    add: z.union([cells(), arr(cells(), 1000)]).optional(), // a flat list of cells = one door, or groups of cells
    remove: cells().optional(),
    open: bool().optional(),
    locked: bool().optional(),
    clear: bool().optional(),
  }),

  // server/rules/surfaces.ts (kind / element are checked by the handler)
  act('surface', { scene: id().optional(), kind: str(NAME).optional(), element: str(NAME).optional(), cells: cells().optional(), rounds: num().optional(), dc: num().optional(), remove: cells().optional(), clear: bool().optional() }),

  // server/rules/hitdice.ts
  act('spendHitDice', { char: id().optional(), n: num().optional() }),
  act('restDone', { char: id().optional() }),
  act('restEnd', {}),

  // server/encounters.ts (cleanFight checks names, counts and places itself)
  act('encounterPrep', {
    scene: id().optional(),
    id: id().nullish(),
    name: str(TEXT).optional(),
    groups: arr(z.object({ libraryId: id().optional(), count: num().optional(), area: str(NAME).optional(), cells: cells().optional() }), 100).optional(),
    hidden: bool().optional(),
    tactics: str(TEXT).optional(),
    trigger: z.object({ area: str(NAME).optional(), door: str(NAME).optional() }).nullish(),
    narration: str(TEXT).optional(),
    done: bool().optional(),
  }),
  act('encounterRemove', { scene: id().optional(), id: id().optional() }),
  act('encounterStart', { scene: id().optional(), id: id().optional() }),

  // server/difficulty.ts
  act('scaleFight', { fight: id().optional(), scene: id().optional() }),
] as const;
