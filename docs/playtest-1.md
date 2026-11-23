# Playtest 1: "Road to the Demon King"

A party of four level-1 noobs on their way to defeat the demon king, played end to end on a throwaway
server (port 18400, fresh seed) on 2026-11-23: DM screen + 4 player browsers (Playwright, Chrome 1440x900)
and the AI DM side through `tools/ai.ts` (MCP). Each finding: severity (**blocker** / **bug** / **rough** /
**idea**), steps, expected, area. **Fixed** entries name the commit.

Party: Alice = Brienna Oakheart (human Fighter, Folk Hero, point buy), Bram = Elowen Starwhisper (high elf
Wizard, Sage, standard array), Cass = Pip Underbough (lightfoot halfling Rogue, Criminal, rolled 4d6), Dorn =
Thorin Ashbrew (hill dwarf Cleric, Life, Acolyte, standard array). Played: lobby -> creation -> tavern town
(talk, quest, handout, shop) -> dark cellar fight (one PC died) -> rest -> levels 2 and 3 -> the Herald ->
End session recap. No blockers: everything on the list could be played end to end.

## Top open issues

1. **Fights in the dark are unfair and invisible** (bug, fixed: server/sight.ts; the CR/XP budget idea is still open): monsters in fog/darkness shoot with advantage,
   players can't see or click them until the DM reveals the fog; no warning for the AI DM. Near-TPK.
2. **Monster AI**: casters never get to cast (dash into melee out of spell range), the boss stood still
   casting its weakest cantrip; no multiattack; stat block "plus X damage" riders are dropped.
3. **Scene switch leaves the party behind** and Map Creator "Suggest walls" walls in a whole tavern (walls
   block sight -> black blobs for players).
4. **Fractional token positions** (fixed 9cab467) after walk-into-range (8.04, 8.68), "walks (19 ft)" in menus.
5. **Narration banner** clips its last line and covers the turn plaque; the "Trade" reopen button overlaps
   the turn plaque (both fixed f134b51) and follows the party into dungeons (still open).
6. **Class tooltip in character creation** covers the picks it describes (fixed b145fec).
7. Creation polish for noobs: no sprite by default, 9 / -1 scores before the ability step, preset
   background/subclass, expertise before skills.

## Fixed during the playtest

| Commit | What |
|---|---|
| c6fa959 | `monster_turn` ended the turn while a player's Shield prompt was open, which declined it: the wizard never got to answer. The turn now waits (`waiting: 'reaction'`). |
| 5a52678 | Clicking the lit Shield slot during "Cast Shield?" cast a second, useless Shield (the hit still landed); it now answers the prompt. OA prompt button said "Cast it" (now "Attack"; features "Use it"). |
| 4375bf1 | A dead PC stood back up from any heal (or became "down" from damage); "stable" stayed after healing. |
| a159ec9 | German action bar: tabs wrapped and the 10th slot column was cut off (bar width capped at half the screen). |
| badb62d | MCP `complete_objective objective=1` (number) was rejected though documented. |
| 0c7e63c | Character creation: "a martial weapon (and a shield)" gave the fighter no melee attack at all; generic weapon lines now become a real weapon (longsword, spear, two handaxes). A Folk Hero's picked smith's tools showed as "Artisan's tools" in the bag. |
| 92ec457 | Stat block import: abilities on one line + "Challenge 1/2" gave CHA 1 (-5): the fallback regex read "**Cha**llenge 1" as CHA. |

## Setup, campaigns, lobby

- **rough** - New campaign starts with **Players may create characters** off. An empty campaign has no PCs,
  so players who join land on a pick screen with only... nothing until the DM finds the setting. Expected:
  on by default for a new empty campaign (or the DM gets a hint "no PCs yet: let players create?").
  Area: `server/campaigns.ts` create.
- **rough** - AI role is **Off** in a new campaign/server and `tools/ai.ts` only answers "AI is switched off
  by the DM". Fine as a default, but the message could say where to switch it (DM > ai > AI role).
