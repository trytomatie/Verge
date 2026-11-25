// Every action the table takes, as a zod schema (one per handler; tests/actions.test.ts checks none is
// missing). server/validate.ts checks each incoming action against its schema before the handler runs, and
// the client's send path is typed with the Action union below, so a typo in an action fails the typecheck.
import { z } from 'zod';
import { combatActions } from './combat.ts';
import { coreActions } from './core.ts';
import { rulesActions } from './rules.ts';
import { toolsActions } from './tools.ts';
import { worldActions } from './world.ts';

export const actionSchemas = [...coreActions, ...combatActions, ...rulesActions, ...worldActions, ...toolsActions] as const;

type Schema = (typeof actionSchemas)[number];
/** An action a client (or the AI through MCP) asks the server to do, with its arguments. */
export type Action = z.infer<Schema>;
export type ActionType = Action['type'];
/** One action type's arguments (with `type`). */
export type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;

/** The DM's Stream tab actions: the same send path, but server/stream.ts runs them (its own checks), not the table. */
export const STREAM_ACTIONS = ['streamConfig', 'streamConnect', 'streamDisconnect', 'streamChat', 'streamVote', 'streamVoteEnd', 'streamApprove', 'streamSuggestRemove', 'streamPoolClear', 'streamBoardReset', 'streamName'] as const;
export type StreamAction = { type: (typeof STREAM_ACTIONS)[number]; [k: string]: unknown };
/** What a client may send: a table action (typed) or a Stream tab action. */
export type ClientAction = Action | StreamAction;

/** The schema for each action type. */
export const schemaOf: ReadonlyMap<string, z.ZodType> = new Map(actionSchemas.map(s => [s.shape.type.value as string, s as z.ZodType]));
