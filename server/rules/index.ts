// Rules engine handlers (combat, hotbar, judging, death saves, rests, dialogue), merged into the table.
// The action names and arguments are the contract in shared/rules-api.ts.
import type { Handler } from '../table.ts';
import { combatHandlers } from './combat.ts';
import { createHandlers } from './create.ts';
import { buffered } from './core.ts';
import { monsterHandlers } from './monster.ts';
import { spellHandlers } from './spells.ts';
import { talkHandlers } from './talk.ts';
import { doorHandlers } from './doors.ts';
import { surfaceHandlers } from './surfaces.ts';
import { hitDiceHandlers } from './hitdice.ts';
import { classUiHandlers } from './classui.ts';
import { bactionHandlers } from './bactions.ts';

export const rulesHandlers: Record<string, Handler> = Object.fromEntries(
  Object.entries({ ...combatHandlers, ...monsterHandlers, ...talkHandlers, ...spellHandlers, ...createHandlers, ...doorHandlers, ...surfaceHandlers, ...hitDiceHandlers, ...classUiHandlers, ...bactionHandlers }).map(([k, h]) => [k, buffered(h)]),
);