- **rough** - DM top bar says "Online: Alice, Bram, Cass, Dorn" while all four still wait in the lobby.
  Expected: waiting players listed apart ("4 waiting"). `look_at_table` also says "Players without a PC:
  Alice, Bram, Cass, Dorn" for players not let in yet.
- **rough** - Needs attention shows a join as "Alice: join" and again "Alice" on the next line (the
  text is the name). The popup shows only the first join (Alice), the other three only in the queue.
- **rough** - The MCP `approve_player` tool's argument is `player`, the obvious guess `name` fails with a
  raw zod validation error. The loose `pick` matching could accept `name` too, or the error could list the
  arguments.
- **rough** - DM side panel tabs mix case: "npcs scenes party notes ... ai settings campaigns" lower case,
  "Handouts", "Trade" capitalised. Narrow panel (370 px): "AI role" label wraps onto two lines, the MCP
  link breaks mid-URL, campaign names wrap to three lines next to four buttons.
- **rough** - Settings: the volume sliders are the browser's default smooth blue range inputs, the only
  non-pixel controls on the screen.

## Character creation

- **bug (fixed 0c7e63c)** - Fighter equipment "A martial weapon and a shield": the sheet had only Light
  Crossbow as an attack, the bag held a literal "Martial weapon".
- **bug (fixed 0c7e63c)** - Folk Hero with smith's tools picked: bag says "Artisan's tools".
- **rough** - Before the Abilities step every score shows 9 / -1 (base 8 + race), so the live sheet on the
  right looks broken for three steps. Expected: a neutral "-" or the class's suggested array until step 4.
- **rough** - The background is preset to Acolyte from the start: on the Class step the sheet already
  shows Insight/Religion and "Shelter of the Faithful", and the footer says "Still to choose: Pick 2:
  languages" (the Acolyte's), which confuses on the Class step.
- **rough** - Human: an empty "TRAITS" box (humans have none). Hide it when empty.
- **rough** - Appearance: map sprite and portrait default to "-" (none) and the builder says "Ready." A noob
  who clicks through gets a PC with initials on the map. Expected: a sprite preselected (by race/class) or
  "Still to choose: a map sprite".
- **idea** - Point buy / array: a "Suggested for Fighter" button (STR/CON first) for new players; a short
  line what each ability does for the chosen class. The big empty area under the six boxes has room.
- **idea** - Generic weapons ("a martial weapon", "a simple weapon") deserve a weapon picker in the
  Equipment row (now fixed defaults).
- **bug** - German action bar: the five tabs don't fit ("Reaktionen" wraps to a second row) and the 10th
  slot column is cut off at the right edge (1440x900). English fits. Area: `player/bar.tsx` / theme.css
  bar tabs; give the tabs a smaller font / icon-only tabs, or let the grid size from the bar width.
- **bug (fixed b145fec: list tips open over the live sheet)** - Class tooltip (the new hover card on the class list, `create/tips.tsx`) opens over the class
  details and stays while the mouse rests on the list: it covers the skill/expertise chips, so clicks
  land on the tooltip. Expected: the card beside the list (or gone on click).
- **rough** - Rogue: the Expertise chips come before the Skills chips on the same page, so a new player
  is asked for expertise in skills they haven't picked yet (all greyed out). Put Skills first.
- **rough** - Rogue + Criminal: Thieves' tools come twice (class and background); the PHB lets you pick
  another tool instead, the builder just merges them.
- **rough** - Roll 4d6: before rolling, the sheet preview shows DEX 2 (-4), HP 3/3, AC 7. After rolling
  the 3D dice show the six totals with "= 73" (a sum of ability scores means nothing); the log line said
  "Cass rolled Cass rolls ability scores ..." (name twice). Dropdowns list each rolled value once (9, 12,
  13 for 9/12/13/13/13/13) though 13 can be used four times: confusing but it works.
