// The AI's remote MCP endpoint (streamable HTTP + bearer token). Placeholder until the tools land.
import type http from 'node:http';
import type { makeAuth } from './auth.ts';
import type { Hub } from './events.ts';
import type { Table } from './table.ts';

export function createMcp(_deps: { table: Table; hub: Hub; auth: ReturnType<typeof makeAuth> }) {
  return async (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(501, { 'content-type': 'text/plain' }).end('MCP not built yet');
  };
}
