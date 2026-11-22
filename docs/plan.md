# Verge: plan

Copied from `MithosPlayerBridge/docs/own-vtt-plan.md` on 2026-11-22, when work started. MithosPlayerBridge
keeps working until Verge can run a session. Current state: `HANDOFF.md`.

## Settled (2026-11-22, with the user)

- **Name and place:** Verge, `C:\Users\Chris\RiderProjects\Verge`.
- **Hosting:** the DM's PC plus a cloudflared quick tunnel (`--tunnel`), like the bridge.
- **DM layout:** wireframe B, "GM screen" (initiative and the needs-attention queue on the left, the map in
  the centre, the selected stat block and notes on the right, log and dice under the map), made
  **dynamic**: clicking anything (a token, a name in the tracker, a log line, a queue item) pulls up its
  info card, and the important cards can be pinned to the side rails.
- **Player layout:** wireframe A: the map fills the screen, a BG3 action bar at the bottom, the turn strip
  at the top, the sheet as a slide-in drawer. Phones get the phone layout (wireframe C).
- **Milestone 1 = shared table + AI + combat:** everything in the old milestones 1 and 2, plus the core of
  milestone 3 (the MCP endpoint and the Connect AI page), so the next real session can run on Verge with
  the user as Wen and the AI playing the other PCs.
- **Ring menu:** later, as an option (polish).
- Wireframes: https://claude.ai/artifact/3MqvbsJyD99pa6oxmwjb6H
- **Tech details chosen while building:** Node 24 runs the TypeScript server directly (type stripping, no
  build step); positions are grid squares; the server sends each client its filtered state on change, plus
  events for animations; campaign seeds in `campaigns/<id>/`, live games in `saves/<id>/`.

## Goal

A web VTT for D&D 5e that plays like Baldur's Gate 3, with a genuinely good AI DM. Players join with
a link and no install. The human DM can run it alone, with the AI as co-DM, or let the AI run
everything. Players who have their own Claude or Codex can connect it as the DM.

**First target:** run the next real session (the bakery party, the user as Wen) on it.

## Decisions so far

- **Web only, no Unity.** Joining by link is what makes it easy for casual players. The existing rules,
  sprites and effects are JavaScript. A BG3 feel works in WebGL (PixiJS; Three.js if we ever go 3D).
  Unity would mean a second client, large WebGL builds and weak phone support.
- **Stack:** Node + TypeScript server; React + Vite client; canvas/WebGL map (PixiJS).
- **New repo.** No Mithos import function: party, NPCs, sprites and maps get ported once by hand.
- **The engine owns the game state and the dice.** HP, conditions, initiative, positions and rolls live
  in the engine. The AI only narrates and decides, so it can't drift (HP, "alive and dead" bugs) or
  invent rolls. This is the most common failure of AI DMs (Friends & Fables, generic chatbots).

## What we port from MithosPlayerBridge (code, not an import feature)

- **`aidm-node.mjs` rules:** hotbar data from the sheet, attacks, spells (attack / save / heal / area /
  marks), common actions, Rage / Sneak Attack, judging cards plus automatic judging, death saves,
  rests, monster attacks (reach, range, advantage), downed rules, dialogue with skill checks.
  - Today it reads Mithos stores (`NA` placements, `HA` initiative, `PARTY`, sheets). Those become
    our own state.
- **From `patch-mithos.mjs`:** sprite kit (atlases, idle/walk/attack/death, facing, shadow), movement
  engine (walking, WASD, path animation), effects (projectiles, slashes, damage numbers, bubbles,
  pings, narration banner), the player hotbar UI, conversation panel, Bag, turn banner.
- **As they are:** bridge/tunnel (cloudflared), narration voice (Kokoro), Map Generator (the Chrome
  extension driving ChatGPT), sprite importer and the sprite sets, the MCP server, the DM skill.
- **Lessons:** keep saved state on the server (Mithos's storage sweep); fixed layout (floating windows
  went off screen); fast judging (players waited on the model).

## Architecture

- **Server** (one Node process, replacing Mithos plus the bridge):
  - Holds the campaign state: scenes, map, grid, fog, tokens, party sheets, NPC library, initiative,
    cards, log.
  - Runs the rules engine.
  - Talks WebSocket to every client: state diffs, plus events for animations.
  - Saves state as JSON files on disk, one folder per campaign, with autosave and history (for undo).
  - Auth: a table password plus a room code. The DM gets their own key.
  - Tunnel for playing over the internet (cloudflared, as now).
- **Client:** one web app with a DM view and a player view (same map renderer). Desktop first for the
  DM, and the player view must work on a phone.
