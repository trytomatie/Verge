# Handoff: Verge

The current state, for whoever works on it next. Describe how things are now (history is in git);
edit the section a change belongs to.

## 1. What this is

Our own web VTT replacing the Mithos setup (`C:\Users\Chris\RiderProjects\MithosPlayerBridge`). Plan and
settled decisions: `docs/plan.md`. Milestone 1 = shared table + AI + combat, aimed at the next real
session (campaign "Guild of Last Resort"; the user plays Wen, the AI the other PCs).

## 2. Layout

| Path | What |
|---|---|
| `shared/types.ts` | The game state (`GameState`): scenes, tokens, characters with sheets, NPC library, combat, log, queue |
| `shared/protocol.ts` | WebSocket messages, actions, animation events |
| `server/main.ts` | HTTP (login, DM link, assets, web app), WebSocket, MCP mount, tunnel |
| `server/table.ts` | `createTable`: every change goes through `act(actor, action)`; core handlers; undo; rollback of refused actions |
| `server/rules/` | Rules engine handlers (combat, hotbar, ...), merged into the table |
| `server/view.ts` | `viewFor`: what a player may see |
| `server/auth.ts` | `verge.config.json`, login cookies, rate limit (ported from the bridge) |
| `server/store.ts` | Loads `saves/<id>/state.json` or the seed `campaigns/<id>/campaign.json`; atomic saves + history |
| `server/events.ts` | Event ring the AI long-polls |
| `server/tunnel.ts` | cloudflared quick tunnel |
| `server/mcp.ts` | The AI's MCP endpoint |
| `client/` | React + Vite + PixiJS web app (DM and player views) |
| `tests/` | `npm test` |

## 3. Status

| Feature | Status |
|---|---|
| Server core: state, actions, undo, saves, login, player view filter | unit-tested |
| Everything else | not built yet |

## 4. Next steps

Milestone 1 work in progress: client (map, sprites, walking, DM and player layouts), rules engine port,
MCP endpoint, data port of the bakery campaign.
