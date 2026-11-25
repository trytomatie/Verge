// The gate in front of the table: every action (websocket, MCP, seat MCP, the server's own) is checked against
// its schema (shared/actions) before a handler sees it. The handler gets the parsed copy: fields the schema
// doesn't name are dropped, strings come without control characters.
import { schemaOf } from '../shared/actions/index.ts';
import { english, msg } from '../shared/i18n/index.ts';
import type { ActResult } from './table.ts';

const refusal = (action: string, why: string): ActResult => {
  const params = { action: action.slice(0, 60), why: why.slice(0, 300) };
  return { ok: false, error: english(msg('err.badAction', params)), errorKey: 'err.badAction', errorParams: params };
};

/** The action as the handler saw it (checked and cleaned), for passing an accepted action on (the AI's event hub). */
export function cleaned<T>(action: T): T {
  const c = checkAction(action);
  return 'action' in c ? (c.action as T) : action;
}

/** The checked action, or the refusal to hand back. Unknown types pass (act() refuses them as unknown). */
export function checkAction(action: unknown): { action: { type: string; [k: string]: unknown } } | { refused: ActResult } {
  if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') return { refused: refusal('?', 'an action is an object with a type') };
  const type = (action as { type: string }).type;
  const schema = schemaOf.get(type);
  if (!schema) return { action: action as { type: string } };
  const r = schema.safeParse(action);
  if (r.success) return { action: r.data as { type: string } };
  const issue = r.error.issues[0];
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return { refused: refusal(type, where + issue.message) };
}