- **AI DM:**
  - The server is also a remote MCP server (streamable HTTP plus a token).
  - Tools much like today's mithos-dm (look, wait_for_events, narrate, say, move, monster turn,
    dialogue, judge, scene setup), but against our state directly, with no injection.
  - Event stream and long-poll as now.

## Players connecting their own AI

- A "Connect your AI" page shows:
  1. The MCP URL with a one-time token.
  2. Steps for the Claude app (custom connector), Claude Code (`claude mcp add`) and Codex (MCP
     config).
  3. A ready prompt to paste: "You are the DM of this table... start with look_at_table, then loop
     on wait_for_events". It carries the DM skill's rules: playstyle, never act for player
     characters, short narration.
- **Roles:**
  - full DM;
  - co-DM: it obeys the human DM's notes and plays NPCs and monsters;
  - NPC voice only.
  The human DM picks the role and can revoke it at any time.
- The AI runs on the player's own subscription; the server needs no API key. An optional built-in
  API-key mode could come later.

## A good AI

- **Rules are the engine's job:** judging, movement, HP, turns and automatic verdicts. The AI never
  waits on bookkeeping and can't get rules wrong. It can overrule with a reason, which is logged.
- **Context it can trust:**
  - scene description;
  - NPC goals, secrets and voice;
  - story notes and quest flags (in the engine);
  - a running session summary;
  - the recent event log.
  This addresses the long-campaign memory complaints.
- **Fast loop:** events arrive instantly. Card rows that need a judgement wait for the AI with a "DM is
  thinking" badge and a timeout that falls back to the rules or the human.
- **Visible and undoable:** every AI action goes into the log, and the DM can undo it.
- **Prep help:** the AI writes scene prep (like `next-scene.md`), creates NPCs and generates maps
  between sessions.

## Speed and pacing (decided with the user, 2026-11-22)

Live AI is called "too slow for the pace of a good game" (Reddit). The table should almost never wait
on the model:

1. **The engine plays almost everything.**
   - Rules, judging, movement, HP and turns are all the engine's job.
   - Monster turns run on tactics the AI sets once per fight ("go for the casters, flee at half HP"),
     and the engine carries them out instantly.
   - A DM toggle hands the maths/verdicts to the DM instead ("DM-based calcs") for tables that want
     it.
