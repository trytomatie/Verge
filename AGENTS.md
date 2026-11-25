# Agent notes

Read `HANDOFF.md` first: what Verge is, how it's built, what works and what's next. The plan with all
settled decisions is `docs/plan.md`.

Working rules:

- Run `npm run check` (oxlint, typecheck, tests) before and after changes; add tests with new behaviour. Lint errors fail it; warnings are a backlog (fix the ones in code you touch). Rules live in `.oxlintrc.json`; React hook rules apply to client/ only (the engine has game functions called `use`, `useItem`).
  Tests live in `tests/*.test.ts` (node:test, no framework). `tests/fixture.ts` has a small game state.
- Smallest complete change: reuse the code, libraries and platform features already here before
  writing new code; no new dependency for a few lines. Mark known limits with `// shortcut: <limit>, <when to upgrade>`.
- The engine owns the game: every state change goes through a handler in `server/table.ts` or
  `server/rules/` (via `table.act`). Clients and the AI only send actions. Dice roll on the server.
- Handlers validate first and return an error string to refuse; a refused or crashing action is
  rolled back automatically, so don't emit events before you know the action succeeds.
- Every action type has a zod schema in `shared/actions/` (checked in `table.act` by `server/validate.ts`;
  unknown fields are dropped, strings lose control characters). A new handler or a new field it reads
  needs its schema entry too; `tests/actions.test.ts` fails on a handler without one.
- Players see `viewFor()` (server/view.ts): never send DM-only data (notes, secrets, hidden tokens,
  NPC stats, secret rolls) to a player. Add a test when you add a field that may be secret.
- TypeScript runs natively in Node 24 (type stripping): only erasable syntax (no enums, namespaces or
  constructor parameter properties) and imports with the `.ts` extension.
- Localization from the start: every text a player or the DM sees goes through translation keys
  (`shared/i18n`, `t(key, params)`), never a hard-coded English string in a component. Server messages
  shown to people (log lines, refusals) carry a key + params (with English as a fallback) so each client
  renders its own language. Campaign content (names, notes, what the DM types) is not translated; the AI
  gets English.
- Write code with file tools, not shell heredocs or Python (backslashes get mangled on Windows).
- Never commit `verge.config.json` (passwords, tokens) or `saves/`.
- Keep `README.md` (the manual) and `HANDOFF.md` (current state, not a diary) in sync with features.
- Small commits, one change each, the why in the message.
- Art (sprites, UI frames, icons): the ChatGPT pixel-art pipeline in
  `C:\Users\Chris\RiderProjects\ClaudeVsDemonKing\share\pixel-art-pipeline\README.md` (UI elements like
  `share\backpack-ui`: grid sheets -> 9-slice PNGs, integer scaling, nearest-neighbour).
- UI style (decided 2026-11-22): the layout and dark-fantasy mood of the ChatGPT mockup A (BG3-like:
  near-black panels, muted gold trim), drawn as TRUE PIXEL ART: pixel frames, slots, buttons, bars and a
  pixel font, never smooth vector UI. Square icons in a grid and square portrait frames (not negotiable).
  UI VFX (glow, sparkles) and post-processing (bloom, vignette, colour grading) are a priority. The pixel
  sprites and maps on the table stay.
- Porting reference: `C:\Users\Chris\RiderProjects\MithosPlayerBridge` (the Mithos patcher; stays as it is).

## Committing while other agents work in parallel

The shared git index is shared: `git add` + `git commit` can sweep in (or revert) other agents' staged files.
Commit only your paths with `git commit -o <your paths> -m "..."` (or a private `GIT_INDEX_FILE`), then
check `git show --stat HEAD` lists only your files.
