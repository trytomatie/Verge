# Agent notes

Read `HANDOFF.md` first: what Verge is, how it's built, what works and what's next. The plan with all
settled decisions is `docs/plan.md`.

Working rules:

- Run `npm test` (and `npm run typecheck`) before and after changes; add tests with new behaviour.
  Tests live in `tests/*.test.ts` (node:test, no framework). `tests/fixture.ts` has a small game state.
- Smallest complete change: reuse the code, libraries and platform features already here before
  writing new code; no new dependency for a few lines. Mark known limits with `// shortcut: <limit>, <when to upgrade>`.
- The engine owns the game: every state change goes through a handler in `server/table.ts` or
  `server/rules/` (via `table.act`). Clients and the AI only send actions. Dice roll on the server.
- Handlers validate first and return an error string to refuse; a refused or crashing action is
  rolled back automatically, so don't emit events before you know the action succeeds.
- Players see `viewFor()` (server/view.ts): never send DM-only data (notes, secrets, hidden tokens,
  NPC stats, secret rolls) to a player. Add a test when you add a field that may be secret.
- TypeScript runs natively in Node 24 (type stripping): only erasable syntax (no enums, namespaces or
  constructor parameter properties) and imports with the `.ts` extension.
- Write code with file tools, not shell heredocs or Python (backslashes get mangled on Windows).
- Never commit `verge.config.json` (passwords, tokens) or `saves/`.
- Keep `README.md` (the manual) and `HANDOFF.md` (current state, not a diary) in sync with features.
- Small commits, one change each, the why in the message.
- Art (sprites, UI frames, icons): the ChatGPT pixel-art pipeline in
  `C:\Users\Chris\RiderProjects\ClaudeVsDemonKing\share\pixel-art-pipeline\README.md`. Style: SNES-era
  UI in the spirit of Seiken Densetsu 3, all drawn by us; nothing copied from that game.
- Porting reference: `C:\Users\Chris\RiderProjects\MithosPlayerBridge` (the Mithos patcher; stays as it is).