- **rough** - Cleric: subclass preselected (Knowledge Domain) and the wizard's Arcane Recovery text says
  "up to 1 levels". "Sleight Of Hand", "Toll The Dead", "Shield Of Faith" (title case of small words) in
  chips and hotbars.
- **rough** - Spell picker: the labels under the icons run into each other ("Poison SprayPrestidigitation
  Ray of Frost"); the spell tooltip covers the live sheet. Many spells still have the red-book placeholder.
- **rough** - Dropdown select of the elf's High Elf cantrip offers Light, and the wizard cantrip list then
  offers Light again (a duplicate pick is possible).
- **idea** - Small races (halfling, gnome) have no small sprites; Pip the halfling is human-sized.

## Town (Map Creator, NPCs, talk, quest, handout, shop, emotes)

- **bug** - Activating a new scene leaves the party behind: the four PCs stayed on "Start", the new
  tavern was empty for the players and `list_npcs` said "PCs not on the map". The AI can `place_token
  charId=...` each, the human DM has to drag four PCs from the party list. Expected: "bring the party"
  (default on) when switching scenes, placed at a start square or the scene's middle.
- **bug** - Map Creator **Suggest walls** marks tables, chairs and the bar as walls (59 squares in a
  tavern). Walls block sight, so the players saw big black shadow blobs all over a bright tavern. A noob
  DM accepts the suggestion. Expected: suggestions only along the picture's border / long dark lines, or
  suggested walls off by default with a warning that walls block sight.
- **bug (fixed f134b51: the banner goes under the top HUD)** - Narration banner: three lines don't fit; the last word is cut off ("...already here." shows
  "here" half hidden) and the banner sits on top of the player's name/HP plaque.
- **rough** - Player camera: the party stood at the tavern door (bottom rows) and was hidden behind the
  action bar the whole time; nothing frames your own token above the bar.
- **rough** - Map Creator: the scene name defaults to the file name with its hash ("2 Guild Hall
  0d2dbcdf"); the editor sits inside the map panel, the Create button is below the fold (scroll). The
  picture preview is small (390 px) for lining up a grid.
- **rough** - Speech bubbles: small light-grey text on white, hard to read; they stay up long after the
  conversation (still there after `talk_end` and a page reload).
- **rough** - Talk panel covers the bar's tabs; after a skill option the toast shows "Persuasion (DC 12):
  14" without success/failure (the log says "success"); while the AI thinks, the panel shows only the old
  line and "Or say it in your own words" (a "Marta is thinking..." line would help).
- **rough** - Handout + shop opened at the same time stack as two modals; the handout pops again on
  every fresh browser (seen-state is per browser, fine) and must be closed before the shop can be used.
- **rough** - Trade: when too poor, "Afterwards 0 gp" (clamped) instead of "-30 gp"; the button says
  "Not enough gold" (good).
- **rough** - Inventory drawer: half the screen tall but the bag uses only the top third; it covers the
  left half of the action bar. Studded leather and leather armor share one icon.
- **rough** - German: "Emote" button and the emote wheel title untranslated; the sheet shows "Hill Dwarf
  Cleric 1 (Life Domain)" in English (stored class text).
- **rough** - Volume / voice pitch sliders are default blue browser sliders (sheet Voice row, settings).
- **ok** - Map Creator grid auto-fit (100 px, 24x18) was right first time. Conversation with options and a
  skill check, quest + "New quest" toast + journal, handout parchment, buying, AC 13 -> 14 after equipping
  studded leather from the bag's right-click menu, emote wheel: all worked.

## AI DM (MCP) side

- **rough** - Argument names are easy to get wrong and unknown arguments are silently dropped:
  `place_token name=Brienna` -> "Give libraryId or charId"; `give_gold gold=60` -> "Give to and amount"
  (the description talks about "Gold in gp"); `approve_player name=` -> raw zod error. Idea: reject unknown
  argument names with the list of valid ones, and accept `name` where an id or name is wanted.
- **rough** - `hotbar` for an NPC outside a fight says "Ashen Cultist (their turn)".
- **rough** - `create_npc` answers "Created Ashen Cultist ... 1 attacks" without mentioning the imported
  spellcasting (it did import: slots, 6 spells). Multiattack is only a note (known gap: no multiattack).
- **rough** - `look_at_table` lists "Active quests" from the log line "New quest: ... (AI)" style text.

## Dungeon: dark scene, vision, fog, the goblin fight

Setup by MCP: `create_scene` (rat cellar map, 24x18), `set_walls`, `set_light dark` + one lantern,
`set_fog all=hide` + the entrance revealed, 2 goblins + 3 kobolds (stat block import) + the cultist caster.
Brienna carries a torch, Elowen (elf) and Thorin (dwarf) have darkvision, Pip and Brienna don't.

- **bug (fixed c6fa959)** - `monster_turn` (MCP default `next=true`) ended the monster's turn right after
  "Elowen may react with Shield", and ending a turn declines open reactions: Bram never saw the prompt and
  the wizard went down in round 1. Now the turn stays open (`waiting: 'reaction'`) until the player
  answers; the AI then calls `next_turn`. Verified live: the "Cast Shield?" box appeared, Shield made the
  next shot miss (AC 20).
- **bug (fixed 5a52678)** - While "Cast Shield?" is up, the Shield slot on the bar is lit; clicking it cast a
  second Shield that did not answer the prompt (slot + reaction gone, the hit still landed). The slot now
  answers the prompt. The opportunity-attack prompt's button said "Cast it" (now "Attack"; class feature
  reactions say "Use it").