2. **Creative actions go to the DM, rationed by charges.**
   - In a fight, anything outside the action bar (swing on the chandelier, throw flour in the
     kobold's eyes) is a creative action, and the DM (human or AI) rules on it.
   - Each player has **creative action charges per fight (default 2, the DM adjusts)**. It's a game
     design push to actually use them, and it bounds how often the table waits on a ruling.
   - The charge counter shows on the action bar.
3. **Little narration during play.**
   - Not needed as a rule: the visuals carry it (sprites, numbers, bubbles).
   - Narration is for big moments only: killing the big bad, a scene opening, a reveal. It never
     blocks the next turn; text streams in while play goes on.
4. **Prepared, not improvised.**
   - Dialogue trees (lines plus options with DCs) and NPC barks (taunts, death lines, reactions) are
     written in scene prep, and the engine plays them instantly.
   - The AI steps in live only when a player writes something custom (own words), and while players
     think, it prepares the likely next branch.
   - DCs and outcomes are locked before the roll.
5. **Few round trips, small context.**
   - Combined tools (a monster moves, attacks and barks in one call).
   - The engine hands the AI a compact state summary, not the whole map and every sheet.
6. **The right model for the job.**
   - Quick lines go to a fast setup (a small model like Haiku, Claude Code's fast mode, extended
     thinking off). Story decisions and live conversations go to a strong model.
   - The "Connect your AI" page recommends fast settings for players' own Claude/Codex.
   - The engine tags each AI request as "quick" or "decision", so a built-in AI can route it.
7. **Timeouts and metrics.**
   - If the AI doesn't answer in a few seconds, the rules (or the human DM) decide.
   - The engine records how long the AI takes per request, so we see where it's slow.

## What the DM needs (from our tests plus VTT research)

**Prep**
- Campaigns and scenes.
- Map upload or generation, with grid auto-detect and a manual fallback (grid alignment is the most
  repeated prep complaint).
- Fog: paint and reveal, auto-walls later.
- NPC library: stats, sprite, side, notes, secrets.
- Party sheets (a simple 5e sheet of our own) with a sprite each.
- Scene notes.

**Live**
- Click a token to open its stat block in the sidebar, never a journal hunt.
- Move, place, hide tokens; ping; measure.
- Preview what players see.
- Join requests and character assignment.
- Narration banner, bubbles, voice.
- Open and secret DM dice.
- Per-player token permissions that work mid-session.
- Music and sound later.

**Combat**
- Turn-order strip.
- One-click initiative for everyone.
- HP bars and condition icons.
- Concentration and duration reminders.
- Monster turn in one click.
- Quick damage and heal.
- Death saves, rests.
- Automatic judging on by default, with no configuration screen.

**A "needs attention" queue** instead of pop-up windows: rulings, judge rows without a verdict, AI
actions to approve, join requests.

**A roll and event log** you can review (BG3's combat log); it also keeps the AI accountable.

**Undo and safe deletes.**

## Layout (proposal, to decide together)

From the research: DMs dislike floating windows that pop up mid-screen or get lost (Fantasy Grounds,
Mithos), cluttered layer and journal UIs (Roll20), and setup before first play (Foundry). They like
Owlbear's minimal UI and Foundry's sidebar, with resizable or pop-out panels.

- The map fills the centre.
- A turn-order strip with portraits along the top (shown to players too).
- One right sidebar with tabs: Selected (stat block), Combat, Queue, NPCs, Scenes, Notes, AI. It can
  be resized, collapsed and popped out, and it remembers its state.
- A bottom bar for the DM: dice, narrate, AI controls.
- Nothing ever opens in the middle of the screen or off screen.
- Player view: map, BG3 action bar at the bottom, turn strip, sheet as a slide-in drawer that never
  covers the whole map; phone layout first.

Before building the layout, sketch two or three variants (wireframes) and pick one.

## Art direction: SNES-era UI

The user wants the UI to look SNES-era, in the spirit of Seiken Densetsu 3 (Trials of Mana): pixel
art, framed windows with bevelled borders and gradient fills, pixel fonts, small animated cursors and
icons, chunky HP/MP bars, menu sounds. It fits our pixel sprites. We take the era's style only and
draw all art and UI ourselves; no assets, characters, logos or exact layouts from that game.

- One UI theme (window frame, fonts, colours, cursor, sounds) used by both the DM and the player
  view.
- How the art gets made: the ChatGPT pixel-art workflow from ClaudeVsDemonKing,
  `C:\Users\Chris\RiderProjects\ClaudeVsDemonKing\share\pixel-art-pipeline\README.md`. Grid templates
  go to ChatGPT, scripts extract crisp pixels, and everything shares one palette. That project's
  `share\backpack-ui` shows UI elements made this way: 9-slice panels, 1x/4x, no baked-in text.
- The BG3 layout and flow stay (action bar, turn strip, dialogue options); the SNES look is their
  skin.
- Readability first: pixel fonts at sizes that stay sharp (integer scaling), plus a "plain font"
  option for long text and for accessibility.
- Ask the user whether a ring menu (radial item/action menu around the character) is wanted, for
  example as an alternative action picker on phones.

## BG3 feel checklist

- Action bar with action / bonus / movement economy and greyed-out spent actions.
- A "Creative action" button with its charges per fight (default 2), ruled by the DM.
- Movement range and a path with feet cost on hover.
- AoE template preview before casting.
- Hit chance or advantage shown before you commit.
- Turn portraits with HP.
- Reactions as prompts: opportunity attack, Shield.
- Dialogue with options and skill checks (already built), shown cinematically.
- Sprites that walk, attack and die; damage numbers.
- Downed creatures greyed out, without a side ring.
- A combat log.

## Milestones

1. **Shared table (aimed at the next real session):**
   - Server plus WebSocket state.
   - DM and player views; join with link and password.
   - Map image with grid; tokens with sprites; walking (drag and WASD) synced.
   - Narration and bubbles; party sheets (minimal 5e); DM dice.
   - Port the bakery party, NPCs, sprites and the bakery/cellar maps by hand.
2. **Combat:**
   - Rules engine ported.
   - Turn strip and tracker; hotbar; automatic judging plus the queue; HP / conditions; death saves;
     monster turns.
3. **AI DM:**
   - Remote MCP endpoint plus the "Connect your AI" page and prompt; roles.
   - Event loop; dialogue; voice; log and undo.
4. **DM comfort:**
   - NPC library and stat blocks in the sidebar; fog; scenes.
   - Map Generator; grid auto-detect; notes; AI prep help.
5. **Polish:** reactions, AoE previews everywhere, sound, phone pass, performance budget for big maps.

## Open questions

- 2D pixel sprites (what we have) vs 3D later. The plan assumes 2D pixel art, with Three.js only if
  we change direction.
- A small hosted server later? (Start: the DM's PC plus a tunnel.)

## Reddit findings (agent-reach, 2026-11-22)

Method: 21 threads read in full, post and comments (logged in, `agent-reach reddit read`), plus 17
searches. An earlier pass used search snippets only; corrections to it are marked **(changed)**.
One source post (the r/dndbeyond "31 features" list) has since been removed, so its quotes about
stat block plus tracker can't be checked.

**1. DM layout and workflow**
- Clicks, layers and fiddly dialogs: "doing a lot of stuff in Foundry takes way too many clicks";
  text edits need "a giant pop up dialog". Pop-outs to a second monitor are wanted, and a reply says
  they become core in Foundry v14. Damage should auto-apply given "an easy undo button or notification"
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1qb22yq/what_features_do_you_love_hate_or_wish_existed/)).
- One workspace: a DM with PDFs and tabs open kept saying "hold on, need to find that tab". Liked
  fixes: a HUD of the selected token at the bottom, a GM-screen tab docked at the side
  ([r/VTT](https://www.reddit.com/r/VTT/comments/1lwic85/tools_for_streamlining_the_gm_experience_during_a/)).
  DMs want to roll attacks straight from the stat block, "with the math done automatically", in the open
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1eifszn/rollable_monster_stat_block_w_initiative_tracker/)).
- Staging: Owlbear users fake it with a separate prep room. One DM wants to send players to "a
  black Role play screen" while removing tokens, to keep the immersion
  ([r/OwlbearRodeo](https://www.reddit.com/r/OwlbearRodeo/comments/1c6ikev/is_it_possible_to_change_the_scene_behind_my/)).
  The DM-map-under-player-map module exists (gm-bg, now Scenery); others use GM-only tiles and pinned
  GM notes on the map ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/hx3ue7/dm_map_vs_player_map/)).
- Encounter reveal **(changed)**: commenters advise against hidden-layer staging. Leave monsters on the
  normal layer, because fog already hides enemy tokens; roll initiative in two groups; "if you delete a
  token, it is automatically deleted off the initiative order"
  ([r/Roll20](https://www.reddit.com/r/Roll20/comments/1fbmww8/streamlining_combat_on_free_roll20/)).
- Grid, confirmed and more concrete: the 3x3 grid scaler; image size = squares x 100; use the map's
  known DPI ("72, 100, 140, and 280 are common"); or set the grid opacity to zero when it won't line up.
  "Official maps are consistently uneven in their grid spacing"; hexes don't fix skewed PDF maps
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1iqw033/grid_killing_me/)).

**2. Live-play pain**
- **(changed)** The "overwhelmed" DM thread's comments mostly say: go analogue, condense stat blocks,
  "Do not ever use character sheets for NPCs", one place for initiative, HP and conditions
  ([r/DMAcademy](https://www.reddit.com/r/DMAcademy/comments/lv8mf2/managing_all_your_sources_in_front_of_you_when/)).
  Paper wins because tools are slow and "if one number is off the whole tool feels like it's useless".
  Concentration is the condition DMs forget; few enemy types keep combat fast
  ([r/DMAcademy](https://www.reddit.com/r/DMAcademy/comments/1084v7k/whats_your_preferred_method_of_tracking_combat/)).
- Over-automation is a complaint too: token sliding adds "an extra 0.5 to 5 seconds on every movement";
  Owlbear "gets out of my way"
  ([r/rpg](https://www.reddit.com/r/rpg/comments/1qobj1l/which_vtt_do_you_prefer_and_why/)).
- Phones **(changed)**: most replies say "tell them no" or play theatre of the mind. What worked: phones
  show only the sheet (the Sheet Only module), the map on a shared screen; the paid add-on lets
  phones move tokens and target. Touch VTT "isn't great"; big maps show phones a black screen; the OP's
  phones are low-end
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1nvu91g/how_do_you_handle_vtt_when_most_players_only_have/)).
  Another asks for a phone page for "simple commands, like moving their token"
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1qb22yq/what_features_do_you_love_hate_or_wish_existed/)).

**3. BG3-style features**
- "BG3 doesn't simplify so much as it *automates*"; "the computer just handles some of the work"
  ([r/DnD](https://www.reddit.com/r/DnD/comments/199cwql/is_there_a_way_to_run_dnd_like_baldurs_gate_3/)).
- BG3 HUD comments are uniformly positive. Action tracking is automatic, but you can also grey out a
  type by hand with a right click. Targeting was left to MidiQoL; the author now plans to add it
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1km4wcj/bg3_inspired_hud_looking_for_a_pf2e_ui_developer/)).
  The Argon (Solasta-style) HUD splits action, bonus and reaction; "first time players really liked it"
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1vbzlsl/dd_5e_hud_module_to_track_actions_bonus_actions/)).
- Sigil comments add: "THE most important thing for a VTT is ease and accessibility"; one Mac user
  locks out the whole group; "If you're going to make it look like a video game, don't half ass it"
  ([r/dndnext](https://www.reddit.com/r/dndnext/comments/1j9kwzy/damning_review_of_the_new_wizards_3d_virtual/)).

**4. AI DM**
- Friends & Fables, more failures: turn order scrambled, a creature given extra attacks and "tripled
  damage"; a user "used all my tokens for the day arguing with it". Fans say "you gotta Co DM with
  him" and keep a manual context diary
  ([1](https://www.reddit.com/r/friendsandfables/comments/1ucwcpi/the_ai_gm_is_atrocious_is_it_like_this_on_every/),
  [2](https://www.reddit.com/r/friendsandfables/comments/1tpglhy/the_more_i_play_the_more_i_hate_this/)).
- llm-dungeon detail: a checked action "first locks its difficulty and possible outcomes", the app
  rolls, the model narrates that result. Context = eight recent summaries + latest narration +
  authoritative state. Top reply: "Definitely can't have the llm writing to the database."
  ([r/VibeCodeDevs](https://www.reddit.com/r/VibeCodeDevs/comments/1v176cl/i_created_a_persistent_llm_dungeon_master_for/)).
- r/DungeonMasters: the objection is "a moral one, not a usefulness one" (corporations, energy). Live AI is
  "too slow for the pace of a good game". Accepted uses: session recaps, quick stats for an unplanned
  NPC, both only with table consent
  ([link](https://www.reddit.com/r/DungeonMasters/comments/1tmfe3a/using_ai_as_a_dungeon_master/)).
- AI-tag thread **(changed)**: comments are split, not uniformly hostile. Many want disclosure of *how*
  AI was used; "let's separate 'AI Art' and 'AI Code'"; Foundry has an opt-in "Zero-AI use" tag. The
  sharpest dislike: paid subscriptions for "clearly AI coded stuff"
  ([r/FoundryVTT](https://www.reddit.com/r/FoundryVTT/comments/1whziuu/can_we_get_some_transparency_on_this_sub_please/)).

**5. Player screen** (snippet findings, not re-read): combat actions first, sheet as reference;
shared visible dice and a roll log; handouts must pop up, not sit in a tab.

**Changes to the plan**
- **Layout (confirmed):** fixed right sidebar plus split view (stat block and tracker together) and
  pop-out tabs. Add a bottom HUD for the selected token, and inline edits instead of dialogs.
- **Stat blocks:** every attack and save is a click-to-roll button with the maths applied and an open or
  secret toggle. NPCs use stat blocks, never full PC sheets.
- **Scenes:** staged scene while players see the live one; DM-only map image; GM-only notes pinned on
  the map. New: a "curtain" (black or art screen with a caption) to hide the map during changes.
- **Encounter reveal (changed):** monsters stay on the map under fog, no separate layer. One click
  reveals a group, adds it to the tracker and rolls group initiative. Deleting a token removes its turn.
- **Grid:** 3x3 drag or "N x M squares", plus a DPI preset (72/100/140/280); warn on non-square
  cells; grid opacity can go to zero.
- **Combat:** condition durations; initiative editable; grouped, numbered monsters; a prominent
  concentration marker. Auto-apply damage, always with an undo and a log line.
- **Movement:** walk animation stays, but fast (capped near 0.3 s) and skippable; the DM can turn it off.
- **Player view / phone (refined):** the phone default is sheet plus action bar plus targeting
  plus tap-to-move, with the map optional; a shared screen or tablet shows the full map. Cap texture size
  on phones (no black map). "Your turn" alert stays.
- **BG3 checklist:** target before resolving; spent actions auto-greyed with manual override; HUD
  collapsible; separate reaction slot; stay 2D and in the browser (runs on any OS).
- **AI design:** engine owns state, dice, turn order and monster stats; the AI proposes, the engine
  validates. Lock DC and outcomes before the roll. Keep the PC-voice, secrets, pacing and ruleset rules,
  and the bounded memory (recent summaries + current state). Corrections from the DM are free and
  immediate (fix the state directly, no arguing with the model). Watch AI latency per turn.
- **AI stance (refined):** AI optional and off by default with a human DM; actions labelled. An
  in-app note on how AI is used, separate for art and code. A no-generative-art mode (Map Generator
  hidden, generated assets marked). No AI features behind a subscription.