- **bug (fixed 4375bf1)** - Pip died (3 failed saves); any later heal or damage ran `markDown`, which
  dropped "dead" (a heal stood him up, damage made him "down" again). The dead now stay dead unless the DM
  sets HP (or Revivify). Elowen, stabilized and healed to 1 HP, also kept "stable".
- **bug (fixed: AI warning, server/sight.ts)** - Encounter balance / darkness: goblins and kobolds with darkvision shot from the dark with
  advantage ("unseen") every turn while three PCs couldn't see them; Elowen was down before her first turn,
  then Pip and Thorin; one PC died. The AI DM gets no warning. Ideas: `start_combat` could warn "3 enemies
  see the party, the party sees none" and suggest lights; `look_at_table` could show who sees whom; a
  CR/XP budget line for the party ("deadly for 4 level-1 PCs").
- **bug (fixed: fog follows sight, attackers give their square away)** - Fog of war hid the monsters from the players' map but not from the fight: the monsters
  attacked out of the fog, the players could not click them (not shown) until the DM revealed it. A fog that
  lifts where the party sees (HANDOFF next step 3) would fix it; at least `start_combat` should reveal the
  squares of the creatures in the fight.
- **bug (fixed: players' vision is zeroed under fog)** - Darkvision shows fogged squares in grey (Elowen saw squares beyond the revealed rectangle);
  the README says fogged squares are black for players.
- **bug** - The caster AI ("spells first, casters first") never cast: out of spell range on turn 1 it
  dashed 85 ft into melee next to the party (known gap: no walking into spell range), then died. Multiattack
  of the cultist is ignored (known gap).
- **bug (fixed 9cab467: walks into range end on a square, saves are rounded on load)** - Fractional positions: after walk-into-range Brienna stood at (8.04, 8.68), then (16.03, 8.84);
  `look_at_table` prints those, the token menu says "walks (19 ft)" for an adjacent kobold. Expected: walks
  end on a square in a fight (5e) or the AI text rounds.
- **rough (overlap fixed f134b51: the button sits under the plaque; shops per scene still open)** - Players see the initiative strip only with the creatures they see (good) but the "Trade:
  Fennick's Curiosities" reopen button sits on top of the turn plaque in the dungeon; shops aren't tied to
  a scene, so it followed the party into the cellar until the AI closes it.
- **rough** - Downed: the screen goes completely black (a downed PC sees nothing), "Roll death save" stays
  enabled after rolling ("Already rolled this turn" toast) and the turn doesn't end by itself; Gambit is
  offered while unconscious. Idea: auto-end the turn after the death save, show the map dimmed.
- **rough** - Out of combat a downed, unstable PC (Thorin) stays at 0 HP forever; nobody rolls death saves
  and nothing reminds the DM.
- **rough** - A potion is "self" only: Brienna couldn't pour hers into the downed wizard (5e allows it as
  an action). Idea: potion targets self or an adjacent ally.
- **rough** - Log lines: "Brienna Oakheart: Brienna Oakheart lashes out at Goblin 2 (opportunity attack)"
  (name twice); "casts Magic Missile: Goblin 2, Ashen Cultist 2 4 force" (reads like Goblin 2 = 2 damage).
- **rough** - Aim tooltip ("Sacred Flame: Goblin / Goblin: DEX save DC 13") is small white text without a
  backing panel, hard to read on the bright map.
- **rough** - The Look card (click a token) opens under the Dice / Draw / Emote buttons, which draw on top
  of it.
- **rough** - Numbering keeps counting removed copies: the first cultist was removed, the next placed one is
  "Ashen Cultist 2".
- **rough** - Tokens of the party start stacked on two squares; the 2-square-tall sprites overlap so you
  can't tell who is where (Elowen's downed puff hides behind Thorin).
- **rough** - Escape in the loot window closed it and opened the Options menu in the same key press.
- **rough** - Goblins never used Nimble Escape (bonus Disengage) and walked into Brienna's opportunity
  attack.
- **bug (fixed badb62d)** - `complete_objective objective=1` failed with a validation error although the
  description says "objective by number".
- **ok** - Vision and light look great (torch glow, greyscale darkvision, memory of explored squares), the
  initiative numbers over heads, the DM bar following monster turns, Sneak Attack (crit 13 + "Sneak
  Attack"), Dueling, walk-into-range from the bar and from the token right-click menu ("walks"), the
  opportunity attack prompt and roll, Magic Missile dart stacking (2/3 counter), Healing Word, Second Wind,
  death saves and stabilizing, the loot window (Take all), quest journal update.

## Rest, level up to 2 and 3

`rest kind=long` (MCP), then `grantLevel n=2` per PC through `act` (no MCP tool for it yet); each player
levelled twice in the browser: Fighter 2 (Action Surge) / 3 Battle Master (Trip Attack, Riposte, Precision
Attack, Student of War), Wizard 2 School of Evocation (+2 spells) / 3 (Scorching Ray, Misty Step, prepared
list), Rogue 2 (Cunning Action) / 3 Thief (Fast Hands), Cleric 2 (Channel Divinity: Turn Undead, Preserve
Life) / 3 (2nd-level spells, Spiritual Weapon + Lesser Restoration always prepared). All worked.

- **rough** - No MCP tool for `grantLevel`; through `act` the name is not resolved (`char` must be the id)
  and an unknown name is refused with "Only player characters level up", which sent me looking in the
  wrong place. Idea: a `grant_level char=<name> n=` tool (HANDOFF lists it as missing).
- **rough** - The "Level up ready" button is a small plain button in the top-left corner; in BG3 it is the
  big glowing thing. A first-time player can miss it (the handout popup covered the screen as well).
- **rough** - Level-up screens are correct but bare: two thirds empty, no portrait / sheet preview (the
  creation screen has a live sheet on the right). "Level 1 -> 2" (ASCII arrow) next to "13 → 22".
- **rough** - Student of War offers smith's tools to a fighter who already has them; the summary lists the
  maneuvers twice ("Combat Superiority: Trip Attack, ..." and "+ Trip Attack" lines).
- **rough** - "Ready." while a prepared list is not full (cleric 4/5): fine to allow, but say "1 more spell
  can be prepared".
- **rough** - Battle Master: each maneuver shows "4/4" on its own slot; the shared pool would read better
  once (superiority dice gems like spell slots). "Brienna readies Trip Attack" was logged on three turns in a
  row while no attack landed (the readied maneuver should show on the bar/portrait).

## Mini-boss: "Herald of the Demon King" (shrine scene, 3 skeletons)

Herald from a stat block (undead, Multiattack, Innate Spellcasting at will chill touch, 2/day hold person
+ inflict wounds), skeletons from the MM block; `create_scene` with the bakery map, dim light.

- **bug** - Stat block import dropped the damage rider: "Hit: 7 (1d8 + 3) slashing damage plus 3 (1d6)
  necrotic damage" became only "1d8+3 slashing". Many MM monsters have "plus ..." riders. Area:
  `shared/statblock.ts` attack parsing (and `Attack.damage` holds one type only).
- **bug** - Boss AI was passive: the Herald stood 13 squares away and cast Chill Touch (2-3 damage) every
  turn; it never used Hold Person ("control early"), Inflict Wounds, Multiattack or moved. Skeletons stood
  and shot too. The fight ended in round 3 with a critical Guiding Bolt. Expected for a boss: close in,
  control the strongest PC, use its daily spells; idea: tactics keyword "boss" = aggressive + daily spells
  first.
- **rough** - Turn Undead from 50 ft: "presents the holy symbol, but no undead answer" (correct, the range
  is 30 ft) but the bar gave no range hint before using the only Channel Divinity charge. Idea: show the
  30 ft radius and the undead inside it while hovering, refuse (or warn) when none are in range.
- **rough** - Clicking an out-of-reach enemy with Longsword (walk-into-range further than the speed)
  silently opened the Look card instead of attacking; the reason ("too far: 45 ft, you have 30") belongs
  in a toast.
- **ok** - Action Surge, Scorching Ray (3 rays on 3 targets), Guiding Bolt's "Cast at which level?"
  popover (Level 1, 4 left / Level 2, 1 left / Cancel), Spiritual Weapon, Magic Missile, Cunning Action
  Hide + advantage from hiding, Turn Undead's range rule, barks (taunt/hurt/death).

## End of session

DM: Journal > Recap > **End session** -> "The AI is writing the recap..." and request `r-1` in
`look_at_table` with the exact steps -> `read_log` (222 lines) -> `journal_entry kind=recap request=r-1`;
the players' Recap tab shows it. Smooth.

- **idea** - `read_log` returned all 222 lines raw (joins, rolls, every damage line). For long sessions a
  condensed mode (narration, speech, quest changes, deaths, level-ups) would save the AI a lot of tokens.

## Ideas (bigger, not started)

- **Noob onboarding:** a "suggested build" button per class in creation (abilities, skills, spells), a
  first-fight tutorial overlay (what the tabs and gems mean, End turn), auto-end-turn after a death save.
- **Encounter helper for the AI DM:** XP/CR budget against the party ("deadly for 4 level-1 PCs"), and a
  warning when enemies see the party but the party sees none of them; the AI tried a "fun" first fight and
  nearly TPK'd.
- **Fog that follows sight** (HANDOFF next step) and `start_combat` revealing fighting creatures.
- **Weapon picker** in creation for "a martial weapon" (fixed defaults now).
- **MCP argument checks:** reject unknown argument names with the list of valid ones, accept `name`
  wherever an id or name is meant (`place_token`, `act` args).
- **Party camera:** keep the own token above the action bar; "bring the party" on scene change.
- **Boss tactics** and creatures walking into spell range; multiattack; "plus X damage" riders.
- **Potions for others**, death saves outside combat (a reminder for the DM), dying PCs see the map dimmed.
- **Small sprites** for halflings/gnomes; chest sprite for loot piles (initials now).

## Also fixed

- README listed the Emote and Voices bullets twice (removed the copy).
