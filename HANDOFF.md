# Handoff: Verge

The current state, for whoever works on it next. Describe how things are now (history is in git);
edit the section a change belongs to.

## 1. What this is

Our own web VTT replacing the Mithos setup (`C:\Users\Chris\RiderProjects\MithosPlayerBridge`, which stays
as the porting reference). Plan and settled decisions: `docs/plan.md`. Milestone 1 = shared table + AI +
combat, aimed at the next real session of "Guild of Last Resort" (the user plays Wen; the AI plays the
other PCs and runs the table).

## 2. How it fits together

- **The engine owns the game.** Every change is an action through `table.act(actor, action)`
  (`server/table.ts`): clients over the websocket, the DM, and the AI over MCP all call the same handlers.
  A handler validates, then changes state; returning a string refuses. Refused or crashing actions are
  rolled back (state is snapshotted as JSON first); rules handlers also buffer their events until they
  succeed. DM/AI actions get an undo step (`NO_UNDO` lists the frequent harmless ones).
- **State** (`shared/types.ts`): scenes (map image + grid in squares, tokens), characters (PCs and every
  placed NPC copy, each with its own sheet/HP), NPC library, players, combat (order, turn, economy per
  character, tactics), log, queue, talk. Positions are grid cells: 5 ft squares, or 1 ft cells on fine
  scenes (see Fine grid).
- **Clients** get `viewFor(state, who)` (`server/view.ts`) on every change (whole filtered state,
  coalesced per tick) and animation events filtered by `eventFor`. Players never get: hidden or fogged NPC
  tokens or events about them, NPC stats except name/looks/AC/HP %, DM notes, memories, secrets, the library, secret
  rolls, combat tactics.
- **Fight replay** (`server/replay.ts`, `shared/replay.ts`, `client/src/replay/Replay.tsx`): `table.act` records a
  step (`FightFrame`: tokens with x/y/facing/HP/conditions and `see` = which players saw them, round, turn token,
  the step's log lines) after every action, plus `recordStep` in combat.ts `advance` (how a turn ended) and
  `startTurn`; unchanged steps are skipped. `beginFight` when `combat` appears, `finishFight` when it goes
  (end fog packed, `end` set). `GameState.fights` (saved, undone with the state): last 3 fights, 300 steps each,
  500 over all. Views carry only `fightList`; the steps come on request over the websocket (`{t:'fight'}` ->
  `res`, net.ts `getFight`, not an action) through `view.ts fightFor` (players: tokens they saw, no secret lines,
  NPC HP by the enemyHp rule, cast of seen creatures only, empty steps dropped). The client hands MapView
  `replayState(live, fight, i)` instead of the live state (same renderer: tokens walk between steps, `stepEvents`
  pops the hits) with `noSend` and its own event source. Player: "Watch the fight again" in the HUD (put away in
  localStorage `verge.replaySeen`) and the menu; DM: Past fights in the initiative panel. Shortcuts: no spell
  areas, drawings or sight limits in the replay; per-player sight only for players seated at the time.
- **Rules** (`server/rules/`, contract in `shared/rules-api.ts`): automatic judging (attack vs AC, saves,
  damage applied), spells and slots, action economy, initiative, death saves, rests, creative charges +
  `rule`, `monsterTurn` from tactics keywords (in a fight only for the creature whose turn it is), dialogue. `advance` returns undefined
  when nobody can take a turn (`nextTurn` refuses `err.nobodyToAct`). `moveSpeed` (shared/spells.ts: speedOf, doubled by Dash)
  is the move budget on the server and what the clients show. `placeToken` with a `charId` already on the map moves that token
  (same id: its order entry and turn stay). `markDown` (table.ts): the dead stay dead on heals/damage; only the DM's `setHp` or Revivify revives. `shared/hotbar.ts` `hotbarOf()` builds the action
  bar on both sides; `shared/spells.ts` holds spell/weapon/class data. Melee weapons on the bar are melee
  only; `act:throw` carries `options` (`throwablesOf`: thrown weapons, inventory flasks/torch/rock, "nearby")
  and `use` takes `item` (id or loose name; consumables are used up, thrown weapons land as a pile, see Equipment
  rules); the bar opens a "Throw what?" menu, `useAim` passes `item` through.
- **Classes** (guide and per-class checklist: `docs/classes.md`): the 12 PHB classes and the Artificer (TCE) as data in
  `shared/classes/<id>.ts` (`ClassDef`: hit die, saves, proficiencies, equipment, spellcasting tables,
  subclasses, features with uses/rest/choices, own en/de texts spread into the dictionaries) and behaviour
  in `server/rules/classes/<id>.ts` through hooks (`server/rules/classes.ts`: use, attack, hit, roll,
  damaged, turnStart/End, rest; reactions via `offerReaction` -> `Character.ask`, the same prompt as
  Shield); the engine knows no class. `statsOf` derives class, subclass,
  proficiency, casting and slots from it; `Sheet.classId/subclass/choices/profs/hitDiceUsed/prepared`;
  old sheets are migrated on load (`server/store.ts migrate`). Tests: `tests/classes/` with `helper.ts`.
  Battle QA scenarios across classes and races: `tests/classes/bqa-classes.test.ts`; `bqa-fuzz.test.ts` uses every
  enabled feature entry of every class / subclass at 1, 3, 5, 12. Class resistances halve through `resist(x)` (they
  don't stack with each other or the sheet's); out-of-fight features carry `peace` (greyed on the bar in a fight).
  Racial traits in `server/rules/races.ts`: Gnome Cunning, Fey Ancestry, Brave, Dwarven / Stout Resilience, Lucky,
  Relentless Endurance, Savage Attacks, Breath Weapon (bar entry `feat:race-breath`, short rest), Lucky also on checks and
  initiative (`RollInfo.reroll1`), Halfling Nimbleness (`crowd` nimble walker).
  Every class goes to level 20 (tests/classes/<id>-20.test.ts, 1 -> 20 level-ups per subclass; the checklist in
  docs/classes.md lists what is DM-ruled); spells to 9th level (shared/spells/level7-9.ts, tests/spells-789.test.ts).
  Multiclassing (docs/classes.md "Multiclassing"): `Sheet.classes`, class levels via `classLevel` / `clsLevel`, the
  multiclass slot table, per-class level-up (`LevelInput.cls`), prepare tabs, hit dice per die size. XP rewards add to
  `Sheet.xp` and grant levels at the PHB thresholds. The "done to level 12" notes below are the 1-12 details.
  Rogue is done to level 12 (Uncanny Dodge, Evasion through hook `saveDamage`, Reliable Talent through
  `RollInfo.min`, Supreme Sneak, Magical Ambush); Infiltration Expertise is text + a DM log line.
  Monk is done to level 12 (Extra Attack, Stunning Strike as a free toggle, Evasion, Stillness of Mind, Purity of
  Body, Wholeness of Body, Tranquility, Shadow Step, Cloak of Shadows, disciplines at 6 / 11 with a ki menu for
  extra ki); Slow Fall, Ki-Empowered Strikes and wall / water running only tell the DM.
  Extra Attack for every class: hook `attacks(c)`, the rest of the Attack action in `Economy.attacks`.
  Bard is done to level 12 (Countercharm, Magical Secrets as level-up spell picks, Valor Extra Attack).
  Sorcerer is done to level 12 (third Metamagic pick `metamagic-10`, Elemental Affinity, Bend Luck).
  Druid is done to level 12 (Moon CR 2-4 beasts and Elemental Wild Shape, Land circle spells to 9, Land's
  Stride, Nature's Ward); Primal Strike is text only (no magical-attack flag in the engine yet).
  Paladin is done to level 12 (Extra Attack, Auras of Protection / Courage / Devotion / Warding, Improved
  Divine Smite, oath spells to 9); Relentless Avenger only tells the DM (no out-of-turn moves for players).
  Barbarian is done to level 12 (Extra Attack, Fast Movement, Feral Instinct, Brutal Critical, Relentless Rage,
  Mindless Rage, Intimidating Presence, Aspect of the Beast); Aspect of the Eagle / Wolf and Spirit Walker are narrated.
  Cleric is done to level 12 (Destroy Undead, Divine Strike in its own type, Potent Spellcasting, every domain's
  6th-level feature, domain spells to 9); Divine Intervention rolls, the DM grants the miracle.
  Ranger is done to level 12 (Extra Attack, second Favored Enemy, Land's Stride saves, Hide in Plain Sight, Defensive
  Tactics, Volley / Whirlwind Attack, Exceptional Training, Bestial Fury); extra terrains and terrain movement are narrated.
  Warlock is done to level 12 (six invocations incl. every level-gated one, Mystic Arcanum and at-will invocations as
  class innate spells via `ClassDef.innate`, Misty Escape, Beguiling Defenses, Dark One's Own Luck, Fiendish Resilience,
  Entropic Ward, Thought Shield); Voice of the Chain Master narrated, One with Shadows doesn't check the light.
  Wizard is done to level 12 (book to 6th-level spells, every school's 6 and 10: Projected Ward, Improved Abjuration,
  Benign Transposition, Focused Conjuration via hook `keepFocus`, Expert Divination, Third Eye, Instinctive Charm,
  Split Enchantment, Potent Cantrip, Empowered Evocation, Illusory Self, Inured to Undeath, Transmuter's Stone,
  Shapechanger on the druid's beast forms); Malleable Illusions and Undead Thralls' bonuses only tell the DM.
  Fighter is done to level 12 (Extra Attack 2 / 3, Indomitable through hook `saved` = `saveRoll(..., dc)` (every class module passes its known DCs), Remarkable
  Athlete, Additional Fighting Style, Know Your Enemy as a narrator readout, 7 maneuvers on d10s, War Magic, Eldritch
  Strike, EK slots to 2nd level); Remarkable Athlete's longer jumps are text only.
  Artificer (TCE) is done to level 12: slot kind `'artificer'` (half caster rounded up), its spell list as its own
  table (`shared/spells/artificer.ts`; every key resolves, the XGE/TCE ones from `shared/spells/xge-tce.ts`), infusions as renamed
  inventory lines read by the item rules (`+1 X (Enhanced Weapon)`), the rest as hooks looking for the name,
  owned companions (Steel Defender, Homunculus: own turn after the artificer; Eldritch Cannon: no turn, fired from
  the bar), Experimental Elixirs as catalog potions, `attuneMax` (shared/magic.ts) for Magic Item Adept. Its class
  sprite id is `artificer` (made on branch feature/artificer-sprite); no code maps classes to sprites.
  Shared by the classes: condition immunity through hook `immune(c, cond, ctx?)`, asked by core `addCond` (which also
  checks a stat block's `condImmune` when given a ctx); spell damage carries `Hit.spell` / `DamageInfo.spell` (Aura of
  Warding); engine-played creatures with class levels make their Extra Attack (`multiattackOf`); `speedOf` keeps a 0
  speed and stops grappled / restrained creatures; `pickedBefore` keeps a choice key's options from being picked twice;
  conditions put on other creatures pass the ctx to `addCond`; a feat pick can bring a class feature to any class
  (`ClassFeature.granted`, read by `featuresOf`; picks via common.ts `featPicks`).
- **Character creation and level-up** (`shared/create.ts` rules + checks shared by client and server;
  `server/rules/create.ts` actions `rollAbilities`, `createCharacter {input, override?}`, `grantLevel {char, n?}`,
  `levelUp {char, input, override?}`, DM `grantSpell {char, spell, per?}` / `ungrantSpell {char, spell}` (`Sheet.granted`;
  the DM's picker `client/src/dm/GrantSpell.tsx`, opened by `openGrantSpell(char)` from the token menu and the card, which
  lists granted spells with a remove button); screens `client/src/create/`; tooltips for every pick in `create/tips.tsx` on the shared `client/src/pixeltip.tsx` (`PixelTip`/`TipBox`/`usePixelTip`: the bar's `.tip` look, portal into body, kept on screen, `on(render, past)` keeps it clear of an element: the race/class/background lists' tips go past `.cc-detail` over the live sheet; also used by `ItemTip`); data `shared/races.ts`, `shared/backgrounds.ts`,
  texts `shared/i18n/create.{en,de}.ts`). Everything is read from the class data: features gained (with `when`,
  so a pick can unlock more), `choices` (`Choice.grants` for skills/expertise; key `sp` = spells, the wizard's
  own-list picks replace the spell step's), spell plans from `Spellcasting` (schools, fixed cantrips,
  `alwaysPrepared`), subclass profs/HP. `Character.levelUps` = granted levels, `Player.rolls` = the 4d6 set,
  `settings.allowCreate`. Suggested builds (`shared/builds.ts`): `STARTERS` per class (race, background,
  ability priority, preferred skills/subclass/picks/spells), `starterBuild(cls, given)` = a valid level-1
  `CreateInput` keeping what's given (the builder's start and class switch, "Suggested build", MCP
  `create_pc`), `autoLevel(sheet, given)` = a valid `LevelInput` (MCP `grant_level`); both pick from the data
  generically, the tables only order preferences. Tests: `tests/create.test.ts`, `tests/builds.test.ts`
  (every class 1-20, every race x background), `tests/e2e/create.spec.ts`. Known casters replace one known spell on a
  level-up (`LevelInput.swap`, `swappable`). Not yet: generic "a martial weapon" equipment becomes a fixed weapon (`GENERIC_WEAPONS`: longsword, spear...), no picker yet.
- **Class chores between fights** (`shared/prepare.ts`, `server/rules/classui.ts`, window `client/src/player/ClassWindow.tsx`
  opened by `openPrepare(char)` from the sheet's "Prepare spells" button, `PrepareHost` on both screens; texts
  `shared/i18n/classui.{en,de}.ts`): `prepareSpells {char, spells}` (preparing casters; outside a fight; table rule
  `settings.prepRest` = players once per long rest), `copySpell {char, spell, free?}` (wizard, from a spell scroll,
  gold + hours). MCP `prepare_spells` / `copy_spell` for the AI DM (server/party-mcp.ts) and AI players
  (server/seat-mcp.ts). Arcane / Natural Recovery bar menus (`recoveryPicks`). See docs/classes.md. Tests:
  `tests/classui.test.ts`. Not yet: swapping invocations / maneuvers / metamagic / fighting styles on a level-up.
- **Feats** (optional rule, `Settings.feats` false = off): all 72 official feats (42 PHB, 15 XGtE racial,
  15 TCE) as data in `shared/feats.ts` (`FeatDef`: half-feat `ab`, `pre` (ability / armor / martial /
  caster / race / Small), `choices` by source (skills, tools, languages, weapons, maneuvers, spells from a
  list or the picked class...), fixed `spells`, armor, speed, Tough's `hpPerLevel`, resistances, `auto` =
  how much is automated; texts `feat.<id>`, `featc.<choice>` en/de in the same file). `Sheet.feats` =
  `SheetFeat {id, ab, picks}`. Rules in `shared/feat-rules.ts` (`featOptions`, `preOk`/`preText`,
  `validateFeat`, `applyFeat`, `autoFeat` for the AI); `LevelInput.feat` replaces the asi
  (`validateLevel(sh, inp, {noFeats})`). Feat spells are innate (`featSpells` -> shared/spells.ts
  `innateOf`). Engine: `server/rules/feats.ts` is one more hook module run after the classes'
  (`classes.ts all()`), its bar entries are `FEAT_ACTIONS` (`feat:feat-*`, dispatched by combat.ts
  `feature()`; reactions through `offerReaction` like the classes: Sentinel's and Mage Slayer's strikes, Defensive
  Duelist / Second Chance decided in `rolled` for NPCs and AI, asked after the hit for players (damage back on a
  miss); Bountiful Luck by itself in `rolled` and `saved` (`SavedInfo.nat`); GWM's bonus attack `feat-gwm-strike`;
  Elemental Adept's 1s as 2s through a `casting` rng wrap); core.ts `damage()` asks `adeptIgnores`, opportunity.ts
  `sentinelIgnoresDisengage` / `mobileSafe` / `polearmReach` (entering a Polearm Master's reach provokes),
  condition `stopped` = speed 0 (Sentinel). Fighting Initiate / Martial / Metamagic / Eldritch Adept picks feed the
  class readers (see Classes). UI: `client/src/create/FeatPick.tsx` in the level-up's ASI group, Feats section in
  `CharCard`, Table rules toggle. MCP `grant_level` / `create_pc` `feat`, `feat_ability`, `feat_picks`. Not
  automated (narrated, listed in feats.ts' header): Bountiful Luck on ability checks, Mage Slayer on repeat saves,
  another class's slot invocation uses its own slot; Artificer Initiate picks from the wizard list. Tests:
  `tests/feats.test.ts`, `tests/classes/shared-hooks.test.ts`.
- **Spells**: data in `shared/spells/level0-6.ts` (every PHB spell 0-6, plus Xanathar's Toll the Dead, Word of
  Radiance, Thunderclap in level0; row helper and `SpellDef` in `def.ts`; `classSpells(cls)`, `spellDice`/`spellCount`
  for cantrip tiers and upcasting in `index.ts`), names/descriptions as `sp.<key>`/`sp.<key>.text` in
  `shared/i18n/spells.{en,de}.ts`. **Non-PHB spells** (`shared/spells/xge-tce.ts`, the 22 the artificer list named, in
  their XGE/TCE class lists too; Pact of the Tome offers the cantrips): Booming Blade / Green-Flame Blade (`blade`: a
  melee weapon attack through combat.ts `weaponAttack` + extra dice from level 5; Booming's `booming` timed condition
  goes off in the `moved` hook when the creature walks of its own will: pushes, pulls and shoves go through
  `core.forced`, which marks the walk unwilling), Create Bonfire (zone), Frostbite (`frostbitten`: its next weapon
  attack), Lightning Lure (`lure`: pull, then damage only within 5 ft), Magic Stone (`flat` dice, `shots: 3` throws with
  `again`), Sword Burst, Absorb Elements (`spellHooks.absorb` in core `damage`: AI/NPC cast at once and take half, a
  player gets `ask.absorb` after the damage and a yes heals back half; `absorbing` resistance until its turn start, a
  self mark with the picked type for the melee hit), Catapult, Snare (trap zone `once`: sprung, the area goes, DEX save
  each turn end), Tasha's Caustic Brew (`turnDmg`, `escape: 'scrape'` = the bar's Scrape off), Pyrotechnics (fireworks
  only; smoke narrated), Warding Wind (follow zone, `buffeted` = half speed for others inside; ranged weapon attacks
  across its edge at disadvantage), Flame Arrows (self ranged mark, `shots: 12` hits), Intellect Fortress, Elemental
  Bane (spell-conds `baned`), Skill Empowerment (picked skill: +prof on checks when proficient), Summon Construct
  (`summon.spirit`: shared/summons.ts `spiritTemplate` scales AC/HP/slam by slot), Tiny Servant (summon group
  `servant`). Narrated: Skywrite, Catnap, Transmute Rock. Engine code: `server/rules/spells-xge.ts`. Tests:
  `tests/spells-xge.test.ts`, audit `tests/spell-audit/xge-tce.test.ts`; `tests/spell-audit/books.ts` lists every
  non-PHB spell, and each audit group checks its levels hold exactly the PHB spells plus that list. Engine:
  `server/rules/spells.ts` (`castSpell` from `use` with `slot`/`ritual`; `spellTurnStart/End`,
  `spellFightOver`, `spellRested` from combat.ts; `spellHooks` in core.ts for concentration saves,
  incapacitation, marks/smites, Shield (`hit`) and Hellish Rebuke (`hurt`); one concentration save per hit: `damage
  {noConc}` and applyHit sums the typed parts; `markDown` (0 HP, also the DM's setHp) and `setConditions` end it too).
  Areas only reach creatures with a clear line (`boxesSee`) to the point of origin. Battle QA scenarios against the
  PHB: `tests/bqa-spells.test.ts`. Known gaps: "a creature you can see" spells (Hold Person, Magic Missile, Healing
  Word...) only check walls, not darkness or invisibility; no cover bonus on DEX saves; cantrips can't be countered;
  no material components or costs; familiars keep their attacks and can't be dismissed; Witch Bolt doesn't end when the caster acts otherwise. Lasting spells are
  `Character.effects` on the caster (rounds left, counted at the caster's turn start; conditions on the
  targets come off when it ends; end-of-turn saves; auras); fights end minute-long ones, rests the rest.
  **Cast notes**: `shared/spells/notes.ts` `NOTE_SPELLS` (spell key -> question kind, i18n `note.ask.<kind>`;
  ~50 open-ended spells: Minor Illusion, Mage Hand, Message, Suggestion, Augury, Fabricate...; Command is out,
  its picks are played). `use {note}`: combat.ts refuses a player's cast without one (`err.castNote`, before
  anything is spent; the DM side may skip it), `cleanNote` (one line, 200 chars), then `castNote`: log
  `log.castNote` and, from a player, a `QueueItem` kind `'cast'` {char, spent: false, spell} that `rule` settles
  like a gambit (saved as a ruling). Only bar entries of kind 'spell' (`entrySpell`); NPC engine casts
  (monster.ts) never ask. Client: ActionBar `go` wraps `onPick`: a `.castnote` form (throwmenu panel, autofocus,
  Enter / Esc) before aiming, the note rides in `Cast.note`; gambit.tsx shows cast items waiting too. AI: seat
  `cast note=` (seat-look marks "note:"), AI DM `use_action note=`, `hotbar` marks "note:", look_at_table lists
  "spell to rule on". Tests: `tests/cast-note.test.ts`, `tests/e2e/cast-note.spec.ts`.
  Reactions: the AI/NPCs cast at once, an online player gets `Character.ask` (toast in bar.tsx) answered
  with `react` (or a click on that spell's bar slot); unanswered = declined at the turn's end, so `monsterTurn` keeps the turn open (`waiting: 'reaction'`) while any `ask` is pending. `kind: 'util'` spells only log their text (the
  DM narrates). Levels 4-6 added: `tick` (damage on a failed repeat save: Phantasmal Killer), `noKill` (Harm),
  a save spell without `save` (Otto's Dance: no first save), constant upcast dice (Heal +10), `cures` on heals,
  Death Ward (`spellHooks.zero` in core.ts `damage`), a repeat (`again`: Eyebite, Sunbeam) adds its new targets to
  the running effect; each target keeps its own pick (`SpellEffect.picks`).
  The bonus-action spell rule: `Economy.spells` tags each cast this turn (shared/hotbar.ts `castTag`/`spellBlock`; players,
  the AI and monsters; the human DM may overrule). Zones (`server/rules/zones.ts`, `SpellDef.zone`, `SpellEffect.zone`):
  areas that stay act on the cast, on entering (the first time on a turn; core.walk calls `spellHooks.moved`, pushes too),
  at turn start/end, per 5 ft moved (Spike Growth); `follow` = an aura on the caster (Spirit Guardians, Circle of Power,
  Aura of Life/Purity, Pass without Trace), `inside` = a condition only while inside, `drift` (Cloudkill), `shift`
  (Moonbeam, Flaming Sphere move with `again`), `pool` (Guardian of Faith); walls are shape 'wall' (a line across the
  aim, also in the client's template). `escape` + the Escape action (act:escape) for Web/Entangle/Black Tentacles;
  `escape: 'int'` = Investigate (Phantasmal Force), `'wis'` = a WIS save (Otto's Dance), labelled by the bar.
  After every action `syncZones` (zones.ts, called in table.ts `act`) writes the active scene's `zones` (cells per
  zone, drawn by client/src/map/zones.ts for everyone), `difficult` (SpellDef.difficult: collision.ts `moveFeet` and the
  path search charge double; Gust of Wind's `winds`: double toward the caster), `obscured` (Darkness / Fog Cloud:
  vision.ts `sees` and `visionFor` treat them as unseen and opaque; `seeRange`: Devil's Sight / True Seeing / truesight
  see into darkness, blindsight into both). Barriers: Globe of Invulnerability (`globeBlocks`: spells of 5th level or
  lower, +1 a slot above 6th, from outside), Antilife Shell (`spellHooks.fence` cuts walks at its edge, `shellBlocks`
  stops reaching in), Silence (`inSilence`: no V spells, thunder immunity). `ZoneState.size`: a higher slot's radius.
  Timing: `until: 'end'` (1-round spells end at the end of the caster's next turn), `timed` conditions
  (`Character.timed`, ended at someone's turn start/end), `NO_REACTION` conditions. What conditions do to rolls lives in
  `server/rules/spell-conds.ts`, a hook module in classes.ts `all()` (attack/hit/attacked/roll/damaged/immune/turn hooks).
  Marks: extra dice keep their own type (`Hit.parts`, `HitInfo.typed`), smite riders (`SpellDef.onHit`, `Hit.rider`:
  saves, push, burning, banish, bursts; `melee`/`ranged` marks); `split` damage (Ice Storm, Flame Strike, Destructive
  Wave). Picks: `SpellDef.picks` -> the bar's `picks` menu, sent as `item` (AI: `use_action` item), `pickAs` type / cond /
  cures. Counterspell: `tryCounter` in cast (AI at once; a player gets `ask.counter`, the spell resumes with `prepaid`).
  Reveal (attacking or casting ends Invisibility for good), `broken` (damage ends Hypnotic Pattern, new saves for
  Dominate / Tasha's), `tally` (Flesh to Stone, Contagion), `unseen` (Fear), Sanctuary / Mirror Image (`spellHooks.block`).
  Control, bodies and riders (`server/rules/control.ts`, data flags in def.ts): `controlTurnStart` plays the forced part
  of a turn for anyone (Command's word, Confusion's d10, Crown of Madness' attack, Eyebite's panic), `controlTurnEnd`
  (Crown ends unless its caster used the `keep` action, Eyebite's sickened save); Dissonant Whispers `flee`; Dominate
  and summons set `Character.owner` (shared/hotbar.ts `holderOf`/`humanHolder`: the owner's player plays it, else the
  AI / the engine; the player's view gets its full sheet) and `SpellEffect.sides` (restored by `targetFreed`, which
  every way of leaving an effect goes through: spells.ts `freeTarget`). Bodies: Polymorph (druid.ts `shapeInto(..., full)`,
  the 0 HP revert ends it), Banishment (`away`: the token leaves the map, comes back on its square; `full` + a native of
  another plane stays gone), Otiluke (`sealed`: no damage, attacks or spells either way, half speed, Disintegrate breaks
  it), Enlarge/Reduce (`sizes`: token cells via grid.ts sizeCells), Dimension Door `passenger` (bar picks), Spiritual
  Weapon / Grasping Vine `marker` tokens (attack or pull from there; `effectGone` removes them). Summons: `summon`
  (data `SpellDef.summon`, creatures in shared/summons.ts plus the druid's beasts; the campaign library's entry of that
  name wins, else a `summon-<id>` entry is added), placed around `at`, inserted after the caster in the order, removed
  with the effect (`stay`: raised undead lose their owner and turn hostile; familiars and steeds last until dismissed).
  One familiar per caster (a new Find Familiar removes the old one); Pact of the Chain casts it as a ritual with the
  'chain' group (imp, quasit, pseudodragon, sprite and every Find Familiar form). Find Familiar ('familiar' group plus
  the frog and weasel kept in other groups) offers all 15 PHB forms, up to CR 1/8 for the poisonous snake.
  `switchScene` brings the PCs' owned creatures along with them. `Summonable.sprite` goes on the made entry's sheet (every familiar and chain form: `fam-<id>`, `FAM_SPRITES`; a `summon-<id>` entry saved
  without one gets it on the next summon; the campaign's own entries keep theirs); other summons show initials.
  Riders: Melf's `later` / `missHalf`, Phantasmal Force `turnDmg`, Heat Metal `metal`, `willing`, `minInt`,
  `humanoid`, `longer` (Hex, Dominate by slot), `pickTemp` (Bear's Endurance), Levitate (speed 0, `reachBlock`),
  Protection from Evil and Good (core `acting.by` = the spell's caster), Jump's `act:jump`, Goodberry's `item`, Shield
  against Magic Missile (`ask.missile`, the darts resume with `prepaid` + `asked`).
  Still narrated (by design): pure utility and story spells (`kind: 'util'` without `control`: Divination, Wall of
  Stone, Animate Objects, Telekinesis...); Bull's Strength's carrying (no encumbrance yet); a familiar's telepathy.
  Tests: `tests/spells.test.ts`, `tests/spells-high.test.ts`, `tests/zones.test.ts`, `tests/spell-conds.test.ts`,
  `tests/spell-audit/` (every spell 0-6 against the PHB, the XGE/TCE ones against books.ts; no `todo` left), `tests/summons.test.ts`, e2e `zones.spec.ts`.
- **Surfaces** (optional rule `Settings.surfaces`, off by default; every rules entry point checks `surfacesOn`, so
  off = nothing changes): `Scene.surfaces` "x,y" -> `Surface {k, r, dc?, by?, from?}` (fire, water, ice, grease, oil,
  acid, steam; rounds left), `Scene.surfaceHits` "charId|kind" -> turn stamp (once a turn in a fight). Pure part
  `shared/surfaces.ts`: `applySurface(map, cells, {element?, leave?})` = the reaction table (fire lights the
  connected grease/oil patch and steams water/ice; cold freezes the connected pool and douses fire; lightning marks
  the connected pool shocked; water/ice on fire = steam; grease/oil into fire burns), `SURFACE_SPELLS` (what spells
  leave: Grease, Create or Destroy Water (aimed 30 ft cube via hotbar.ts while the rule is on), Sleet Storm, Ice
  Storm, Acid Splash, Melf's Acid Arrow), `SURFACE_THROWN` (alchemist's fire, oil, acid, torch), `SURFACE_HARM`,
  `SURFACE_ROUNDS`, `tickSurfaces`, `surfaceSummary`. Engine `server/rules/surfaces.ts`: `surfaceCast` (end of
  spells.ts `cast`: the damage type's element (also a split type) + the leave, on the area's cells or the targets'
  squares; a zone spell's surface carries `from` = its effect, so Grease / Sleet Storm keep doing their own prone
  saves while they run), `surfaceThrow` (combat.ts throwIt), `surfaceReact` (ignited: creatures there burn now;
  frozen: DEX save or restrained, timed to the end of their next turn; shocked: CON save, 2d6 lightning + `shocked`
  or half), `surfaceAffect` (fire 1d6, acid 1d4, ice/grease DEX save or prone), `surfaceTurnStart` (spells.ts),
  `surfaceMoved` (zones.ts walk hook: kinds stepped into), `surfaceRound` (combat.ts, a new round), `surfaceFightOver`
  (end of a fight: fire and steam; rests: everything). syncZones adds ice/grease to `difficult`, steam to
  `obscured.fog`. DM action `surface {scene?, kind?, element?, cells?, rounds?, dc?, remove?, clear?}` (refused while
  off); MCP `set_surface` (cells, shapes, `around`) and a "Surfaces" line in `look_at_table` (mcp.ts `surfaceLine`);
  DM tools `surface` (Ground brush, `Brush.surface`) + `surfaceKind` (cycles the kind); Table rules toggle. Client
  `client/src/map/surfaces.ts`: one canvas at 20 texels per 5 ft (2x2 sprite px), repainted at 10 fps from hashed
  value noise per kind (palette cuts, ragged edges, rounded outer corners, embers/wisps/bubbles), under the fog;
  Grease's zone wash is skipped while the rule is on (`SURFACE_SPELLS.looks`). Tests `tests/surfaces.test.ts`,
  `tests/mcp.test.ts`, e2e `surfaces.spec.ts`. Shortcuts: no "wet" condition, fliers count as walkers, surfaces
  only count down in fights, Create or Destroy Water only creates, Ice Knife / Create Bonfire / Tidal Wave are not
  in the spell data (XGtE).
- **Who plays a PC.** Each player has one PC of their own (`Player.charId` <-> `Character.player`, kept in
  step by `bind()` in `server/table.ts`; claim / release / assign). During a fight the DM side can hand a
  player more PCs: **battle extras**, `Combat.extra: {charId: playerId}`, action `assignBattle {char,
  player?}` (no player = take it back; refused outside a fight, for a PC its online player is using, for
  the player's own PC), MCP `assign_battle`, DM token menu "Give to player (this fight)" and a second
  dropdown per PC in the Party tab. It lives in the fight, so `endCombat` (log line per extra: back to its
  own player or the AI DM) and anything else that ends the fight clear it; claims and `charId` stay single.
  Ask the helpers in `shared/hotbar.ts`, not `c.player`: `holderOf` (extra first, else own player; used by
  `controls()`, the view's vision and death saves, rewards, the map's drag check), `heldBy` (a player's
  PCs, own first), `actingChar` (the one whose turn it is, else their own: say / roll / talkReply / combat
  `charOfActor`), `humanPlays` (an online player plays it: every reaction prompt's "asks" check), and
  `humanHolder` (whom the AI must not act for: `use_action`, `monsterTurn`, the heavy board lock; an
  offline player's extra falls back to the AI, other offline-held PCs stay locked as before). Kicking a
  player hands their extras back. Player screen: `PlayerView` shows a PC row (`PcSwitch`) with more than
  one PC and picks the shown PC: one asked for a reaction, else one clicked this turn, else the turn's,
  else the last click, else their own. Tests: `tests/battle-extras.test.ts`, e2e `battle-extras.spec.ts`.
- **AI** (`server/mcp.ts`): stateless streamable-HTTP MCP at `/mcp` (Bearer token, or `/mcp/<token>` for
  app connectors). Tools act as `{role:'ai'}`, gated by `settings.aiRole`; names are matched loosely
  (`pick`: id, name, prefix or a word inside; case/punctuation ignored). Every tool's schema is strict
  (`strictInput`): unknown argument names are refused with the valid ones listed. Party tools in
  `server/party-mcp.ts`: `create_pc`, `grant_level`, `encounter` (DMG XP thresholds, CR XP and group
  multipliers in `shared/encounter.ts`; CR from the library entry, creatures without one aren't counted),
  `assign_battle {char, player?}` (battle extras, below). Areas and prepared fights: `server/areas-mcp.ts`
  (`set_area`, `remove_area`, `areaSpot` for `move_token area=`), `server/encounter-mcp.ts` (`prepare_encounter`
  with the `assess` rating, `edit_encounter`, `list_encounters`, `remove_encounter`, `start_encounter`; also in
  heavy.ts `ROLE_TOOLS`, `start_encounter` in `MAP_TOOLS`). **The map in words** (`server/mapwords.ts`,
  `tests/mapwords.test.ts`): `look()` calls `sceneWords(s)` once (areas line, `whereLines`, prepared fights), so
  look() itself stays put. `whereLines`: per living creature on the active scene its areas, `next to` (core `gap`
  <= `adjFt`), `in reach` (opportunity `reachOf`), the nearest foes (`hostile`, not out; 3 in a fight, 1 out of
  one) with `gap` feet, `sees` (foe -> it), cover = core `coverAc` (the attack roll's), no `boxesSee` = full cover
  (the noSight refusal), light from `lightLevels` / `Scene.obscured`. In a fight only creatures with a foe within
  60 ft (or the turn's) get the full line, the rest area + light; empty lines are dropped.
  Tests: `tests/mcp.test.ts`, `tests/mcp-party.test.ts`. `wait_for_events` long-polls the
  hub (`server/events.ts`; `hub.listen` calls back on every entry). Connect texts: `shared/connect.ts`; DM skill: `.claude/skills/dm/SKILL.md`.
  **Server instructions** (`shared/connect.ts` `sessionRules` / `splitRules`, mcp.ts `rulesFor` / `rulesNote` /
  `settingsLine`): on connect the server sends the DM prompt for the table's aiRole + mode (heavy: the role and
  worker name from the query; no link or token) as its MCP instructions. Claude Code 2.1 cuts them at 4096
  characters (`CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH`, read from its binary), so the prompt is split at a line
  at 4000: the rest comes after the table summary in the session's first `look_at_table`. The handler parses the
  body itself (`handleRequest(req, res, parsed)`) to see `initialize` and keeps per session key the settings it
  connected under (`connectedWith`) and the rules look_at_table last gave (`briefed`). Role/mode changed since:
  `wait_for_events` adds one line (`noted`), the next `look_at_table` gives the new rules. Unknown connect (a
  client ignoring instructions, or one from before a restart): the first look gives the whole prompt. The
  app-run DM (`?name=app-dm`, `APP_DM`) and watchers get none. The AI tab copies `START_LINE` (one line) for own
  sessions; the full prompt stays copyable. Tests: `tests/mcp-instructions.test.ts`. shortcut: these maps are in
  memory (a restart = every session gets the whole prompt once).
  AI presence (`server/presence.ts`, badge `client/src/aipresence.tsx`): here / dozing / waking / away from
  MCP calls; requests with `X-Verge-Watcher: 1` or `?watcher=1` are the watcher script (dozing; its
  wait_for_events returning events = waking until the AI's next call, 2 min max). main.ts adds
  `aiPresence` to every view (unset while `aiRole` is off), broadcast on change; app.ts `presenceNow()` makes it
  `here` while the app-run DM listens or thinks (also for `dmAway`). Tests: `tests/presence.test.ts`.
- **Player text vs. the AI** (pentest 2026-11-26; `shared/safetext.ts`, `server/ailog.ts`, tests
  `tests/injection.test.ts`): everything a player types reaches an AI (MCP tools, the app-run briefing, AI seats)
  through `said()` (one line, line breaks shown as U+23CE, JSON-escaped in double quotes) or `aiName()` (one line,
  no double quotes). A say carries `pl` (player id) in its event and log entry, roll events too; `fmtLog` /
  `fmtEvent` / seat-look `logLine` print `player Bob (as Ostric) says: "..."`; log lines re-render their `{text}`
  param quoted (`logText`); queue items, party lines, memory facts (`MemoryFact.by: 'player'` when a player
  wrote it), talk lines are quoted/labelled. "DM tells you" lines come only from a `dmChat` hub entry whose role
  isn't player (a player's text can never start a line). At the schema, `str(max <= NAME)` and `line()` (say,
  gambit, cast note, talk answer) are one line (`oneLine` in `shared/actions/base.ts`); notes and descriptions keep
  their breaks and are flattened at the formatting layer. Rules: `TRUST_TEXT` in `shared/connect.ts` (connect
  prompt, app DM rules, heavy live), inside the first 4000 characters. Names (`server/lobby.ts`,
  `server/rules/create.ts`): `cleanPlayerName` (NFKC, no invisible chars), `reservedName` (DM, GM, SL, Spielleiter,
  Narrator, Erzähler, System, AI, KI, Verge... after `nameSkeleton`: accents off, Cyrillic/Greek look-alikes,
  leet digits, punctuation out), and `same()` compares skeletons, so a look-alike is the known name.
  The app-run prompt adds one reminder line above the news when a "player ..." line is in it (`runPrompt`).
  `aidm.ts wakeReasons` treats an action as the DM's only with `role: 'dm'` (a player named "DM" has role player).
- **AI grants** (`server/aigrants.ts`, tests `tests/aigrants.test.ts`): `table.run` checks every `ai` action with
  `aiGrantCheck`; giveGold/giveItem (without `from`), grantItem, grantSpell, grantLevel, levelUp, setHp raises
  (hp or temp) and reward/rewardDraftGive with gold/item/spell/xp/level lines for a PC with a human player (not
  an AI seat; online or not) run `holdGrant` instead: a queue item `kind: 'aiGrant'` (`data.action`, `data.msg` =
  key + params for the DM card, en + de `aigrant.*`), AI result "Sent to the human DM for approval ..." (aiRole
  'full': "Sent to the players for approval ..."); the same action asked again while one waits is not queued
  twice, and a new setHp hold for a PC replaces that PC's waiting one (hp and temp kept apart; deciding one heal
  also drops older stacked heals for that PC).
  `aiGrantDecide {id, ok}` runs the stored action as the DM (a plain `Ctx` with role dm) or drops it. Who:
  the human DM always; with aiRole 'full' also `grantDeciders`: online human players (not seats, not lobby)
  other than the grant's recipients (`grantRecipients`), or the recipients when they're the only humans online.
  `viewFor` gives a player only the aiGrant items they may decide, as `{id, kind, text, data: {msg}}` (no held
  action); their own non-grant items as before. Full mode logs `aigrant.allowedBy` / `aigrant.declinedBy` with
  the decider's name; other modes log nothing new. Player card: `client/src/player/gambit.tsx`. The AI can't
  `queueDone` it; `todoReasons` ignores it. `Settings.aiGrants` (AI tab checkbox) skips the hold. `levelUp` by
  the AI for a PC whose human is online is refused whatever the setting. Chosen over a per-session cap: a cap
  still lets an injected AI hand out the cap silently every session; the queue keeps the human in the loop for
  the rare calls that need it.
- **Logins and portraits** (`server/auth.ts`, `shared/portrait.ts`, tests in `tests/security.test.ts`):
  failures count per `ipKey` (IPv4, or the IPv6 /64); 5 in 10 min block that key; over 50 overall, a key with a
  failure of its own is blocked too, a clean one still gets in with the right secret (the global count never
  locks out the DM). `clientIp` and `originOk`'s `x-forwarded-host` trust headers only from a loopback peer
  (cloudflared). Portraits: players only `sameSiteImage` (`/c/`, `/assets/`, inline data:image), refusal
  `err.portraitSite`; the DM may set an http(s) link (checked for CSS break-out), marked `Sheet.portraitDm` on a
  PC; clients draw `portraitOf(c)` (ui.tsx Portrait, map tokens, the creator's and editor's lists), which drops a
  PC's unmarked outside link (old saves); the replay cast stores `portraitOf` too.
- **App-run AI DM** (`server/aidm.ts`, `server/usage.ts`, adapters `server/cli-agents.ts`, card
  `client/src/dm/AppDm.tsx`, texts `shared/i18n/aidm.{en,de}.ts`, tests `tests/aidm.test.ts` + fake CLI
  `tests/aidm/fake-dm.ts`, `tests/usage.test.ts`, e2e `tests/e2e/aidm.spec.ts`): the server drives the AI DM
  with short headless CLI runs. app.ts makes it after listen (`url` = `http://127.0.0.1:<port>/mcp?name=app-dm`)
  and pokes it on every hub entry. `tick` (after `debounceMs` quiet, a burst at most 4x): nothing while a run
  goes, the CLI check isn't ok, aiRole is off, backing off, or `maxPerHour` reached; else `feed.newsAfter(cursor)`
  (mcp.ts `appDm`: wait_for_events' own filter `hears` + `logsAfter`, so the AI's own actions never wake it) ->
  `wakeInfo` (reasons, the players behind them: say/roll `pl`, hub `pid`, and `urgent`: DM wakes, AI turns, jobs,
  passes, joins); news that is only players' waits (cursor kept) while each of its players had a run within
  `PLAYER_GAP_MS` (20 s), or when the hour's runs reached `maxPerHour` minus `RESERVE_SHARE` (a quarter, at least 1)
  ->
  `wakeReasons` (speech, rolls, AI turns via `aiTurn`, finished jobs, non-quiet player actions (`QUIET_ACTIONS`;
  `use` only out of a fight), the human DM only for `DM_WAKES` (dmChat, answerAsk, aiRequest, jobAdd/Retry),
  sys/act log lines, rules results out of a fight; npcs role: speech and talk only). No reason = the news waits
  (the cursor only moves when a run starts). An AI turn still open after a run is a reason itself; after
  `TURN_TRIES` (2) runs on one turn the server ends it (`endTurn({name, why})` = AI `nextTurn stuck=why`, which logs
  the DM-only `log.aiTurnEnded` / `log.aiTurnEndedNoWhy`). Each run's stream also feeds `createTroubleReader` (tool
  calls, last refusal: claude tool_result, codex mcp_tool_call, plain "Refused:" lines; `REFUSAL_RE`); a run that
  leaves its turn open sets `turnWhy` (`turnTrouble`: the refusal, the run's error, "ended without acting" or
  "without ending the turn"; an earlier refusal outlives a later unreadable run), which the next run's prompt
  gets (`runPrompt` `stuck`) and the end-of-turn line says. `begin` (switched on, CLI
  changed) checks the CLI and sets `catchUp` (the first run also takes `todoReasons`: AI turn, unanswered DM
  chat, queue, open requests). Run: system prompt `dmSystem(role)` = `appDmRules(role)` (shared/connect.ts: one
  run, no wait_for_events, the running-notes topic `AIDM_NOTES`) + `APP_DM_TAIL` (short briefings, more_tools),
  identical every run so it caches; `runPrompt` = briefing + the notes topic (2000 chars) + why + news (newest 80
  lines); `buildTurn(..., keyEnv 'VERGE_MCP_TOKEN', system, cacheTtl '5m', json: true)` (claude `--output-format
  stream-json --verbose`, codex `--json`); `runAgent` with `onOut` feeding `createUsageReader`.
  **Slim runs** (tests `tests/aidm.test.ts`, `tests/aidm-slim.test.ts`): (1) `TurnCtx.system`: claude
  `--system-prompt-file <run dir>/system-prompt.md` (replaces Claude Code's ~12k-token coding prompt and its
  per-machine env/date parts; tool use works without it), codex `-c model_instructions_file=` (replaces its base
  instructions; untested live), every other CLI (custom too) gets it at the top of the prompt. (2) Briefing:
  `needFullBrief` (full = first run since `begin`, `briefed.dirty` (a failure, Wake, a retry, the CLI changed),
  scene, fight start/end, aiRole or aiMode changed (`briefMark`), or `FULL_EVERY` = 10) picks `feed.look()` or
  `feed.brief(prevSnap)` (mcp.ts `brief`/`snap`: header, waiting scene change / rest, scene, a `Creatures:` roster
  with cells/HP/conditions, `Changed since your last run` from the token snap (moved, HP, conditions, hidden,
  appeared, gone), `combatLines`, `Acting now` = the current combatant's token line + `whereLines(s, id)`,
  `partyLines`, `pendingLines` (queue + past rulings, jobs, DM requests, ask_dm, DM chat, heavy, talk), `openSteps`
  (journal-mcp.ts: each active quest's open steps, numbered for complete_objective, which the fight profile has too;
  rule 6 in connect.ts says to tick a step the moment it is done: the AI never ticked prepared quests), recent log
  6 / 10 in a fight, a pointer to look_at_table). look() is built from the same helpers. (3) Tool profiles:
  `toolProfile` (npcs role -> `npcs`; DM chat / answer / aiRequest / jobAdd / jobRetry / open requests / finished
  jobs / Wake / a retry -> all; else `fight` or `play`) goes into the MCP link (`&tools=`); mcp.ts `TOOL_PROFILES`
  + `more_tools` (no name = the other tools with their first sentence; name + args = runs it through `call` with
  `strictInput`; bad args = the issues + the JSON schema). No `?tools` = every tool (interactive sessions). Claude
  Code sends every tool the server lists (`--allowedTools` is only permission; the stream-json init line lists
  them), so the server-side list is what counts. Tool definitions: all 99 ~90k chars, play 60 ~44k, fight 37 ~27k,
  npcs 13 ~11k. (4) Cache: Claude Code 2.1.332 picks the TTL in this order (read from its binary):
  `FORCE_PROMPT_CACHING_5M`, env `CLAUDE_CODE_PROMPT_CACHE_TTL` ("5m" | "1h"), setting `promptCacheTtl`, else 1 h
  on a subscription within its limits / 5 min on an API key; runs set `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`. The usage
  record gets `brief` (full | short) and `tools` (the profile). Measured 2026-11-26 (haiku, the cellar trimmed to
  Wen + kobold + Pip, 4 runs: talk, talk reply, fight start, monster turn): first request 44-45k tokens before
  (40.3k cached prefix, 102 tools, 1h cache) -> 21.8k play / 15.2k fight after; a steady run's cache write 4.9k
  (1h) -> 2.4k play / 3.1k fight (5m), cache read per request ~44k -> ~15-21k. A profile's first run in 5 min
  writes its whole prefix again (play ~20k, fight ~13k). Failure (exit != 0, timeout,
  a result with is_error): `failedFrom` keeps the news for the retry ("your last run stopped early"), backoff 10 s
  doubling to 5 min, a new CLI check (a lost login turns offline). Usage: per run `{at, ms, cli, model, ok, in,
  cached, cacheWrite, out, cost?}` to `<saves>/<campaign>/ai-dm-usage.json` (last 1000; seeds the hourly count at
  start), the run's log + prompt (token hidden) to `ai-dm-logs/` (newest `KEEP_LOGS` = 200); the run folder (MCP config with the
  token) is deleted after each run. View (`AiDmView`, DM-only `aiDm` in app.ts `stateFor`): status off /
  listening / thinking / offline / error + `why`, runs, hour, last, error, usage {session, hour, live, counts};
  live usage updates at most once a second. Settings `<saves>/ai-dm.json` (re-read when its mtime changes);
  `/api/aidm` (DM only) GET, POST `set` (`cleanPatch`: enabled, cli, model/effort by regex so they can't be
  flags, maxPerHour 1-1000, timeoutS 30-1800; `command`/`args` file-only), `check`, `wake` (refused while a run
  goes). Env `VERGE_NO_AI_CLI=1` (playwright) refuses every real CLI. Usage formats: Claude assistant lines carry
  usage per message id (repeats of one id: the latest wins; output_tokens are partial while streaming), the
  `result` line has `modelUsage` (per model totals, preferred), `usage`, `total_cost_usd`, `result`; Codex
  0.166 `exec --json` has thread.started / turn.started / item.* / turn.completed {usage: input_tokens (cached
  included), cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens} / turn.failed /
  error (names read from its binary; no live counts, no cost). shortcut: no `claude --resume` / `codex exec
  resume` (each run is fresh; the system prompt and tools are cached by the provider anyway, and resuming would
  grow the context with every briefing).
- **AI player seats** (`server/seats.ts`, `server/seat-mcp.ts`, `server/seat-look.ts`, runner `tools/ai-players/`,
  card `client/src/dm/AiPlayers.tsx`, texts `shared/i18n/seats.{en,de}.ts`, tests `tests/seats.test.ts`,
  `tests/ai-players.test.ts` + fake CLI `tests/ai-players/fake-cli.ts`): a model plays one PC over `/mcp/player`
  with a seat key. Keys live in `<savesDir>/ai-seats.json` per campaign id (never in the game state, a view, an undo
  step or a campaign export); DM-only `/api/seats` (GET list with keys + status, POST `{op: add|label|rotate|remove,
  char, label?}`; the card polls it every 3 s). A seat's Player (`ai-<charId>`, `Player.seat`, name = the label) is
  added outside act like a login and bound with the DM's `assign`; `remove` unbinds and deletes it. Every tool runs
  `table.act({role:'player', id})` and pushes the hub action like the websocket does (the AI DM's
  `wait_for_events` hears it); refusals are the engine's text. `look` reads only `viewFor(state, player)` (+ the
  PC's own memory): distances/reach/cover from core `gap` / `reachOf` / `coverAc` on the filtered state; targets
  resolve only among the view's tokens. Per-seat cursor in memory (log n, turn stamp, talk, ask): `wakeReasons`
  (own turn via `actingChar`, a reaction `ask`, a talk `to` the PC with options, a say/narration naming the PC's
  first name or `→ PC`, out of a fight a line ending in "?" from anyone but a player or a seat, not said `→`
  someone and not the open talk's line to one PC (a companion the DM voices asking "Hiro, everyone?" stalled a
  session; nicknames still don't match); seat-to-seat speech stops waking after `BANTER` = 4 lines in a row; a
  plain say to the group wakes nobody, so the DM rules (`ANSWER_TEXT` in shared/connect.ts, the dm skill) tell
  the AI DM to name the PC or use say / talk `to=`: a live session stalled on "Morning, darlings ..." 2026-11-27). `wait_for_my_turn` consumes; `POST /mcp/player/peek {timeout_s, status, note,
  skip}` is the runner's non-consuming long-poll (also reports `turn.open` = its turn was handed over and is still
  running; `status` = the runner's word for the card). Online: any seat request sets `Player.online`, 120 s without
  one clears it. memory.ts `ownGate`: a player may `memoryRemember` / `memoryForget` its own PC's memory only.
  Seat `say` / `choose` take `remember` (`withNote`: the action first, the note only when it went
  through, "Noted:" echoes the stored text, "Already noted." skips a note that `sameNote` (memory.ts: 80% of the
  shorter one's 3+ letter words in the other) finds among the kept ones); the persona, the field's text and the runner's `turnPrompt` say
  lasting things only, never fight moves (Haiku seats wrote a combat diary on every call in the 2026-11-27
  session; `end_turn` lost the field for that). seat-look shows pinned notes first, then the newest, 6 in all.
  A seat's note (`by: 'player'`) doesn't bump `Memory.changed`, `memoryBlock` leaves those facts out, mcp.ts
  `compact` drops a player's memoryRemember from the news and aidm.ts `QUIET_ACTIONS` has it (no run).
  `look_at_table` marks seat players "(an AI player ... never act for it)". Runner (`run.ts`): per seat peek ->
  CLI run (prompt on stdin, `turnPrompt`) -> peek(0); a fight turn left open gets up to 2 "still your turn" runs,
  then `end_turn` over MCP; a wake not taken twice is `skip`ped; errors back off 5 s doubling to 2 min. Adapters
  (`server/cli-agents.ts`, shared with the app-run AI DM): codex (`exec --ignore-user-config --ephemeral -s read-only`, `--disable shell_tool,
  unified_exec, ...`, MCP via `-c mcp_servers.verge.url` + `bearer_token_env_var`), claude (`-p --tools ""
  --strict-mcp-config --allowedTools mcp__verge__*` + deny list), untested gemini / qwen (project settings in the
  working folder), copilot (`--additional-mcp-config`), cursor (`.cursor/mcp.json` + `cli.json`), custom.
  `resolveCommand` runs npm `.cmd` shims through node (no shell quoting). Shortcuts: cursors and status are in
  memory (a server restart re-reads nothing: old lines are no news); an undo past a seat's creation drops its
  Player (the seat then refuses until the DM makes it again); the banter cap counts by PC name.
- **Client** (`client/`): React + Vite; `net.ts` (websocket store, `act`), `ui.tsx` (shared pieces, the
  info card), `dm/DmView.tsx` (GM screen with pinnable cards; layout in `dm/dmscreen.css`: a grid with the top bar across, left rail + map, log/dice under both, side panel full height; breakpoints 1600 / 1440 px narrow the rails, max-height 900 / 620 px shrink the bottom panel, under 1200 / 1000 px the side panel / left rail are drawers (`drawer` state, toggles in the top bar, one at a time; `open()` shows the sidebar, a token click on the map uses `select()` and doesn't); the side panel's tabs are `TabStrip` (one scrolling row + ▾ menu); the clock's left inset follows the quick bar's width; e2e `dm-layout.spec.ts` at 1366x768 and 800x500; the compact action bar of the creature it acts for, following the turn), `player/bar.tsx` (the BG3 bar + `useAim`, shared by both screens), `player/PlayerView.tsx` (sheet
  drawer, talk panel, claim screen), `map/` (PixiJS renderer: `MapView` + stage/tokens/effects/sprites;
  contract in `map/api.ts`; `map/post.ts` = post-processing: bloom, colour grade, vignette, off with
  localStorage `verge.fx=off`; the bloom strength follows `map/bloom.ts` (localStorage `verge.bloom`, 0-2, 1 =
  bloomScale 0.8, 0 drops the filter; read each frame, set by the Bloom slider `BloomRow` in `audio/ui.tsx`'s
  `AudioSettings`, so player menu and DM settings both have it); game juice on the map: `client/juice.ts`
  (`juiceLevel()` 'full' | 'reduced', `onJuice`, `useJuice`; localStorage `verge.juice`, default from
  prefers-reduced-motion; toggle `JuiceRow` in `AudioSettings`; the HUD reads it too) gates hit-stop, white
  flash, knockback, crit screen shake, dodge sway, turn hop, camera ease to the acting token (only off-screen /
  near the edge, never while dragging, aiming, painting, WASD or zooming), landing squash and step puffs;
  numbers/tags (`Effects.pop`), the swoosh turn banner (`Effects.flash`) and the planned path line (hover a
  reachable square) show at both levels. All curves are pure in `map/anim.ts` (tests/map-juice.test.ts); the
  server's `save` event (saveRoll against a DC) gives the Saved / Failed tags); spell looks: `map/spellfx.ts` = one table of ~140 hand-tuned looks
  (recipe + colours: beam, rays, tether, cone, cloud, vines, sigil, ward, chains, glyphs like hearts/z's/notes...),
  every other SPELLS key gets `derivedFx` from its data (type, shape, school; tested); drawn with the pixel-particle
  primitives in `effects.ts` (spark, burst, beam, trail, glyph, cloud...); 'sheet' = the fire sprite sheet. The 22
  spells cast from staffs (`docs/vfx-todo-staffs.md`) use effect sheets made with PixelLab's VFX artist
  (`tools/pixellab/fx.mjs`: one spec per effect, `make` / `change` / `pack`, about 1-2 generations each), packed
  into `fx-staff-32/48/64/96.png` (one per cell size) (`kind: "fx"`, the entry's `fps` per anim and `loops` = anims that repeat; `anim.ts`
  `fxLen`/`fxFrame` read them when the hand-timed table has no row). Recipe `'fx'` with `play`: `wall` (a segment
  per square across the aim, ground-anchored, at most 12), `area` (seven copies filling r squares), `on` / `self`
  (on the target / caster), `shot` (projectile + `sprite2` impact); a `'cone'` with `sprite` plays it along the
  cone (at most 5 rows). Looping sheets play for `dur` ms and fade out. The staff powers' sheets (`STAFF_FX`:
  staff_striking ... staff_adornment) are made but wired by the item-charges work. Theme: `theme.css` = the pixel-art UI kit (`assets/ui/1x`, made in
  `art/ui`, see its README) shown with CSS `border-image` 9-slicing at 2x (`--s`), pixelated; font
  DotGothic16 by default, nine to pick from (`client/src/fonts.tsx`, localStorage `verge.font`,
  font-size-adjust evens sizes). On/off controls are switches, never buttons (`client/src/toggle.tsx`: `Toggle` = recessed
  track + knob, role switch; `Segmented` for exclusive states like Dis | Normal | Adv; native checkboxes drawn the same
  in theme.css; DM tool slots with `toggle` get a lamp); `DieButton` shows `icon_dice_d<N>`. Player screen: status plaque under the turn order
  (condition icons) in `.hud-top` (the shop/loot prompt is portalled in under the plaque; the canvas
  narration banner is placed under its bottom each frame, effects.ts `bannerTop`), the BG3-like bar: portrait + HP (opens the sheet), tabs Custom / Actions / Bonus /
  Free / Reactions (economy gems on theirs) over a fixed 3 x 10 grid of square slots with our 40 px pixel
  icons at 1:1 (`client/src/icons.ts`: a spell uses `icon_<snake name>` when drawn, throwables `icon_throw/flask/rock/torch/oil`, else the OURS name list, falling back to borrowed item icons);
  the bar sets `--s: 2px`, so its frames, slots, tabs and buttons draw at 2x (56 px slots) and read clearly.
  Custom is drag & drop, saved in localStorage `verge.bar.<charId>` (`client/src/player/barLayout.ts`,
  tested); BG3-style tooltip (damage range from `player/dice.ts`, stat/damage symbols from elements.json);
  sheet (C) and inventory (I) drawers, options menu (Esc, top right), log tab (`player/logpanel.tsx`: hover
  tab, or pinned = fixed panel dragged by its header / resized by the corner grip, double-click resets; pin, place,
  size in localStorage `verge.logPanel`, clamped to the window by `player/logGeo.ts`, tested; the DM's log is docked,
  no panel); the bar retracts (H; a `.bargambit` tab stays by the handle, same disabled rule as the bar's Gambit:
  in a fight only on your turn with charges left, the DM's compact bar ignores the turn)
  and publishes `--bar-h` (toasts and dice sit above it); spell-slot gems; Dice tray; Talk opens the say
  box addressed to the target (`say {to}` -> "Wen → Snikkle"). Sheet (`CharCard`, `sheet.css`): hover
  tips for everything, dice preview on rollables. Dice overlay (`client/src/dice/`): three.js dice
  rendered small and scaled up pixelated, 4 canned tumbles, the server's number written over the die.
  Map: events of a walking token wait for its walk, and tokens keep their shown HP/pose until their
  queued events have played (walk, swing, number, then the fall); zoom rests on pixel-perfect steps.
  Token right-click menu (`client/src/tokenmenu.tsx`, map prop `onTokenMenu`; right-click while aiming
  still finishes/cancels the aim): `TokenMenu` renders `MenuItem[]` (submenus drill down, inline amount
  field, two-click confirm, keyboard); `dmTokenItems` (existing actions + `setSide`) and
  `playerTokenItems` (from `hotbarOf`, same `use` path and Talk handling as the bar).
- **Items, shops, loot, equipment:** `shared/items.ts` = PHB item data (en/de names spread into the
  dictionaries as `item.<key>`, `ico` = icon name: client tries `icon_item_<ico>`, `icon_<ico>`, then the
  borrowed icons) and helpers for the free-text inventory (`parseLine` "Name (3)", loose `findItem`
  "Rusty longsword" -> longsword, "+1 Shield"); gold stays a gp number (decimals = sp/cp, `coins`).
  `shared/equip.ts`: `Sheet.equip` (slot -> item name; unset = `guessEquip` from inventory + attacks),
  changes are incremental (AC/speed move by the armor's difference, only changed hands' attacks swap,
  unequipped attacks wait in `Sheet.stash`), so campaign numbers never jump (tested on the real PCs);
  off-hand attacks have `Attack.hand: 'off'` (bonus action). `server/shop.ts`: shopCreate/Update/Open/
  Close/Remove, buy, sell, giveItem/takeItem/giveGold/takeGold (character or loot pile = marker token with
  `Token.loot`; players only from piles within 5 ft and to PCs), splitGold, lootPile, dropItem, equip,
  unequip; `GameState.shops`, players see only open ones meant for them (view.ts). Potions: hotbar
  `item:<key>` (`server/rules/items.ts`; `settings.potionBonus`). MCP: `server/shop-mcp.ts`. Client:
  `client/src/shop/` (Bag = Inventory, Equipment paper doll, Trade = trade/loot windows + prompt, DmTrade
  tab). Shortcuts: piles are initials markers (no chest sprite), equipping costs no action, unskilled
  armor/heavy STR only warn (speed -10 applies), Unarmored Defense isn't recomputed when armor goes on.
- **Equipment rules** (PHB 2014): helpers in `shared/gear.ts`, play in `server/rules/gear.ts`, texts
  `shared/i18n/gear.*.ts`. They apply to PC sheets with `Sheet.gearRules` (set by character creation and once on load
  in `store.migrate`, which also gives a PC with a bow and no arrows 20 via `ensureAmmo`; test fixtures without the
  flag keep the old behaviour) and to NPCs. Ammunition: `ammoKind` (bow/crossbow/sling/blowgun) -> inventory lines
  (`ammoLines`), `combat.ts weaponAttack` refuses `err.noAmmo`, spends one (`resources['ammo:<name>']`), the picked line
  is `use.item` (bar `picks` when several kinds; magic ammo adds its +N); `endCombat` -> `recoverAmmo` gives half back.
  NPCs without ammo in the bag shoot unlimited. Loading: `Economy.loaded` (costs a loading weapon fired with this
  turn), refused `err.loading`, `hotbar.loadBlock`; Crossbow Expert skips crossbows. Versatile: `weaponsOf` maps
  attacks through `versatile()` (bigger die with the other hand free, `Attack.oneHand` keeps the one-handed damage
  for throws). Thrown: `landThrown` takes one from the bag (`dropMissing` unequips the last) onto a `loot.thrown`
  pile on the target's square (beside it on a miss); `takeItem` from such a pile re-equips into a free main/ranged
  slot; `returns()` (Dwarven Thrower, "of returning") keeps it. Components: `COMPONENTS` (spell -> item key, pricier
  alternatives, consumed) with the items in `shared/items.ts` (`mc(...)`); slot casts by PCs only (`use`: not
  innate/item/scroll), `err.noComponent`, `useComponent` after success. Nonmagical: resist/immune lists may hold
  `nonmagical <bps>` (`statblock.listHas`, `NONMAGICAL`, parser keeps "from nonmagical attacks", Creature Editor
  cycles it); `Hit.magical` from `magicalAttack` (magic item/+N, Magic Weapon, Shillelagh, monk 6, moon druid 6,
  "Magic Weapons" trait); spells always count. Give potion: `act:feed` (target ally within 5 ft, `picks` = potion
  keys) -> `items.ts feedPotion` -> `drink(..., to)`. Shortcuts: silvered/adamantine aren't tracked (counts as
  nonmagical), "Diamond worth 300 gp" typed by hand reads as a plain gemstone (use the catalog item), opportunity
  attacks with a loading weapon aren't counted.
- **Magic items** (every DMG 2014 item + Xanathar's common ones, 382 with the healing potions):
  rows in `shared/magic/data.ts` (key, en/de name, rarity, DMG type, attunement `true | 'caster' | 'cls:a,b' |
  'align:good' | 'race:dwarf'`, options: `base` item copied (weapons, armor, staffs = quarterstaffs), `plus`,
  `wear` slot, `fx` passives, `rider`, `vs` creature types, `crit`, `charges`, `spells`, `potion`, `use`,
  `book`, `scroll`), expanded into ItemDefs by `shared/items.ts` (price by rarity, consumables half; `ico` =
  key with _ so the icon is `icon_item_<ico>`, `ico2` = the base's / type's icon until drawn); descriptions
  `item.<key>.text` in `shared/magic/text-*.ts`. `findItem` matches a whole catalog name before stripping +N;
  `matchItem` is the loose lookup for names the DM / AI type. Rules: `shared/magic.ts` (`activeItems` = worn or
  held, carried if it fits no slot, and attuned if needed; `itemFx` = combined passives incl. potion conditions
  `resist:<type>` / `setab:str:21`; `syncItems` after every action in `table.act` moves AC, speed, set/raised
  scores (`shiftAbility`: saves, skills, init, weapon attacks, HP) and max HP by the difference to
  `Sheet.itemFx`; `Sheet.attuned` max 3, dropped when the item leaves). `statsOf` adds spell DC / attack /
  proficiency, `darkvisionOf` item darkvision. `server/rules/items.ts` = item use (potions as an effect
  `item:<key>` on the drinker, item spells via `castSpell` `fromItem` {level, dc, atk, noConc}, scrolls, Pearl of
  Power, manuals) + a hook module after the feats (riders / slayer dice / crits, resistances, save and check
  bonuses, condition immunity, Ring of Evasion, Scarab of Protection, armed Staff of Striking / Withering
  charges spent in `hit`, dawn recharge on a long rest; combat.ts keeps `chg:` resources). `charges.gone` = the
  last charge always ends the item, `charges.into` = what it turns into (Wand of Scowls <-> Smiles, Ring of
  Three Wishes -> "Plain ring"). Charged items without a spell: `shared/magic/powers.ts` (POWERS: one Power
  per bar entry `item:<key>` or `item:<key>@<mode>`; picks sent as `item`, `pickCost` = the pick is the
  charges, `arm` = a free toggle storing `arm:<key>[@<mode>]` for the next hit, `per` = daily uses instead of
  charges in `iday:<key>[@<mode>]` (an arm spends it on the hit), `toggle` = a second use ends it for free,
  `cost: 0` = free, `out` = an entry only while the item is a creature, listed from the user's effects) resolved
  by `server/rules/item-powers.ts` (attack + push, saves -> conditions as an `item:<key>` SpellEffect with repeat
  saves, `blast` = one roll, save for half, optional condition, summons through control.ts `summon` with item
  groups in shared/summons.ts, Wand of Wonder's d100 through `castSpell`, Cube of Force faces as `cube:<n>`
  conditions checked in spells.ts `spellHooks.block`, Wand of Enemy Detection as a secret log line with
  `LogEntry.for` = the user's player, who sees it in viewFor; the rest logs for the DM). Daily / free ones:
  Staff of Thunder and Lightning (Lightning / Thunder / both armed per mode, spent in items.ts `hit` on a melee
  hit, Thunder's CON 17 stun as a `timed` condition ending at the end of the wielder's next turn; Lightning
  Strike = `inArea` line 120, Thunderclap = 60 ft, deafened as an effect), Javelin of Lightning (line to the
  target, then `attackRoll` + 4d6 lightning), Boots of Speed (condition `speedy`: speedOf doubles, not stacking
  with haste; items.ts `attack` gives opportunity attacks disadvantage), Staff of the Python (a Giant Constrictor
  Snake from group `python`; the staff leaves the bag, `pythonBack` = bonus action, re-attuned if it was;
  `itemsAfter` in table.act destroys it when the snake dies), Staff of Adornment (log + sheet). Hook module
  extras: Sword of Wounding (`wounds` / `woundHp` in the target's resources: `turnStart` bleeds 1d4 per wound
  then CON 15 ends them; core `heal` stops at max - woundHp; rests clear both, the end of a fight clears the
  wounds), Ring of Regeneration (`itemsFightOver` from combat.ts endCombat and short rests heal 1d6). Staff
  sheets as `fx` events: `staff_thunder` on each creature struck (plus the `lightning bolt` line look),
  `staff_python` on the snake, `staff_adornment` on the user. `saveRoll(..., from {spell, by})` tells hooks what a save is against
  (RollInfo / SavedInfo `spell`, `by`). Hotbar `itemEntries`: `item:<key>`, `item:<key>@<mode>` and
  `item:<key>|<spell>`; the bag's **Use** lists an item's entries and sends the targeted / picked ones to the
  owner's bar (window event `USE_EVENT`, client/src/player/bar.tsx). Actions grantItem / ungrantItem /
  attune, shop `addMagic`; MCP `grant_item`, `ungrant_item`, `attune`, `list_items` (magic, rarity, details);
  client `client/src/dm/GiveItem.tsx` (token menu, card) and `dm/DmInventory.tsx` (the DM's "Inventory..."
  window: the player's Bag + doll for any character; the server's `controls()` already lets the DM act), tooltip in `shop/itemui.tsx`. Description-only (the DM
  adjudicates): items without mechanics fields (Bag of Holding, Deck of Many Things, Sphere of Annihilation,
  sentient weapons, summoning items, most artifacts) and parts of others. Shortcuts: charges and daily uses
  count per creature and item kind (`chg:<key>`, `iday:<key>|<spell>`); the talismans don't know alignment (a secret line asks the
  DM); no secret doors or traps (Wand of Secrets asks the DM); flying, gaseous form, growth etc. are
  conditions the engine doesn't move by; items casting spells above 6th level only describe them;
  Adamantine also stops a natural 20 from auto-hitting; a manual's raised maximum is 22; Boots of Speed run their
  10 minutes in one go (stopping early loses the rest); the python's staff comes back into the bag (not dropped
  where the snake was), Constrict's grapple is the DM's; Sword of Wounding counts the rolled damage (up to the HP
  left) and wounds stop bleeding when a fight ends; Ring of Regeneration heals at the end of a fight and on short
  rests (no clock), lost body parts are the DM's; a thrown Javelin of Lightning stays in hand.
- **Fine grid** (`shared/grid.ts`, tests `tests/fine-grid.test.ts`, e2e `fine-grid.spec.ts`): a scene with
  `grid.feet = 1` has 1 ft cells (the scene editor's Fine grid switch, `sceneUpdate {fine}`, MCP
  `create_scene fine`). `Token.size` is in cells of the scene: `sizeCells(squares, grid)` (medium 5, large
  10, tiny 3; statblock `sizeSquares` tiny = 0.5), `cellsToSquares` back (core `sizeSq` for size-category
  checks, `cellsFor` for new tokens). Distances: `boxFeet` (5 ft scenes: squares counted, next to = one
  square; fine: the 5 ft squares rule, straight line between the edges rounded + 5, touching = 5, overlap = 0; the
  user chose this over gridless touching = 0 for now and wants to be asked again later), `cellFeet` (point to point),
  `pathFeet` (fine: sqrt 2 diagonals, rounded once). Rules convert at the edges: core `gap` = boxFeet,
  `adjFt(s)` (nearFt) for every "within 5 ft / next to" check (never `ftPer`, which is feet per cell for
  pushes and walks), `pointFt` for a spell point or landing, `inArea` counts any part of a token on fine
  scenes. `convertScene` switches a scene (x5 / /5: tokens, walls, low, fog, entry, lights, drawings);
  `switchScene` resizes PCs for the new unit. Wire: `packScene` / `unpackScene` run-length pack walls, low,
  fog and vis of scenes with 4000+ cells (app.ts `stateFor`, client net.ts, tools/bot.ts); the state itself
  keeps "x,y" lists. Performance on 200 x 150 cells (asserted < 150 ms, target 50): collision on a cached
  typed wall grid + summed-area table, vision on a cached wall grid with one eye cell per token (boxesSee:
  centre + corners), monster turns rate every 5th cell; measured move 11-16 ms, monster turns 3-10 ms, far
  path 10-21 ms, fresh vision 6 ms. Client: `unitPx` (px per 5 ft) scales sprites, effects, zoom and the
  walk pace; grid lines every 5 ft; click-walk centres the token on the clicked foot (stage `cornerAt`);
  movement range from shared `reachable` (around walls); brushes 1 / 5 / 15 ft; darkness overlay 2 px per
  cell. shortcut: spawn brush and DM drops place the token's corner at the clicked cell.
- **Display units** (`shared/units.ts`, client `units.tsx`, tests `tests/units.test.ts`): feet or metres
  (1 ft = 0.3 m), display only. `t()` / `tm()` run `distText` over every text (N ft / feet / -foot / Fuß,
  ranges "80/320 ft", "30 x 40 ft"), `fmtDist` / `distNum` for bare numbers; `english()` and the AI stay in
  feet. Default by language (de: m, decimal comma), the Units switch next to LangPicker saves localStorage
  `verge.units` (`?units=`). Free texts shown outside t() need `distText` (sheet features, creature senses,
  spell area line, throw hint); number inputs convert both ways (creature speed, scene editor scale).
- **Collision** (`shared/collision.ts`): `Scene.walls` = blocked squares "x,y"; moves take the straight
  line if clear, else an A* path (8-way, no corner cutting); approach and monster turns path around
  walls (and closed doors, see Doors); a player's fighter in a fight also walks around enemies and never stops on a
  creature (`crowd`: allies passable, a foe only 2+ size steps apart; `err.occupied`; the client's reach overlay uses the
  same); the human DM may drag anywhere; MCP `set_walls`. `Scene.low` (a subset of the walls: tables,
  counters) blocks movement like any wall but not sight (vision.ts drops them from its wall set; they give
  half cover in `coverOf`); action `walls {low}`, ToolsBar brush `low`, MCP `set_walls low`. Only WASD leaves tokens between squares, and players have no WASD in a fight (`err.noWasdInCombat`);
  `approach` (walk into range) always ends on the nearest free whole square in range, and loading a save
  (`server/store.ts` migrate) rounds every token to its square.
- **Doors** (`shared/doors.ts`, `server/rules/doors.ts`, client `map/doors.ts`, tests `tests/doors.test.ts`, e2e
  `doors.spec.ts`): `Scene.doors` = `Door {id, cells, open?, locked?, known?}`, cells like walls (a fine-scene
  door is a row of cells), the list replaced on every change. `blockingWalls(sc)` (collision.ts, memoised per
  walls + doors list) = walls minus every door cell plus closed doors' cells; the typed wall grid (collision) and
  vision's wall grid cache on it, so paths, sight, light and fog follow doors at fine-grid speed. Actions `door
  {door | x,y, char?, open?, locked?, scene?}` (players: their acting PC, a door within `nearFt` by `doorGap` =
  boxFeet, so touching on fine scenes; in a fight only on their turn, free: no economy spent (shortcut: the one
  free interaction per turn isn't counted); `err.doorFar`/`noDoorNear`/`doorBlocked`; a locked door is a logged
  try that sets `known`, not a refusal, so the lesson survives rollback; DM side without `char`: any door,
  `locked`) and `doors {scene?, add: groups of cells, remove, open?, locked?, clear?}` (DM; `editDoors` regroups
  touching cells 8-way, a group keeps the id/state of the old door with most cells). Hotbar `act:door` (Free tab,
  nearest door, combat.ts `common`). Players get `locked` only when `known` (view.ts `playerDoors`). Doors are not
  run-length packed (few); `convertScene` scales them (a square -> 5 x 5 cells), `sceneUpdate` clips them,
  `migrate` drops broken ones. Client: drawn for everyone as pixel art over the darkness (1 art px = 1/16 of
  5 ft; closed leaf, open posts + swung leaf, padlock), a click opens/closes (stage `toggleDoor`), right-click
  `onDoorMenu` -> `doorItems` (DM: lock/unlock/remove), DM brush `door` (ToolsBar, walls group), Erase also
  removes doors. Not built: thieves' tools / checks on locks, secret doors, doors that block only one way.
- **Named areas and prepared fights** (DM-only; view.ts drops `Scene.areas` / `Scene.encounters` for players;
  tests `tests/areas.test.ts`, `tests/encounters.test.ts`, `tests/mcp-areas.test.ts`, e2e `fights.spec.ts`):
  `Scene.areas` = `Area {id, name, cells}` (`shared/areas.ts`: `areaOf` loose name match, `areasAt`, `boxInArea`,
  `spotsIn` = free spots in a cell set, wholly inside if they fit, else around via `arrivalSquares`; `clipAreas`
  for a smaller grid; `convertScene` scales them). Actions `area {scene?, id|name, cells?, add?, remove?, rename?}`
  (exact id/name edits, else creates; no cells left = removed) and `areaRemove` (refused while a waiting fight
  uses it) in `server/areas.ts`. `Scene.encounters` = `PreparedFight {id, name, groups [{libraryId, count, area |
  cells}], hidden?, tactics?, trigger? {area} | {door}, narration?, done?}`; `server/encounters.ts`:
  `encounterPrep` (new, or merge into `id`), `encounterRemove`, `encounterStart` (active scene only; checks
  everything first, then `core.placeToken` per creature (table.ts exports `core`), `startCombat` with the visible
  living bodies + the new ones (hidden ones too), or `joinFight` during a fight, `tactics` (appended to a running
  fight's), `narrate`, `done`, a secret `log.fightStarts`). Triggers: table.ts `act` takes `triggerSnap` before
  the handler and runs `fireTriggers` (as the DM) after it: a PC newly inside the area, or the door newly open;
  only fights armed with the same trigger before the action (preparing one with PCs inside doesn't fire it), not
  while `settings.prep`; a scene switch counts arrivals as entering. A fired trigger forces an undo step even for
  `move` (NO_UNDO), so one undo takes back the move and the fight. Client: `client/src/dm/FightsPanel.tsx` (the
  Fights tab in `Browse`), Brush mode `area` (+ `area` name, shape `rect`: wallshape.ts accepts it, no
  thickening), `client/src/map/areas.ts` `AreaLayer` (outline of border edges + name, DM only, over the doors).
  Texts `shared/i18n/fight.{en,de}.ts`. Shortcuts: the trigger reason in the log is English; the DM editor only
  places groups in areas (cells per group come from the AI and are kept as they are).
- **Fight difficulty** (tests `tests/difficulty.test.ts`, `tests/mcp-difficulty.test.ts`, e2e `difficulty.spec.ts`):
  `Settings.difficulty` story / normal (default, `difficultyOf`) / hard / brutal; `shared/difficulty.ts` maps each
  to a band of adjusted XP over `shared/encounter.ts` (`targetOf`: story easy..medium, normal medium..hard, hard
  hard, brutal deadly..1.5x deadly = `DEADLY_CAP`), `partyLevels` (living party-side PCs, those in the order
  during a fight), `fightFoes` (living enemy NPCs in the order, else on the scene), `rateTable`, `kinOf` (3 same
  creature or first name word, 2 same type subtag, 1 same type), `planScale` (one kind repeated or two kinds, at
  most 8 adds / 24 foes, CR up to max(party avg level, strongest present); score = kin, few adds, near the band's
  middle; never past the band's top; else the closest from below), `suggestion`, `ratingLine`,
  `difficultyHeader`. `server/rules/difficulty-log.ts` `logDifficulty` (called in `startCombat`, so prepared
  fights too): a secret `log.difficulty` line (`_rating`, `_verdict` keys; the adds are names, " / " between the
  two options). `server/difficulty.ts` `scaleFight {fight?, scene?}` (DM side, buffered; spread into
  `encounterHandlers`, no table.ts change): a prepared fight's groups grow (same libraryId +1, else a new group in
  its closest kin's area/cells), or new tokens via `core.placeToken` next to their closest kin (cells within 3
  squares in line of sight of it, unseen by the PCs first, `spotsIn` ordered; hidden if the kin is; `joinFight`
  for hidden ones in a fight); refused `err.scale.onTarget` / `noFit` / `noFoes` / `noParty` (no empty undo step);
  secret `log.scaled`. MCP: `scale_fight` (encounter-mcp.ts; heavy: dispatch, live, worker, MAP_TOOLS), header
  piece in look_at_table's first line, the rating line in its combat block, `encounter` prints the target and a
  suggestion, `rateFight` (list_encounters, prepare_encounter) says BELOW / on / above. Client
  `client/src/dm/DifficultyTag.tsx` (`FightDifficulty` under the initiative header during a fight,
  `PreparedDifficulty` in the Fights tab; Scale button when below), select in `TableRules.tsx`; texts `diff.*` in
  `shared/i18n/fight.{en,de}.ts`. AI instructions: connect prompts (full; heavy live and worker), dm skill,
  start_combat / set_tactics descriptions.
- **Enemy sense** (`server/rules/tactic-hint.ts`): `foeScore` (out of move + reach = 1000 + distance; else 0.3 per
  square minus bloodied 1..3 at half HP or less, minus 3 concentrating) is monsterTurn's last sort key, after
  the "casters" / "weakest" keywords (equal foes: the nearest, as before). `tacticHint` is appended to an NPC's
  `Turn:` event line for the AI (two best targets with why: concentrating, % HP, caster, low AC; ranged: keep
  distance; else flank (if the rule is on) / gang up; at 25% HP or less: retreat unless fanatical). Not built:
  "upgrades" (swapping creatures for stronger ones) when scaling, removing creatures from a fight above the
  target, a rating tag before the fight starts (the AI gets `encounter`; the DM sees it once it starts).
- **Running** (Shift): `move {run}` adds `run: true` to the `walk` event (also through `provokingWalk` / `walk()`).
  Clients play `run_*` at `fps.run` (`cellFor`, falling back to `walk_*`); out of a fight they draw it at
  `RUN_PACE` (2x, `client/src/map/stage.ts`), WASD included. Rules unchanged: no speed limit out of a fight, same feet in one
  (the user chose "look + faster outside fights", 2026-11-24). Test `tests/run.test.ts`.
- **Opportunity attacks** (`server/rules/opportunity.ts`): `provokingWalk` walks a token and splits the
  path where the creature whose turn it is leaves a hostile's reach (not Disengaged; pushes/teleports don't
  go through it). Used by `move` (click and WASD; free positions count by the square they're on), `approach`
  and monster turns. Monsters/AI-run PCs swing at once (tactics "no opportunity attacks" hold them back); an
  online player's PC gets `Character.ask` with `oa` (the rest of the path, `then` = the paused
  `use`/`monsterTurn` to run again); `react` (spells.ts `answer`) hands it to `answerOpportunity`; the turn's
  end declines. The attack goes through `weaponAttack(..., opportunity)`, class hooks see `x.opportunity`.
  `resumeWalk` continues a paused walk once nobody is deciding (opportunity or readied action).
- **Core actions** (`server/rules/bactions.ts`, a hooks module in classes.ts `all()`; `battleAfter` runs after every
  action in table.ts; tests `tests/bactions.test.ts`, `tests/mcp-bactions.test.ts`):
  - Grapple (`act:grapple`, counts as an Attack-action attack in combat.ts `use`): `Character.grappledBy` + 'grappled'
    on the target, 'grappling' on the grappler (speedOf halves it); `moveHooks.drag` (core.ts `walk`, table.ts
    `move`) drags it along; `syncGrapples` ends it (grappler incapacitated, out of reach, a condition removed).
    `act:escape-grapple`, `act:release`. Monster AI: tactics/features matching /grappl/ grab first; a grappled
    monster with nothing to hit escapes.
  - Ready (`ready` action, bar form; `act:ready` itself only refuses): `Character.ready` {action, trigger, who,
    text, slot, effect}. reach/range: `readyStops` inside `provokingWalk` (pause like OA, `ask.ready`); attacks:
    the `attacked` hook marks `ready.fired`; acts: the chosen creature's economy shows it acted (battleAfter /
    turnEnd); other: `readyFire` (DM). `fireReady` restores action/movement, spends the reaction; spells via
    spells.ts `readySpell` (slot now, a `held` concentration effect). Lapses at its turn start.
  - Surprise: combat.ts `startCombat` calls `surprisedAt` (DM list, pre-marked 'surprised', or hidden attackers'
    Stealth vs passive Perception); turnStart/turnEnd here (rogue.ts no longer drops it). speedOf: 0.
  - `seenClearlyBy` (Hide refused), Help's `_helpvs:<token|check>` resources (core.ts `helpFits`/`dropHelp`).
  - Exhaustion: core.ts `setExhaustion` (HP max via `resources.exhHp`), effects in speedOf and the hooks here
    (moved out of the barbarian module); handler `setExhaustion`.
  - Dash stacking: core.ts `addDash` ('dashing', 'dashing:N'; shared/spells.ts `dashesOf`). Crawling:
    shared/collision.ts `moveCost` and `reachable(..., crawl)` (+1 per step, so 3x in difficult terrain).
  - DM difficult terrain: `Scene.rough` (walls handler `rough`), syncZones adds it to `difficult`.
  - Cover on DEX saves: spells.ts `saves(..., origin)` -> `coverOf`, added via saveRoll's `from.cover`.
- **Line of sight, light, vision** (`shared/vision.ts`, rules in its header): supercover LOS between square
  centres (a sealed diagonal corner blocks), `coverOf` (+2/+5 AC, used in `attackRoll`), `Scene.light`
  (bright/dim/dark), `Scene.lights` (DM, action `light` in `server/light.ts`, MCP `set_light`), carried
  light (inventory torch/lantern, condition `light`), darkvision (senses, features, race). Attacks and
  token-targeted spells refuse `err.noSight`; unseen target = disadvantage, unseen attacker = advantage;
  monsters target whom they see (all foes when they see none) and only plan shots with LOS. `visionFor`
  (memoised) -> `view.ts`: players get only NPC tokens their PCs see and `Scene.vis` (digits per square),
  events per player; out of combat, moves on a scene with walls or darkness send full states (vision
  changes). Client `map/vision.ts`: dark overlay (8 px per square, smooth upscale, ordered-dither alpha
  steps), greyscale map under darkvision-only squares, explored memory in localStorage
  `verge.explored.<scene>|<who>`, placed-light markers and the "preview as" store for the DM (ToolsBar
  slots `light`, `lightLevel`, `vision`).
- **Fights in the dark** (`server/sight.ts`, tests `tests/sight.test.ts`): `liftFog` runs after every
  action (`table.act`) and adds the squares all PCs on the scene see to `Scene.fog.revealed` (only where
  `visionMatters`; off with `Scene.fogManual`, action `fog {auto}`, MCP `set_fog auto`, ToolsBar slot
  `fogAuto`). Players' `Scene.vis` is zeroed under fog (no grey darkvision map under the DM's fog).
  `giveAway` (from `attackRoll` and `castSpell` with a target/area) sets `Token.seenAt` on an NPC: players
  get that token while it stands on that square (view.ts `tokenVisible`; cleared by a successful Hide and
  `endCombat`), so they can click it; advantage for the unseen attacker stays. `sightWarning`/`unseenFoes`
  (enemies that see a PC while no PC sees them) -> MCP: a line in `look_at_table`, always in the
  `start_combat` result, in `wait_for_events` when the DM starts a fight, and in any result during a fight
  when the list changes. shortcut: a long click-walk lifts fog only where it stops; an attack's anim event
  can reach a client a tick before the state carrying the newly shown token.
- **Scenes as content** (`server/scenes.ts`, `shared/scenes.ts`, `client/src/dm/SceneEditor.tsx`): DM-only
  `POST /api/maps?name=` (raw body, 25 MB, type by magic bytes, random sanitized name) stores pictures in
  `saves/<campaign>/maps/`; `/c/*` serves the seed folder first, then the save folder. Actions `sceneAdd`
  (grid fitted to the picture by `gridFit`, `fog`, `walls`, `low`, `entry`, `activate` + `party`, `request`
  marks an `aiRequest` done), `sceneUpdate` (name/grid/entry; walls, low, entry, fog and tokens clipped to a
  smaller grid), `sceneRemove` (not the active scene; characters stay). MCP `create_scene` (image_path or
  base64, cols/rows or grid_size, entry, request), `set_entry`.
  The editor draws its own canvas preview (works for scenes that aren't active, players see nothing);
  `autoWalls` (dark/edge-heavy squares vs the map's median / calm-floor quartile) only suggests walls, and
  `splitFurniture` sorts them: 8-way groups touching the picture's edge, 16+ squares or spanning half the
  longer side are walls, smaller islands are low furniture (the playtest tavern's tables became sight-
  blocking blobs). The editor's click cycles wall / furniture / none; **Set entry** picks `Scene.entry`.
  **The AI's map tools** (`server/map-mcp.ts`, `server/mapview.ts`, tests `tests/mcp-map.test.ts`): `view_map
  {scene?, region?, every?, max?}` returns MCP image content (PNG, long side <= 1500 px; a region zooms up to 48
  px per cell): the picture cut to the grid by sharp, a dark margin with cell numbers (3 x 5 pixel digits drawn
  into the raw pixels, no fonts), grid lines (5 ft blocks on fine scenes), walls / low / doors / locked / tokens
  tinted. `suggest_walls {scene?, apply?}` runs `autoWalls` + `splitFurniture` on the picture server-side
  (sampled 8 px per square or 5 ft block) and replaces walls + low. `set_walls` and `set_doors` take shapes
  (`CellShape` in shared/doors.ts: "x,y", "x1,y1-x2,y2[-...]" 4-connected lines/polylines, `{x,y,w,h,outline?}`;
  a shape fully off the grid is refused). Tools return `ToolOut` (text or text + image). app.ts passes `mapFile`
  (a /c/ URL -> seed or save file). sharp is required lazily (`loadSharp`): if it fails only these tools refuse.
- **Bring the party** (`switchScene` in `server/table.ts`, `arrivalSquares` in `shared/scenes.ts`): action
  `scene {id, party}` (party defaults on; also `sceneAdd activate`) moves the PC tokens of the old scene to
  the new one (a stale token of the same PC there is dropped): from the entry (or the middle; a blocked
  start moves to the nearest open square), nearest squares by walking steps then distance, so nobody lands
  behind a wall, never on walls or other tokens, big tokens fit. NPCs stay. DM: **Bring the party** checkbox
  in the top bar (localStorage `verge.bringParty`, used by every switch button via `switchToScene`); MCP
  `scene bring_party`. shortcut: the entry shows only in the scene editor, not on the DM's map.
- **Scene ready check** (`server/sceneready.ts`, client `client/src/sceneready.tsx`, tests `tests/scene-ready.test.ts`,
  e2e `scene-ready.spec.ts`): `scene` and `sceneAdd activate` call `askSceneChange` first: with
  `Settings.readyCheck` not false and at least one `waitedFor` player (online, let in, `charId` of an existing
  character, not an AI `seat`), the switch is stored as `GameState.sceneChange {to, name, by, party, ready,
  startedAt}` (log `log.sceneAsk`) instead; otherwise it switches as before and drops any waiting change
  (`now: true` forces that; switching to the active scene does nothing). Actions: `sceneReady {ready?}` (players,
  always for themselves; the last one switches), `sceneGo` / `sceneCancel` (DM side), `sceneSettle` (DM side, used
  by `settleSceneChange`, which app.ts `broadcastState` runs before every broadcast: presence changes - socket
  close, seat timeout, kick - finish a change nobody unready is left for; a removed target scene drops it). The
  switch itself is `core.scene` with `now` as the asker (log `log.sceneGo` then `log.scene`); while a fight runs it
  keeps waiting. Players get `sceneChange` through view.ts's `...s` (name only, no scene); the stream's allowlist
  leaves it out. UI: player card in `.hud-top` under the status plaque; DM card over the top centre of the map;
  Settings switch "Players confirm scene changes". MCP `scene` / `create_scene` take `now` and append "Waiting for
  the players to be ready: ..." (`withWait`); `look_at_table` has a "Scene change waiting" line. app.ts clears every
  saved `Player.online` at start, so a change left waiting over a restart switches on the first broadcast.
- **Hit dice and the short rest** (`shared/hitdice.ts` pool + healing math, `server/rules/hitdice.ts` handlers, client
  `client/src/restcard.tsx`, texts `shared/i18n/rest.*.ts`, tests `tests/hitdice.test.ts`, e2e `hit-dice.spec.ts`):
  one pool per sheet (no multiclassing in Verge): class hit die x level, or a library template's `hpDice` ("4d8+4")
  for an NPC copy without a class; none while in a `form`. Spent = `Sheet.hitDiceUsed` (store.ts `migrate`: missing =
  0, clamped). A die heals roll + CON, at least 0 (Durable: at least 2 x CON, min 2; an attuned Periapt of Wound
  Closure doubles), capped by core `heal` (which now returns the HP gained and takes `quiet`). combat.ts `rest` ends
  with `restDice`: long = half the total back (min 1); short = creatures without an online human holder (`holderOf`
  + online, not lobby, not a `seat`) auto-spend one die at a time while the next die's average overheals by at most
  half a die; each hurt creature with dice that an online player holds goes into `GameState.rest {chars, done, song,
  sang, spent, startedAt}` (public, through view.ts `...s`). Actions: `spendHitDice {char?, n?}` (players: only
  creatures they hold, only inside the window; DM side: anyone, any time out of a fight), `restDone {char?}`,
  `restEnd` (DM side). The window closes when every char is done (Done, full or out of dice), on `restEnd`, on
  `startCombat` or the next rest. Song of Rest: the best resting singer's `songDie`, rolled once per creature on its
  first spent die in that rest (bard.ts' stand-in is gone). Log `log.hd.spend1/spend` ("Haruhiro spends 2 hit dice:
  +11 HP (14/20)."), `log.hd.song`, `log.hd.waiting`, `log.hd.over`. UI: player card in `.hud-top` (− / +, dice left,
  range from `dieRange`, Spend / Done), DM card under the scene ready card (who spends, End rest), sheet line under
  the HP bar. MCP: `rest` answers with the spent dice and `restLine` (also in `look_at_table`), `rest kind=end`,
  `spend_hit_dice {char, n}` (heavy: live role); `look_at_table` token lines show `HD 2/3 d8` for the party, the
  seat look shows the AI player's dice (seats auto-spend).
- **Time of day** (`shared/time.ts`, `server/time.ts`, client `client/src/time.tsx` + `dm/TimePicker.tsx`, texts
  `shared/i18n/time.{en,de}.ts`, tests `tests/time.test.ts`, e2e `time.spec.ts`): `GameState.time = {of?, text?, day?,
  n?}` (`of` one of `TIME_OF`: dawn ... midnight; `text` the DM's words, max 40, one plain line, shown instead of
  the preset; `day` 1+; `n` counts changes and stays after a clear, so a client announces each change once and
  never on load). Unset / only `n` = no banner (`hasTime`). Action `setTime {of?, text?, day?, addDays?, clear?}`,
  DM side only (`err.timeDmOnly`): a field left out stays, ''/null/0 drops it, a preset drops the text and a
  text the preset, `addDays` is relative (the DM's - / + use it so quick clicks never send a stale day); no
  change = no log line; else a `sys` log line (`log.timeOf` "It is evening.", `log.timeDayOf` "Day 3, evening.",
  `log.timeText`, `log.timeClear`...). Public: players get it through `viewFor`'s spread, the stream's
  `partyView` lists it. `migrate` keeps only valid fields. MCP `set_time {of, text, day, add_days, clear}` (heavy
  role live), a `Time:` line in `look_at_table` (`timeLine`), the long `rest`'s answer adds it. Client:
  `TimePlaque` (sun / moon `icon_lib_nature_*` per preset, none for own words) at the top of the player's
  `.hud-top` (above the turn order), on the DM's map (`.dmtime hud-top`, so the canvas narration banner goes
  under it) and in the stream's `.stream-top` (the camera band's `top` grows by 56); `TimeAnnounce` = the new
  time big at 34% height for 2.6 s (CSS animation), on all three. DM picker in the top bar after Bring the party
  (select 118 px wide: presets, the current own words, Custom… = a text field, Clear the time; Day - / +); the
  top bar (`.dmtopbar`) is one row from about 1280 px (two rows below; see DM screen layout).
- **Creatures as content** (`server/library.ts`, `server/library-mcp.ts`, `shared/statblock.ts`,
  `client/src/dm/CreatureEditor.tsx`): actions `libraryAdd` (`request` marks an `aiRequest` done) /
  `libraryUpdate` / `libraryRemove` (DM side), all through `cleanTemplate` (known fields only, clamped).
  `NpcTemplate` gained size (token squares on place), type, cr, hpDice, senses, languages, condImmune,
  tactics (added to the fight's tactics in `monsterTurn`); `Sheet.resist/immune/vulnerable` are applied in
  `damage()` (`resisted`). Traits and multiattack are `"Name. text"` in `sheet.features`. `parseCreature`
  reads 2014/2024 stat blocks (also run-together PDF copies) or library JSON (tests: `tests/statblock.test.ts`).
  Optional creature spellcasting: `Sheet.spellcasting` (`CreatureCasting`: ability, dc/atk recomputed from
  ability + CR by `cleanTemplate` unless `fixed`, caster `level` for cantrip tiers, `innate` groups `{per, spells}`,
  per 0 = at will) next to the PC-style `Sheet.spells` + `Sheet.slots`; `statsOf` reads it (`castLevel`), `innateOf`
  makes hotbar entries `innate` (no slot, `uses` per day from `resources["day:<key>"]`, cleared by a long rest) and
  `castSpell` spends them. `readCasting`/`matchSpell` import "Spellcasting."/"Innate Spellcasting." traits (unknown
  spells stay as a "Not in Verge" note). Editor section: `client/src/dm/CreatureSpells.tsx` (+ `creature-spells.css`).
  Monster AI (`server/rules/monster.ts` `monsterTurn`): rates every square it can walk to by the best of its attack
  (the whole Multiattack, `multiattackOf` reads the trait's count and named attacks) and `pickSpell`
  (`monster-spells.ts`: every castable bar spell at every free slot level from that square; damage capped by the
  target's HP, control weighted by `threatOf` and skipped on foes already held/out or immune, slot cost level²,
  daily uses cost their level); ranged creatures (bow first, "keep distance", casters without Multiattack) avoid
  standing next to enemies, melee ones close in; nothing in reach -> Dash, ranged ones only until their longest
  range reaches. Tactics keywords also "aggressive", "caster", "skirmisher", "boss" (`parseTactics`, editor chips
  `TACTICS`). Damage riders: `Attack.damage` keeps "... plus 1d6 necrotic" (`attackOf`, editor "plus" field),
  `ridersOf`/`avgHit` (shared/spells.ts); `weaponAttack` rolls each rider on a hit with its own type (crit doubles).
  Tests: `tests/creature-spells.test.ts`, `tests/monster-ai.test.ts`.
  The rest of a stat block (`shared/monster-actions.ts` reads `Sheet.features` "Name (tag). text": recharge / rest /
  x-day abilities with area + save, legendary options "(legendary actions)" with "(Costs N Actions)", lair actions
  "(lair actions)" (the parser names lair bullets "Lair Action N" and keeps the "can take 3" count as a "Legendary
  Actions. 3 per round." feature), Legendary Resistance; hotbar entries `mon:<id>`). `server/rules/monster-actions.ts`
  resolves them (`useAbility`, through `use` too), `pickAbility` rates them (monsterTurn per square, legendary at
  `afterTurn` from `advance`, lair at `lairTurn` when the turn passes initiative 20 on a `Scene.lair` scene); resources
  `rch:/rst:/mday:<id>`, `leg`, `lres`, `lairLast`, `msave:<cond>:<ab>` (repeat saves), `stealth` (Hide roll for
  Search). `core.monsterHooks` (Legendary Resistance in `saveRoll`, a prone flyer falls in `addCond`). Also: `Sheet.speeds`
  (fly speed in `speedOf`, `core.moveScene`/`flyScene` for paths and move cost), Search when every foe hides,
  cornered fleers fight, `Character.knockOut` / `NpcTemplate.knockOut` (`table.ts knocksOut`, `setKnockOut`),
  `Character.team` (`core.hostile`, `setSide` team), loot piles at `endCombat` (`Settings.autoLoot`, `lootCoins`).
  Tests: `tests/bmonsters.test.ts`.
  MCP `create_npc` (statblock and/or fields, request), `update_npc` (voice, description, secrets, tactics, side;
  a placed copy finds its template) and `ai_request_done`.
  NPC voices (`NpcTemplate.voice`, editor "How they talk"): `server/dmtools.ts` `talksLike(s, {charId | name})`
  (a copy reads its template; "Kobold 2" finds "Kobold") feeds the `say` / `talk` results (`voiceLine`) and
  `look_at_table` (the talk line, and once per template on its first token). Tests: `tests/dmtools.test.ts`.
- **Stage directions in speech** (`shared/speech.ts`): `speechParts(text)` splits say/talk text at asterisks
  (odd parts = actions; an unclosed `*` runs to the end; markdown `**bold**` is plain; empty parts dropped). The
  text is stored as written (the AI reads it back). Clients: `client/src/speech.tsx` `Speech` (log, conversation
  window, stream subtitles: `.speech-act` grey italics, speech in quotes); map bubbles (`effects.ts say`) lay out
  rows per part, actions in small grey italics (`ACT_FILL`), a paler box when all action, no voice blips on them;
  `__vergeMap.bubbles()` returns the rows for tests. `actionEmote` maps obvious actions (laughs, waves, bows,
  shrugs, sobs, points, dances, cheers) to an emote; `sayEmote` (server/table.ts) plays it with `say` and talk lines.
  The AI rules ask for a few words per action. Tests: `tests/speech.test.ts`, `tests/e2e/speech.spec.ts`.
  Bubbles take turns (`client/src/map/talkqueue.ts` `TalkQueue`, driven by `effects.ts say`): a line said while another
  bubble is still typing waits until it has typed in plus `TALK_GAP_MS` (600), in the order said; bubbles already up stay;
  the voice blips follow the typing; a burst keeps the newest `TALK_QUEUE_MAX` (6) waiting lines (the log has them all).
  Tests: `tests/talkqueue.test.ts`, the second test in `tests/e2e/speech.spec.ts`.
- **Conversations end on their own** (`server/rules/talk.ts`): `talk end:true` = the NPC's last line (no options,
  `Talk.end` + `closeAt = now + readMs(line)`, 4-15 s; talkReply refused); server/app.ts `armTalk` runs `talkExpire`
  (DM side, only once `closeAt` passed; NO_UNDO) when it's due. An option with `end:true` is a farewell: picking it
  says the line and ends the talk. `talkAfter` (run by `table.act` after every action) ends it when a fight starts,
  the scene changes (`Talk.scene`), the NPC's token is gone or the PC it talks to is out. Each close emits
  `talkEnded {npc, why, who?}` (news line for the AI; no log line, wakes no run) and the client window closes on
  the transition (`talk.tsx`; an ended talk shows a Close button instead of the text box). Tests:
  `tests/talk-end.test.ts`, `tests/e2e/talk.spec.ts`.
- **AI-played PCs** (shared/connect.ts `PC_TURN_TEXT`, also in heavy live): casters/archers act from where they
  stand when in range (use_action's `approach` walks only when out of range), stay out of reach, positions and
  walls over the map picture (look_at_table adds a "Collision: none drawn" line, server/mapwords.ts
  `collisionLine`), always act (Dodge/Help/Dash) and next_turn.
- **DM -> AI requests** (shared, `server/library.ts`): action `aiRequest {kind, text}` (human DM only) adds
  `state.requests[]` (`AiRequest`: id `r-N`, kind, text, status open/done/failed, result, reason; DM-only in
  `viewFor`) and a secret `sys` log line (`log.aiAsk`) that wakes `wait_for_events`; `look_at_table` lists
  open ones with the tool to answer. `aiRequestDone {id, ok, result, reason}` answers anything else.
- **DM <-> AI DM chat** (`server/chat.ts`, `client/src/dm/AiChat.tsx`, texts `shared/i18n/chat.*.ts`):
  `GameState.chat` (`ChatLine` {n, from dm/ai, text, t}; last 200, 2000 chars each; DM-only in `viewFor`,
  cleared for a fresh campaign; no undo step). Actions `dmChat {text}` (human DM only) and `aiReply {text}`
  (AI only, MCP `reply_dm`, allowed for every AI role). The DM's line reaches the AI as the hub action
  main.ts pushes: `compact` turns it into `DM tells you (an instruction from the human DM: do it, then
  answer with reply_dm): "..."`; `look_at_table` lists DM lines after the AI's last reply as `unanswered`.
  AI link status: `createMcp({onLink})` reports the list of connected sessions (`AiSession` {key, role, name,
  status listening / busy / gone, doing}; gone = no call for 90 s, dropped 10 min later); main.ts keeps it in
  memory and adds it as `aiLink` to the DM's view only. UI: the "AI DM" tab next to Log, unread badge,
  `AiLink` status (one dot per role in heavy mode). Tests: `tests/chat.test.ts`,
  `tests/e2e/aichat.spec.ts`. Not built: players whispering to the DM.
- **AI jobs and modes** (`server/jobs.ts`, `server/job-mcp.ts`, UI `client/src/dm/Jobs.tsx`, texts
  `shared/i18n/job.*.ts`): `Settings.aiMode` budget / light / heavy, unset = light (`aiModeOf`); the AI page
  (`ConnectAi.tsx`) has a `Segmented` switch, the light prompt (`connectPrompt({mode})`, `LIGHT_TEXT` in
  `shared/connect.ts`) and the heavy agent's `HeavyAi` under Heavy. `GameState.jobs` (`Job`: id `j-N`, kind
  npc/map/scene/shop/quest/item/other, brief, from, status waiting/working/ready/failed/cancelled, worker,
  claimedAt, result {text, refs [{type library/scene/shop/quest/handout/item, id}]}, error, priority; DM-only
  in `viewFor`, cleared for a fresh campaign, last 40 finished kept by `trimJobs`, no undo steps). Actions
  `jobAdd` / `jobClaim` (given id or `nextWaiting`: priority, then age; refuses a taken one) / `jobDone`
  (refs must exist) / `jobFail` (DM side), `jobCancel` / `jobRetry` (human DM). `requeueStale(state, now, ms)`
  (heavy mode's timeout). Every change emits a secret `job` GameEvent (players never get it); `wait_for_events`
  passes ready / failed / cancelled ones even when the same connection caused them (`jobFinished`: a light
  mode helper shares the live DM's connection). `look_at_table`: `AI mode` and open jobs (those of open DM
  requests are listed under DM requests). MCP `job_create` (answers with the mode's next step: hand to a
  background subagent in light, do it yourself in budget), `job_list`, `job_take` (says what to build it
  with, `JOB_HOW`), `job_done`, `job_fail`. Light mode's hand-off and helper brief: SKILL.md "Modes".
  Creators' `aiRequest`s get a job (`AiRequest.job`, `jobForRequest`); `requestFinished` (library, scenes,
  journal) and `jobDone` keep both in step. Client: `JobCards` at the bottom of the DM queue (Open via refs:
  library/scene cards, else window event `OPEN_REF` to the side panel / journal), New job form, "Make it a
  job" on DM chat lines. Tests: `tests/jobs.test.ts`, `tests/mcp-jobs.test.ts`, `tests/e2e/jobs.spec.ts`.
- **Heavy AI mode** (`server/heavy.ts`, `Settings.aiMode 'heavy'`; UI `client/src/dm/HeavyAi.tsx`, texts
  `shared/i18n/heavy.*.ts`, prompts `heavyPrompt`/`heavyConfig`/`heavyCommand` in `shared/connect.ts`): an MCP
  request names its session with `?role=dispatch|live|worker&name=` (or `X-Verge-Role`/`X-Verge-Name`);
  no role = `main`, all tools (budget/light, and old links). mcp.ts keeps the session per call in an
  `AsyncLocalStorage`. Only in heavy mode: `ROLE_TOOLS` allowlists (`roleRefusal`: "Not your job ... belongs
  to ..."; every role has `ask_dm`); routing in `wait_for_events` (`routes`): the dispatcher gets dmChat /
  aiRequest / join (and `sys` log lines), the live DM the rest plus `pass` hub entries from MCP
  `pass_to_live` (and the desk lines while no dispatcher is connected; `look_at_table` lists `unanswered`
  only to whoever owns the desk), workers only waiting jobs (re-checked every 2 s; returns at once while
  jobs wait). Another session's actions count as news (`ownBy`). Board lock (`lockRefusal`): `MAP_TOOLS`
  by dispatch/worker are refused "Busy, try again" during a fight on the DM side's turn (NPC or a PC no
  human plays) and while a live turn tool (`TURN_TOOLS`) runs; refused, never queued. Stale jobs: main.ts
  every 30 s runs `staleJobIds` (the job core's `requeueStale` on a copy whose claim time is the later of
  claim and the worker's last call, 5 min) and puts each back with `jobRetry`. Tests: `tests/heavy.test.ts`,
  `tests/e2e/heavy.spec.ts`.
- **AI DM asks the DM** (`server/ask.ts`, `server/ask-mcp.ts`, `client/src/dm/AskDm.tsx` + `ask.css`, texts
  `ask.*` in `shared/i18n/chat.*.ts`): MCP `ask_dm {question, options 1-3 {label, description?}, context?,
  wait?}` (strict; in `NPC_TOOLS`, so every AI role) runs action `askDm` (AI only) -> `GameState.asks[]`
  (`DmAsk`: id `q-N`, status open/answered, answer, choice; DM-only in `viewFor`, cleared for a fresh
  campaign, no undo step; max 10 open, 50 kept) plus a `ChatLine` with `ask` = the id. `answerAsk {id,
  choice | text}` (human DM only) answers and adds the DM's chat line (`ask` lines don't count as
  `unanswered`). The answer reaches the AI as the hub action main.ts pushes, worded by `answerLine`
  ("DM answered your question q-N (...)"); `look_at_table` lists open ones (`openAskLine`). `wait: true`
  polls up to 60 s (`ASK_WAIT_MS`) and marks that hub entry as the AI's own so wait_for_events skips it.
  DM screen: `AskDmHost` shows the first open question not put aside, chime (`playSfx('chime')`, local) when
  a new one arrives; keys 1-3 pick, Enter sends an own answer, "Later"/Esc puts it aside (per browser tab,
  in memory); `AskQueueCards` in the DM queue reopen it. Tests: `tests/ask.test.ts`, `tests/e2e/askdm.spec.ts`.
- **Character memory** (`server/memory.ts`, `server/memory-mcp.ts`, `shared/memory.ts`, UI
  `client/src/dm/MemorySection.tsx` + `memory.css`, texts `mem.*` / `log.memory*` in `shared/i18n/{en,de}.ts`):
  `GameState.memory` (DM-only, dropped by `viewFor`) keyed by `memKey`: `lib:<libraryId>` for library NPC
  copies (every copy, and the template without a copy, share one memory), else the character id (PCs, NPCs
  without a template). shortcut: copies of a generic monster template share one memory too. `Memory` {name,
  facts `MemoryFact` {id f<N>, t, text, about?, pin?} oldest first, feelings {charId: {score -100..100, label?}},
  summary?, earlier?, n, changed}. Actions (DM side, all in `NO_UNDO` so the AI's writes don't sit in front of
  a fight step): `memoryRemember {char, text?, about?, pin?, summary?}`, `memoryFeel {char, toward, delta | score,
  label?, clear?}`, `memoryForget {char, fact}`, `memoryEdit {char, fact, text?, pin?, about?}`, `memorySummary
  {char, summary?, earlier?}`; `char` = character id, library id or key. Over 40 facts the oldest unpinned fold
  into `earlier` (its newest 800 chars kept); max 20 pins. The AI's changes log a secret `sys` line (`log.memory`,
  `log.memoryFeel(L)`). MCP `remember`, `feel`, `recall`, `forget` (also in `NPC_TOOLS` and the heavy live /
  dispatch roles); `char` resolves characters, then library NPCs by name. `say` / `talk` take `remember` (mcp.ts
  `noteFor`, after the line: the speaker's token char, else `as` / `npc` as a character, then a library NPC, strictly
  (exact name or id, else one unique name prefix; never a word inside a name, so an extra called "Guard" isn't "Kobold guard");
  talk: `about` = the answering PC; say: `to=` (a token: the say rule writes "A → B") or the open talk's PC when
  the speaker is its NPC; `about=[names]` (findChar, the speaker itself dropped) wins over both; `PROMISE_RE` /
  `autoPin` (memory.ts) pin a remember= fact (DM and seat, and the seat `remember` tool without pin) that says
  promised / owes / debt / vow while pins are left (session 2: Sherry's promise went unpinned); `autoTags` tags
  facts promise / debt / kept from their words (a kept promise and "swore to her the ..." testimony are no open
  promise: session 3 pinned both); `MemoryFact.tags` (`cleanTags`: lower case, 24 chars, 5 per fact; action
  schemas in shared/actions/tools.ts), `MAX_PINS` = 200 (a runaway cap only: pins are kept; untagged old facts get autoTags when listed, "other" = no tag; "nobody can promise" is no vow), `memoryBlock` shows the
  newest `PIN_SHOW` = 2 pins and `tagList` of all; `recallText(s, key, tag)` / `factHasTag` (a tag or an about
  PC's name); seat-look the newest 3 pins + tags, seat `recall tag=` / `remember tags=`; the talk tool adds a
  `promiseHint` line when its line or an option has promise words and no remember=; say with an `as` other than
  the token's character takes voice and note from `as` (session 3 gave an orc Sherry's voice); `speakerByName` resolves `as`; say shows the speaker's / addressee's block like talk; marks the
  memory seen; refused or no character = a "Not remembered" line, the speech stays). Context: `talkersIn` picks who speaks
  or is spoken to in wait_for_events' hub entries (say speaker token / name, the "A → B" target, the open
  talk's NPC on a talkReply, a DM-sent talk), `createMemoryContext` shows each `memoryBlock` once per
  conversation (`Talk.conv`: kept while the same NPC's talk lines go on until it ends; `Talk.id` is new per line,
  seats and the client key on it), again when `changed` moves or after 30 min; facts are cut with `whole` (no half
  emoji); the AI's own memory tool calls mark it
  seen; the `say` / `talk` tools add the speaker's and the addressed PC's. `look_at_table`: `memoryListLine`, and DM /
  scene notes show their newest part (`tail`). Saves: `migrate` fixes fields and `n`. The library card passes
  `libraryId` so its Memory section edits the template's memory. Connect prompts carry `MEMORY_TEXT`
  (`shared/connect.ts`). Tests: `tests/memory.test.ts`, `tests/e2e/memory.spec.ts`.
- **Relationships** (`shared/romance.ts` rules + numbers, `server/romance.ts` the AI's path, handlers in
  `server/memory.ts`, MCP in `server/memory-mcp.ts`, texts `rom.*` / `log.memoryMoment|Stage|Setback` in
  `shared/i18n/romance.{en,de}.ts`): `Feeling` gained stage? (friend / interested / romance), since? (in-game
  day it began), visits? (allowance periods touched in), per? ("d3" or "s:<sceneId>"), gained? (the AI's gains
  in `per`), moment?, checked? (stages whose check was rolled). `Memory.traits` = `NpcTraits` {romance? no /
  slow / open / fast (unset = slow), likes?, dislikes?, boundaries?}: on the memory, not the template, so
  copies share it, it stays DM-only without touching view.ts, and NPCs without a template have it too
  (shortcut: library JSON export of a template doesn't carry it; a campaign export does). `memoryFeel` from the
  AI (`aiFeel`): +10 / -30 per change, +25 per period toward one character (period = `state.time.day`, else
  the scene of the gain: gains in another scene reset it; each new period touched = one day known when no
  day is set, `daysKnown`), stage labels refused (`stageOfLabel`, English + German words), `stage` / `moment`
  params refused; `stageStep`: friend comes by itself at its line, a checked stage on a gain, a drop that
  crosses 10 under a stage's line loses it, else notes say what is missing or `ready` (check due). Rules per
  setting `stageRule`: open friend 30 / interested 50, 2 days, DC 12 / romance 70, 5 days, moment, DC 15;
  slow +10 score, days x2, DC +2; fast -10, days /2 up, DC -2; no = friend only. The human DM bypasses all
  (score, label, `stage` '' clears, `moment` '' clears). `memoryMoment {char, toward, text}` (sets
  `moment`, adds a fact), `memoryStageCheck {char, toward, skill?}` (`checkRoll` for the PC, public roll +
  `log.checkDc`; fail = -10, a "not yet" fact; either way `checked`), `memoryTraits {char, romance?, likes?,
  dislikes?, boundaries?}`; all three in `NO_UNDO`. MCP `feel` prints clamps (`notes`), `readyNote` and
  `witnessHint` (party PCs + party NPCs with memory on the active scene, their feelings toward both, "only
  if they witness it or can reasonably find out") after a stage or |change| >= 10; `moment`, `stage_check`
  (in `MEMORY_TOOLS`, heavy live / dispatch); `create_npc` / `update_npc` take romance / likes / dislikes /
  boundaries (`memoryTraits`; update_npc also for a character without a template). `memoryBlock` and
  `recallText` add `traitsLine` (NPCs always, "slow (not set)" by default) and per-feeling `stageDetails`;
  `hasMemory` counts traits. Saves: `migrateFeeling` (run once per feeling, marks `visits`): a stage label is
  grandfathered as the stage with its checks done, unlabelled 40+ = friend. Guidance: `MEMORY_TEXT`, the dm
  skill's "Relationships" part, `RELATIONSHIP_RULES` in the feel tool. UI: `Traits` and the stage line in
  `MemorySection` (stage select, days known, Private moment switch, checks made, ready). Tests:
  `tests/romance.test.ts`, `tests/e2e/romance.spec.ts`.
- **DM consistency tools** (`server/dmtools.ts` state + handlers, `server/dmtools-mcp.ts` tools, UI
  `client/src/dm/DmNotes.tsx` in the Notes tab, texts `dmt.*` in `shared/i18n/dmtools.{en,de}.ts`; all DM-only,
  view.ts drops them): NPC voices (see Creatures). **Note topics** `GameState.topics` (`NoteTopic` {id t<N>, title,
  text, closed?, t}; max 100, 20000 chars each, oldest lines dropped): actions `topicNote {topic: id or title,
  text?}` (made when new; in `NO_UNDO`), `topicEdit {id, title?, text?, closed?}`, `topicRemove`. MCP `note topic=`,
  `read_topic`, `close_topic {open?}`; `look_at_table` `topicLines`: open topics with their newest line (`gist`),
  closed ones counted, before the general notes' tail. **Rulings** `GameState.rulings` (`Ruling` {id u<N>, text,
  gambit?, t}; newest 300): `rule` on a gambit saves `gambitRuling` (combat.ts, `addRuling`); actions `ruling {text}`
  (in `NO_UNDO`), `rulingRemove`. `similarRulings` = shared `keywords` (3+ letters, stop words out, crude stems) /
  sqrt of both sizes, >= 0.2. `rulingsLine` shows the top 3 in wait_for_events (for each `log.tries` line), under
  the look_at_table queue per gambit, and in the `rule` / `ruling` results; MCP `ruling`, `search_rulings`.
  **Pacing** `GameState.pace` {fight, talk, find: `PaceMark` {t, n = logN}}: `trackPace` runs after every action in
  `table.act` (fight: any action while one runs and `endCombat`; talk: `talk`, `talkReply`, a `say` by or to an NPC
  token or as an NPC's name; find: quest actions, `journalEntry` but recaps, `lootPile`, `handoutShow`, `reward`,
  `rewardDraftGive`, `updateToken hidden:false`); `paceLine` in look_at_table (skipped until something is marked);
  `fresh()` clears it; UI `client/src/dm/AiExtras.tsx` `PaceReadout` on the AI tab. **Player hints**
  `GameState.hints` {playerId: `PlayerHints` {styles talk/fight/sneak/search/tricks, tones, npcs}}: `trackHints` after
  every player action in `table.act` (gets the handler's result data: a talk reply's option text and skill):
  `talkReply`, `say` to an NPC token (template name), skill-labelled `roll`s, `creative`, `takeItem`, `use`
  (`act:hide` = sneak, foes targeted or an area in a fight = fight); tones from words (`TONES`), a trailing "?" and
  the option's skill. `hintText` (3+ actions; likes = 30%+ shares and tones, top NPC with 2+, rarely = under 10%
  from 8 actions) -> `hintLines` in look_at_table. `Settings.playerHints` false (the AI tab's `HintsToggle`) drops
  `hints` and tracks nothing; `fresh()` clears them.
  Tests: `tests/dmtools.test.ts`, `tests/e2e/dmnotes.spec.ts`, `tests/e2e/aitab.spec.ts`.
- **DM tools** (`client/src/dm/ToolsBar.tsx`, the dock tab next to Party): a hotbar of 5 pages x 12 x 3
  slots (44 px, 1x frames); page layout logic in `barLayout.ts` (`DM_TOOLS`, `toolPages`/`setTool`/
  `clearTool`/`addTool`, tested; localStorage `verge.dmtools.<dmId>`, `verge.dmtoolpage.<dmId>`). A slot is
  a tool id or `npc:<libraryId>`; `def()` in ToolsBar maps it to icon (`icon_dm_*` from elements.json, text
  label until drawn), tooltip and action. Fog (`Scene.fog.revealed`, action
  `fog` {all, reveal, hide, auto}, MCP `set_fog`; follows sight unless `fogManual`, see Fights in the dark; players get opaque fog, the DM a see-through one, both drawn by
  `stage.ts` drawFog) and wall brushes (MapView `brush`/`onBrush`: left-drag paints squares; brush mode
  `spawn` = a quick-spawn slot, first square placed, then disarmed; `Brush.shape` line / rect = the wall line
  and box tools: ToolsBar switches `wallLine` / `wallRect` (labels until `icon_dm_wall_line` / `icon_dm_wall_box`
  are drawn) set it on the Wall / Furniture / Erase brushes, `client/src/map/wallshape.ts` (drag = one segment,
  click chain = polyline ended by the last corner again / Enter, Esc or right-click drops it, Shift snaps, Alt
  fills a box; preview as row runs in stage `drawPointer`) takes the cells from `shared/wallshapes.ts` (the same
  `lineCells` / `shapeCells` as MCP `set_walls`; fine scenes stamp the brush size as thickness) and hands them to
  `onBrush` once: one `walls` action, one undo step. DmView drops door cells from a wall line; Erase (brush and
  line) sends `walls {remove, doors: true}`, which takes door cells out too in the same step; unit test
  `tests/wall-shapes.test.ts`, e2e `wall-line.spec.ts`), spawn by dropping a library NPC on
  the map (`onDropNpc`, data type `NPC_DRAG`; spawn slots carry it too), soundboard (action `sfx` -> event,
  `shared/sfx.ts` names, `client/src/sfx.tsx` synthesizes them with WebAudio into the game-sound bus (see Game
  sounds); volume in localStorage `verge.sfxVol`, `client/src/audio/ctx.ts`), fight/rest/`restoreEconomy` (on the selected creature) slots. MapView `onGroundMenu`:
  right-click on empty ground (DM: drop the brush, else deselect; player: stop looking).
  **Quick bar** (`client/src/dm/QuickBar.tsx`): 8 slots in a column on the map's left edge, always shown.
  DmView mounts ToolsBar on both dock tabs (`bar={dock === 'tools'}`; false renders only the quick bar, and
  the 1-8 keys and `--bar-h` belong to the tools bar), so the quick bar gets the same `def()` / slot drawing;
  arming a brush or drawing tool from it on the Party tab switches the dock to DM tools (DmView effect). Rows
  fit between the frame top and the dock (ResizeObserver + `--bar-h` via MutationObserver), the rest wraps to
  a second column; tooltip `.quickbar-tip` is fixed to the right. Layout `quickBar` / `setQuick` (a tool once:
  dropping one already there swaps) / `clearQuick`, localStorage `verge.dmquick.<dmId>` (barLayout.ts, tested
  in `tests/quickbar.test.ts`); drags carry `{tool, q}` (`q` = quick slot) in ToolsBar's `TOOL_DRAG` type;
  groups are refused. **Show collision** (`showCollision` tool, walls group, page 1 last slot, quick bar
  default; `client/src/map/showCollision.ts`, localStorage `verge.showCollision`, on by default):
  `collisionShown(on, brush)` (pure, tested) = on or a wall / low / door / erase / kit brush armed; stage.ts
  sets `wallG.visible` and passes it as drawDoors' door-cell outline flag (DM only, players never get them);
  test hook `__vergeMap.collision()`. A future map overlay of tile-kit collision should follow the same flag.
  e2e `tests/e2e/quickbar.spec.ts`.
- **Drawing, measuring, handouts:** `Scene.drawings` (`Drawing`: owner, layer players|dm, kind pen/line/rect/
  circle/text/template, points in squares, palette colour, width in sprite px, 5e template shape + sizeFt);
  geometry, palette, limits and `measureFeet` (Chebyshev, the movement rule) in `shared/drawings.ts`;
  actions `draw`/`eraseDrawing`/`clearDrawings`/`measure` (event `measure` {a, b}: never from/to, eventFor
  reads those as tokens) in `server/drawings.ts` (cap 300 per scene; players: own only, players layer,
  `settings.noPlayerDraw`); view.ts drops the DM layer. Map: `client/src/map/drawings.ts` (`DrawLayer`: world
  layer under the tokens, drawn as pixel art by `map/pixeldraw.ts`: one texel per sprite pixel, Bresenham stamps,
  stepped circles, dithered fills, thresholded pixel-font labels, a canvas re-rendered only on change; the
  live preview only its box; takes pointer/keys first while MapView `draw` is set or M
  is held). Tools: `client/src/draw/` (`useDrawTool`, `DrawPalette`; DM slots `draw_*` in barLayout, icons
  `icon_draw_*` fall back to labels). Handouts: `GameState.handouts`, `server/handouts.ts` (handoutCreate/
  Show/Remove; pictures uploaded through `/api/maps`, `/c/...` only), players get those shown to them without
  `to`; MCP `handout` (`server/handouts-mcp.ts`); UI `client/src/handouts/Handouts.tsx` (popup = newest shown
  since localStorage `verge.handoutsSeen`).
- **Rewards** (`server/rewards.ts`, `server/reward-mcp.ts`, `client/src/rewards/`): `GameState.rewards` (last
  50, `Reward`: title, text, `lines` of kind item/spell/gold/xp/level/text, `to` = PC ids, `party`, `choose`,
  `taken` per PC). Action `reward` (DM side) grants every line to every PC in `to` at once through the existing
  handlers run with DM authority (`giveItem`, `giveGold`, `grantLevel`, `grantSpell` with the line's `per`); with
  `choose` each PC's `rewardTake {id, char, picks}` (its player or the DM/AI) grants its picks; `rewardRemove`.
  XP is only logged (shortcut: no XP total, Verge levels by milestone). `playerRewards` (view.ts): party rewards
  and those for the player's own PCs, `to`/`taken` cut to their PCs. Prepared rewards: `GameState.rewardDrafts`
  (`RewardDraft`: lines may be empty, `to` = 'party' | PC ids | unset = asked when giving; DM-only, view.ts
  drops them); `rewardDraft {id?}` creates or replaces, `rewardDraftRemove`, `rewardDraftGive {id, to?}` runs
  `reward` and drops the draft. MCP `reward` (items "x2", spells, gold, xp, levels, lines, choose;
  `take`+`pc`+`pick` for PCs the AI plays) and `reward_draft` (action create/list/give/delete). Client:
  `RewardWindow` (bloom flash, rays, glint, icons popping in, sparks; item/spell tooltips from itemui/create
  tips), newest unseen pops up (localStorage `verge.rewardsSeen`), `PendingReward` button for an untaken
  choice; DM tab `RewardPanel.tsx` (drafts as icon rows, the editor popup, `GiveTo` popup; items and spells
  through `openGiveItem({ pick })` / `openGrantSpell({ pick })`, the pickers' pick mode). Texts
  `shared/i18n/reward.{en,de}.ts`. Tests: `tests/rewards.test.ts`, `tests/e2e/rewards.spec.ts`.
- **Journal** (`server/journal.ts`, `server/journal-mcp.ts`, `client/src/journal/`): `GameState.journal`
  {quests, notes, entries, suggest, met}. Actions questAdd/questUpdate/questObjective/questReveal/questRemove
  (DM side; `Quest.changed` bumps on what players notice and drives the client's "Journal updated" toast),
  noteAdd/noteUpdate (players, own notes only), journalEntry (person/place/recap; a person from a libraryId;
  `request` answers an aiRequest kind 'recap'; recaps store `upTo` = logN), journalDismiss. `metNpc` (from
  say and talk) suggests a library NPC for People once. `journalFor` filters: players lose hidden
  quests/entries, `Quest.dm`, suggestions and others' private notes; the DM loses private notes too.
  MCP add_quest, update_quest, complete_objective, journal_entry, read_log; look_at_table lists active quests.
- **Audio and emotes** (`shared/audio.ts`, `server/audio.ts`, `client/src/audio/`): actions `emote {token,
  emote}` (players: own token; 1.5 s per token; event filtered by `eventFor`), `music {src|stop, volume, loop}`,
  `ambience {src, on, volume | stop}` (max 4) -> `state.audio`, `setVoice {char, voice|null}` (DM any, player own
  PC) -> `Sheet.voice`; `voiceOf` = own voice or `defaultVoice(name, template size, type/race)`; players get NPC
  voices filled in by `viewFor`. src = `proc:<tavern|dungeon|forest|battle|rain|fire|night>` (synthesized loops,
  `mixer.ts` GENS, scheduled ahead on the audio clock), `track:<id>` (built-in songs, `TRACKS` with a `use` line
  for the AI; `assets/music/<id>.ogg`, played like an upload) or `/c/audio/<file>` (DM upload `POST /api/audio?name=`,
  magic bytes, 20 MB, `saves/<campaign>/audio`; `GET /api/audio` lists; decoded whole in the client). Client:
  `mixer.ts` buses voices/music/ambience (localStorage `verge.vol.<ch>`), `syncAudio` crossfades on every
  state; `voice.ts` blips (effects.ts `say` `onLetter`, talk panel and narration via `blipText`, narrator toggle
  `verge.narratorVoice`); `emotes.ts` 12x12 pixel icons in code + jingles (stage.ts plays the sprite anim
  when `hasAnim`, else `Effects.emote`); `ui.tsx` useAudio (App), AudioSettings, EmoteWheel (E), token-menu
  items, ToolsBar music tools (`barLayout.ts MUSIC`, page 3 "Music") and the MusicPanel mixer; `VoiceRow.tsx`
  in CharCard. MCP `music` (`track=`; the description lists each track's use), `ambience`, `emote`;
  look_at_table's `musicLine` (what plays, nudges when a fight has no battle music); start_combat / end_combat
  descriptions, appDmRules rule 5 and the dm skill say when to switch. Tests: `tests/audio.test.ts`.
- **Music generator** (`tools/music`, dev only): `node tools/music/build.mjs [id]` renders `TRACKS` into
  `assets/music/*.ogg` (ffmpeg). `engine.mjs` = a sampler over a SoundFont (`sf2.mjs` reads presets/zones/samples;
  the GeneralUser GS bank, free for music, fetched into the git-ignored `tools/music/sf/`): each note a sample
  pitch-shifted by playback speed, looped while held, dB envelope, filter, echo; `warp` pitches a sample past
  its range (the demon choir). Rendered twice, the second pass kept, so tails cross the loop point; build.mjs
  refuses a loop point that would click. A song = `songs/<id>.mjs` (instruments, sections, chords, melody
  strings like `'A4:2 D5:2 r:4'`); a variant (bagpipe-brawl = battle-march with odd instruments) is an extra
  argument (`SONGS` in build.mjs). `STEMS=1 node songs/<x>.mjs` prints each instrument's level for balancing.
  New track: song file + `TRACKS` entry + `track.<id>` in en/de + build.
- **Game sounds** (client only; pure part `client/src/audio/cues.ts`, tests `tests/sfx-cues.test.ts`, e2e `sound.spec.ts`):
  named cues played by `bank.ts cue(name, {pan, gain, at, n})`: a recorded sample when `/assets/sfx/index.json` lists one
  (answered live from the folders by app.ts with `server/sfxbank.ts sfxManifest`; decoded on the first cue), else the
  synthesized fallback in `synth.ts` (transient + body + tail per cue, level-matched by its `TRIM` table, measured by
  rendering each cue offline). Per play: `pickVariant` (never the same sample twice running), `jitter` (pitch
  ±`spec.pitch`, level -`spec.vol`), `Voices` (per-cue cooldown and cap, 24 voices in all). Mix (`specOf`): voice ->
  StereoPanner -> sfx bus (`verge.sfxVol`, the soundboard's volume) -> compressor -> limiter -> speakers, plus a send into a
  ConvolverNode whose impulse response is generated noise (`reverbOf` per room); UI cues go dry to their own bus.
  `spec.duck` dips the ambience (and the voices less) through the duck stage every mixer bus now runs through
  (`ctx.ts duckNode / duck`). Room: `spaceOf` = the DM's `Scene.space` (outdoor / indoor / cave; scene editor Sound switch
  -> `sceneUpdate {space}`, null clears), else words in the scene name (en/de), else the ambience playing (`proc:dungeon`
  cave, forest/night/rain outdoor, tavern/fire indoor), else a dark scene = cave, else indoor. Hooks in `map/stage.ts`
  (one MapView per page, so each event sounds once per viewer; the replay viewer sounds too): `sound()` pans by screen x
  (`panOf`, ±0.6) and lowers by squares from my token or the view's middle (`distGain`: 1 within 4 squares, down to 0.3).
  anim atk / shoot -> `swing.light` (`swing.heavy` for Large and up) / `bow.release` at the wind-up, and `hitBy` remembers
  it for the target; the damage event (already held to the strike) -> `damageCues`: melee `hit.flesh` / `hit.armor`
  (`armoredOf`: AC 16+ or a construct-ish name), ranged `arrow.hit`, `crit` layered on top, `miss`, heals `heal`, spell
  damage nothing (its impact is the hit), a typed hit without an attack (a surface, a tick) its element's impact. The
  damage event carries `kind` = the damage type (core.ts `damage`). fx -> `elementOf` (the spell's damage type, heals,
  buffs radiant, else its school; thrown things none) -> `spell.charge.<el>` at the caster now, `spell.impact.<el>` at the
  target when castFx says it lands (healing: no impact). Footsteps: `TokenView.stepped` (`footfalls` / `stepCycle`: the
  walk cycle's start and half-way, from the sheet's walk / run frames and fps) for tokens on view, mine x1.3, running
  x1.15, surface by `surfaceOf` (a surface cell: water / oil / grease / acid splash, ice = stone; else the name, else the
  room). State diffs in `update`: `down` / `death` (after the held events), `coin` (my PC's gold), `door` (a door's open
  flag; not on arriving at a scene). Turn event -> `turn.mine` when this player holds the turn's PC, else `turn.start`.
  Token rolls (initiative) a quiet clatter. `dice/DiceOverlay.tsx`: my big roll `dice.roll` (n = dice) and the nat 20 /
  nat 1 sting as it lands; other people's chips a quieter clatter. UI: bar slots and tabs `ui.click`, `usePanelSound`
  (audio/ui.tsx) on the player's sheet / inventory / menu / dice tray. Test hook: `window.__vergeSfx = []` collects every
  cue that starts. Shortcuts: thrown weapons sound like a bow (the engine sends `shoot`); a melee hit ignores its damage
  type (a flaming sword is a blade); a spell's charge starts with its fx (there is no earlier cue to start it on).
  **Drop-in samples:** put files in `assets/sfx/<cue>/` (any names, `.ogg` / `.wav` / `.mp3`; several = variants; short,
  trimmed to the transient, mono is fine) and reload the page. `node tools/sfx-manifest.ts --check` lists which cues have
  samples and which are still synthesized; without `--check` it also writes `assets/sfx/index.json` (a static copy). A cue
  with any sample stops using its synth. The folders are the cue names:

  | Group | Folders |
  |---|---|
  | Weapons | `swing.light` `swing.heavy` `hit.flesh` `hit.armor` `miss` `crit` `bow.release` `arrow.hit` |
  | Spell casts | `spell.charge.<el>`, el = `fire` `cold` `lightning` `thunder` `acid` `poison` `necrotic` `radiant` `force` `psychic` `healing` |
  | Spell impacts | `spell.impact.<el>`, the same eleven |
  | Footsteps | `step.stone` `step.wood` `step.dirt` `step.grass` `step.water` |
  | Table | `dice.roll` `dice.nat20` `dice.nat1` `turn.mine` `turn.start` `down` `death` `door` `coin` `heal` |
  | UI | `ui.click` `ui.open` `ui.close` |

  **Designed set** (all 48 cues now ship 5 recorded variants each, so the synth is only the fallback): made by
  `tools/sfx-design/` like game sound design, every file a composite of layers. `recipes.ts` says per cue which
  layers (a transient crack, a body sample, a sub thump under hits, a sweetener such as crackle, pings, a choir pad
  or a whoosh, a short designed tail), their pitch, filters, timing (start or peak on a mark) and the bus (EQ,
  saturation, compressor); variants rotate ingredients and jitter pitch and timing from a seeded random source.
  `design.ts` renders a recipe (layers peak-normalized, then trimmed to start at once, faded, levelled to the
  cue's loudness: max K-weighted LUFS over 200 ms, steps over 100 ms, under a -2 dBFS limiter that may take at
  most 4 dB, so hits stay punchy and end up a little under target), `dsp.ts` is the DSP and synth (filters,
  varispeed, saturation, compressor, limiter, comb tail, thumps, clicks, noise sweeps, bells, pads, crackle,
  bubbles, Karplus pluck), `measure.ts` the meters, `analyze.ts <files>` prints them for any audio file.
  `node tools/sfx-design/render.ts [cue|prefix ...] [--png dir] [--wav dir]` writes `assets/sfx/<cue>/<cue>-<n>.ogg`
  (Vorbis q6, mono 48 kHz, bit-exact so a re-render only changes what changed) and prints the measured table; a
  full render also writes `tools/sfx-design/levels.txt` and `assets/sfx/CREDITS.md` (libraries per cue). The
  ingredients live in `tools/sfx-design/sources/<key>.flac` (16-bit mono, at most 2 s; `sources.ts` names the
  original file and library of each); `collect.ts <raw root>` re-copies them from the unpacked packs and drops
  unused ones. Levels by design: the files differ by a few dB per category (hits and impacts loudest, charges and
  swings a little under, UI quietest) and the engine's `specOf` gains do the rest. Test: `tests/sfx-assets.test.ts`
  (3+ variants per cue, Ogg, first variant peaks under -1 dBFS when ffmpeg is on PATH).

- **Languages** (`shared/i18n/`): `t(key, params)` with flat dictionaries, `en.ts` the source of truth,
  `de.ts` German (5e terms of the German books); `tests/i18n.test.ts` checks both match and that every key
  used in the code exists. The server stays English for the AI but sends keys: log entries carry
  `key`/`params` next to `text`, refusals are `refuse(key, params)` (a packed string, see `msg()`) and reach
  the client as `errorKey`/`errorParams`; hotbar entries carry `nameMsg`/`textMsg`/`disabledMsg`. A "_"
  param holds keys, so one line can be built from translated pieces (attack and save lines). The client
  picks `?lang=`, then localStorage `verge.lang`, then the browser; pickers in DM Settings and the sheet
  drawer. Still English: DM-only refusals (fight/initiative/rest/rule/scene/token admin), DM queue texts,
  spell descriptions and damage types, roll labels, the AI prompt, the map dev harness.
- **Setting up a table** (`shared/setup.ts`, texts `shared/i18n/setup.{en,de}.ts`, CSS `client/src/dm/setup.css`, tests
  `tests/setup.test.ts`, e2e `getting-started`, `scene-editor`, `library`, `campaign-reset`, `launcher` specs):
  Getting started card (`dm/GettingStarted.tsx`, in the map's `.join-stack`): `setupSteps` (map picture, library entry,
  a non-seat player), `showSetup` = not `settings.setupHidden` (DM-only, saved per campaign) and not all done; its
  buttons ask Browse for a tab through the window event `DM_TAB` and open `InvitePopup` (TableControls.tsx). Scene
  editor = a fixed dialog (`.scened-back`), `sceneNameFromFile` names a picked picture, drag helpers before the pixel
  fields. `NotesBox` (label, placeholder, "Saved"). `hasStory` folds MemorySection for NPCs behind "+ Add story
  details". Settings: `WALK_SPEEDS` / `walkSpeedOf` for `animMs`; one Sound section (SoundPicker heads it, Toggle
  `ariaLabel` with no visible label); StreamLink masks the key until Show; `keepUnits` (shared/units.ts) pins the
  shown units before a language switch by hand (units.tsx `keepUnitsOnLangSwitch`, called by LangPicker). TimePicker's
  calendar / clock / clear live in a ⋯ menu (e2e helper `timeMenu` in `tests/e2e/join.ts`); saving a calendar with
  no day sets day 1. Quick-bar tips show on focus too.
- **Lobby** (`server/lobby.ts`): `settings.approval` (set at start with `--tunnel`): `joinPlayer` gives a
  new name `Player.lobby = 'waiting'` + a 'join' queue item; handlers `approve` (`always` ->
  `settings.allowNames`), `deny`, `kick` (DM; the AI only with `settings.aiApproves`). main.ts sends a
  player who isn't let in only `{t:'lobby'}` (no state, events, /c/ files or actions; 'denied' closes the
  socket with 4003); `viewFor` hides waiting players. One request per name: `loginPlayer` drops older waiting
  records/claims of the name (their sockets get 4001), app.ts drops a waiting player's request when their last
  socket closes (`leaveLobby`) and puts it back on connect (`requestJoin`); `approve` refuses a player already in.
  `shared/lobby.ts` `stuckPlayers` (let in, online, no PC, nothing pickable, `allowCreate` off): the player's
  Claim screen says so and the DM gets `StuckNotice` (a popup, one click sets `allowCreate`) plus `StuckCards` in
  the DM queue (derived from the state, not a queue item: it goes when solved; counted in the queue title);
  look_at_table names them. The join popup and StuckNotice stack in the map's top-right corner (`.join-stack`,
  absolute in the map window). `emptyState` (new empty campaign) has `allowCreate: true`. Client: `client/src/lobby/Lobby.tsx`.
- **Table rules**: optional `Settings` fields, unset = default behaviour (`shared/types.ts`): showDamage
  (view.ts eventFor: `noNum`), playerEndTurn (nextTurn), enemyHp (view.ts publicHp), hitChance (bar.tsx),
  critRule (rollEv -> dice `critMax`), flanking (core.ts `flanked`), deathSavesPublic (viewFor),
  playersRollInit (startCombat: `Combatant.waiting`, handler `rollInitiative`), surfaces (see Surfaces). UI
  `client/src/dm/TableRules.tsx`.
- **Campaigns** (`server/campaigns.ts`): list/create (empty or template, files copied into the save)/
  duplicate/remove (never the active one; a campaign with a seed is reset: its save folder with history moves to
  `saves/.backups/<id>/<ms>/`, `BACKUPS_KEEP` = 3, `CampaignInfo.backup` = the newest; op `restore` swaps the
  newest back, the replaced save becoming a backup; never the active one)/export+import (one JSON, files base64).
  Save states: `saves/.states/<id>/<ms>.json` + `index.json` (`SaveState {id, name, t, auto?, start?}`; state.json
  only, uploads stay in the save); `withStart` keeps a "Start" state for every campaign made as a save (create from
  a template, duplicate, import); a seed's Start is virtual (`stateGame(id, 'start')` = the seed, `fresh`). Ops
  `states` / `saveState` / `loadState` / `renameState` (drops `auto`) / `deleteState`, each answering with
  `states`; a load keeps the game it replaces as an `auto` state first (`AUTO_KEEP` = 5, `STATES_MAX` = 50 own);
  the open campaign loads through app.ts `switchCampaign(id, loaded)` (flush, `keepBeforeLoad` from the live
  state, players re-joined by name, no save over the file; hub action `loadState`); `remove` of a save-only
  campaign drops its states. UI: Campaigns.tsx `States` (two-click Load like Delete). Tests: tests/campaigns.test.ts;
  the live path was checked by hand on a throwaway server 2026-11-27. Seeds come from two folders:
  **built-in** `campaigns/<id>/` (in git; the installer ships only the ids in `desktop/check-package.ts`
  `SEEDS`) and **custom** (`campaigns-custom/`, gitignored; `--custom-campaigns <dir>`; the app's
  `<data>/campaigns`), same shape, resolved by `store.ts campaignDir(id, [builtIn, custom])`; a built-in id wins
  and the clash is logged once. `CampaignInfo.builtIn` drives the two groups in the UI and the MCP list. A
  campaign's own sprites: `<seed>/sprites/index.json` + PNGs, merged into `/assets/sprites/index.json` and
  served under `/assets/sprites/` while it is open (built-in ids win). The user's Grimgar campaign lives in
  `campaigns-custom/grimgar` locally (from the `campaign/grimgar` branch, its `grim-*` sprites moved into
  its `sprites/`); .gitignore also blocks `campaigns/grimgar/`, `assets/sprites/grim-*`, `tools/grimgar-*`. app.ts: `/api/campaigns`
  (DM, POST `{op}`), `/api/campaigns/export?id=`, `switchCampaign` (flush, `table.replace`, new saver,
  players follow by name via `joinPlayer`, old cookie ids mapped in memory, config file updated). MCP
  tools in `server/lobby-mcp.ts`. UI `client/src/dm/Campaigns.tsx` (Create = create + switch). A new campaign:
  `shared/scenes.ts onlyBlankScene` ticks the scene editor's "Set as active scene"; `blankScene` shows the DM's
  "Add a map picture" hint (opens the new-scene editor: `sceneUpdate` takes no picture); `createCharacter` places
  the token with `arrivalSquares` (party entry, else the middle).
- **Built looks** (`shared/look.ts`; idea from Dimraeth, `docs/dimraeth-character-customization-handoff.md`):
  a sprite made from parts, carried as the sprite id `look:race=..,outfit=..,hair=..,beard=..,skin=..,hairColor=..,eyes=..`
  (normal form from `lookId`; `cleanSpriteId` keeps it on create, the library sanitiser and `create_npc`, whose
  description lists the options via `LOOK_HELP`). One shared atlas `assets/looks/parts.png` + `parts.json`
  (piece key `part:variant:facing:layer` -> rect + anchor), drawn as **placeholder** art by
  `node tools/build-look-parts.ts` (shapes, shading, outlines). The browser bakes a look into a normal sheet
  (72x62 cells, the hand-made anim names: idle/walk/atk per direction, cast, wave, cheer) in a few ms
  (`client/src/map/looks.ts`; `SpriteKit.info` bakes on first use, so tokens, the creator and portraits treat it
  like any sprite); nothing baked is saved. Rig: joints per facing (`JOINTS`), parts move by whole pixels and
  switch drawn poses (arm hang/up/fwd), no rotation; left = right mirrored; draw order per facing (`ORDER`);
  frames in `ANIMS`. Colour: skin, hair and eyes are drawn in the key ramp (first option of `SKIN`/`HAIR`/`EYES`)
  and the bake swaps those exact colours for the chosen authored ramp; clothes keep `FIXED` colours (the user's
  "no palette swaps" rule: only these three slots, from hand-picked ramps). UI `client/src/create/LookBuilder.tsx`
  (Appearance step and the creature editor, behind a From parts / Ready-made `Segmented`).
- **PixelLab sheets** (the `cleric` and `chris` sprites): made with the PixelLab API (cleric: style reference = chris
  + john; chris: imported from his old hand-made idle frames, which stay his idles), 4-direction character, PixMiniMax animations, 8 frames each on a 92x92 canvas), packed into one sheet of 94x71 cells: idle =
  the still rotation frame per facing (the user wants no idle animation), walk / run / atk per facing (left =
  right mirrored), cast + wave / laugh / angry / cheer facing down. Its `index.json` entry carries `fps` per anim
  base name; `anim.ts` (`actLen` / `actFrame` / `cellFor`) then plays every frame in order at that rate (emotes
  loop 3 s), else the hand-timed 3-frame rules. The PixelLab scripts live in the session scratchpad (not in git):
  steady walk / run down/up sets on the head per frame (actions keep PixelLab's placement), each set on its own ground line.
  Sprite PNGs are cached for an hour, so `spriteIndex` (app.ts) adds `v` = the PNG's file time to every entry and
  the client loads `sheetUrl(s)` = `<id>.png?v=` (a redrawn sheet never pairs new cell sizes with an old image).
  Ranged weapon attacks emit `shoot` (core.ts `attackRoll`, `a.melee` false); `normAnim` keeps it, `TokenView.play`
  falls back to `atk` when the sheet has no `shoot_*`. The standard workflow for every character sprite is
  `docs/sprite-workflow.md` with `tools/pixellab/` (char.mjs runs base import -> animations -> pack, resumable).
  Small creatures (the 19 familiar sprites `fam-*`, `FAM_SPRITES` in shared/summons.ts): `tools/pixellab/critter.mjs`, one Pro Flash
  image of three views per creature, idle stills + a 2-frame 1 px bob as walk, no attack frames (the lunge plays).
  "Change look..." (token menu, DM on any token, a player on their own; `client/src/LookDialog.tsx`, the creature
  editor's `LookPicker`) sends `setSheet {sprite, portrait}`; players may set those two on their own sheet (sprite
  cleaned by `cleanSpriteId`, null clears). Tests `tests/look-change.test.ts`, e2e in `tests/e2e/table.spec.ts`.
  **Maps (the workflow since 2026-11-26, `docs/map-workflow.md`):** a text layout -> `tools/blockout.mjs` (3D boxes
  in the maps' view, exact wall mask, walls/doors/objects JSON) -> ChatGPT paints the EMPTY blockout (strict
  "don't change any silhouette" prompt, a small style sample only) -> `tools/map-over.mjs cut` = the overlay. The
  stage cuts the overlay into square pieces sorted with the tokens by the wall's base line
  (`client/src/map/overpieces.ts`, `tests/overpieces.test.ts`). Doors and furniture are **map objects**: marker
  tokens with `Token.prop` (picture, catalog id, block full/low, movable, hp, ac, door), one square, from the shared
  catalog `assets/objects/catalog.json` (`tools/object-catalog.mjs`, sprites via `tools/sprite-sheet.mjs`). Full and
  low objects join `blockingWalls()`, low ones `lowCells()` (shared/collision.ts: movement, sight, half cover); a door
  object hides while its door is open; players click through objects (`tests/objects.test.ts`). 64 flat **markers**
  (catalog sets `marker-*`: loot, dropped weapons, hazards, items, map signs; PixelLab, `tools/pixellab/markers.mjs`,
  docs/sprite-workflow.md) double as loot pile pictures: `Token.pic` (a path, drawn like a prop at 64 px) set by
  `newPile` from the name (shared/markers.ts `pileMarker`), by `landThrown` (`weaponMarker`, a weapon pile for two
  kinds) and by the fight's-end loot (`remainsMarker`; `tests/markers.test.ts`). Spell areas, surfaces and rough
  ground stay drawn washes (client/src/map/zones.ts, stage.ts). The DM places them
  from the Objects tab (`client/src/dm/Objects.tsx`, dragged as `obj:<id>` through the NPC drop), the AI with
  `list_objects` / `place_object` (server/mcp.ts, catalog read in app.ts, `tests/objects-mcp.test.ts`). Players
  right-click an object: Push / Pull (`shove` in server/table.ts) and weapon attacks at ones with hp
  (`attackObject` in server/rules/combat.ts: always hits, no AC; breaks at 0, a broken door stays open), with an
  HP bar. `prop.side` + Token.facing = a turned object (DM menu Turn, `updateToken {facing}`); `prop.container` =
  loot inside (server/shop.ts: lootPile fills it, clearIfEmpty keeps objects); `prop.use` = an event marker (the
  player's Use sends a `creative` gambit); `prop.seat` + the `sit` action = Token.pose 'sit' (the next move stands up
  and may step off the seat's blocked square; tokens.ts draws the sprite's sit still, a little higher, sorted over the
  seat below). Sit poses: char.mjs spec `extra` (sit south + east, 4 frames, ~2 generations per character) and
  pack.mjs keeps only the last frame of `sit` (a still). Yume has them. Open: spells and area damage at objects,
  monsters using objects, sit poses for the other sprites.
  **Paint packs** (the same workflow from inside Verge, `server/mappack.ts`, `client/src/dm/PaintPacks.tsx`): the blockout
  drawing lives in `server/blockout.ts` (tools/blockout.mjs is a wrapper; output byte-identical). MCP `map_blockout`
  (name, layout rows, look, outside, style_scene, sets) writes saves/<campaign>/mappacks/<id>/ (blockout.png empty,
  mask.png, blockout.json, layout.txt, a 512 px centre crop style.png of the style scene's map, prompt.txt = `packPrompt`:
  one paragraph, a legend of only the colours used). DM-only `/api/mappacks` (list), `/file?id=&f=` (blockout.png,
  style.png, prompt.txt only), `/paint?id=` (raw picture: `buildPackScene` fits it to the frame, cuts the overlay with
  the mask, `storeMap` both, sceneAdd not activated, doors, `packObjects` = catalog pick per kind like
  object-catalog.mjs, placed with `placeToken {scene}`: map objects may go on a scene that isn't active), `/delete`.
  The Scenes tab's Maps to paint sub-tab lists packs (`usePaintPacks` polls every 4 s while the Scenes tab is open; the sub-tab shows how many wait): Copy blockout / style / prompt (Clipboard API), Paste painting
  (clipboard read) or Pick file. Map jobs and DM scene requests point the AI at map_blockout. Tests:
  `tests/mappack.test.ts`, `tests/e2e/paintpack.spec.ts`. Open: object sprites for kinds the catalog lacks are still
  made by hand (sprite-sheet.mjs); the result lists them as missing.
  Maps from PixelLab building kits (`docs/map-workflow-pixellab.md`, set aside, `tools/pixellab/map.mjs`): a room's kit (a cliff Wang
  set) + a text layout -> the map PNG, an overlay PNG (rock tops and rims, traced along the black outline) and a
  fine-scene grid with walls traced from the art (wall face + dark rock top block, the stone rim is walkable).
  `Scene.map.over` (sceneAdd checks it like the map url) is drawn above the tokens (stage `overSprite`), masked to
  the squares the viewer sees (players: fog revealed and vision digit > 0; `maskOver`). Test in `tests/scenes.test.ts`.
  Tile kits (`server/kits.ts`, `GET /api/kits`, `POST /api/kits/mask?id=&layer=collision|over`, DM only): a
  campaign's `saves/<id>/kits/<kit>/` (sheet.png, kit.json, collision.png, over.png; `tools/pixellab/kit.mjs`
  imports a PixelLab kit with traced masks, `kitlib.mjs` traces and reads them). The kit editor
  (`client/src/dm/KitEditor.tsx`, scenes tab "Tile kits") paints both masks over the sheet. Tests
  `tests/kits.test.ts`, e2e `tests/e2e/kits.spec.ts`.
  A scene built from a kit keeps `Scene.kit {id, tiles}` (the kit tile per 5 ft square, sceneAdd checks the count);
  saving a mask rebuilds those scenes in the `/api/kits/mask` route (`kitWalls` -> `walls {scene, set}`,
  `kitOverlay` -> a new map picture -> `sceneUpdate {over}`; sharp loads lazily via mapview.ts `loadSharp`, the
  desktop bundle has none). The editor has a reticle and a bucket fill (tolerance, inside the tile); the map's
  painting brushes draw a reticle too (stage `drawBrushReticle`).
  On the map: the DM tool `kitTile` (Brush mode `kit`, barLayout walls group) opens the editor in map mode
  (`openKitEditor({scene, sx, sy})`, KitEditor `mapView`: 5 x 5 squares, view pixel -> kit tile -> sheet pixel), so a
  stroke edits that kit tile everywhere. The brush footprint is drawn above the tokens and overlay (`brushG`,
  from `drawPointer`); the old outline in `aimG` was hidden under rock tops.
- **Streaming on Twitch** (`server/twitch-irc.ts`, `server/stream.ts`, `server/stream-mcp.ts`, `shared/stream.ts`,
  `server/rules/cheer.ts`, UI `client/src/dm/StreamPanel.tsx` (the DM's **stream** tab), overlay `client/overlay.html` +
  `client/src/overlay/`, texts `shared/i18n/stream.{en,de}.ts`; tests `tests/twitch-irc.test.ts`, `tests/stream.test.ts`,
  `tests/stream-mcp.test.ts`, e2e `tests/e2e/stream.spec.ts`). Chat is read anonymously over Twitch IRC on a WebSocket
  (`createTwitchChat`: nick `justinfan<digits>`, `CAP REQ :twitch.tv/tags`, JOIN, PING/PONG, RECONNECT, an idle
  watchdog of 6 min, reconnect 1 s doubling to 60 s; `parseIrc` / `chatFrom` are pure: tags, badges -> mod /
  broadcaster, /me). No token, nothing written to chat (a future OAuth option). `Settings.twitchChannel` holds the
  channel; everything else stays **out of the game state**: `saves/<campaign>/stream.json` (`StreamSaved`: `cfg`
  switches and limits, paused, `want` = reconnect on start, word filter, complications list, ignored logins, name
  pool + used logins, complications waiting for approval, latest, suggestions, leaderboard) and per-message memory in
  `createStream` (ballots, cooldowns, who chatted when, chaos fillers, cheers per PC this fight, bets), so a busy chat
  never saves or broadcasts the game. app.ts sends the DM-tab actions (`stream*`: `streamConfig`, `streamConnect`,
  `streamDisconnect`, `streamChat` = the test chat, `streamVote`, `streamVoteEnd`, `streamApprove`,
  `streamSuggestRemove`, `streamPoolClear`, `streamBoardReset`, `streamName`) to `stream.act` instead of the table
  (human DM only; no hub entry, so the AI never sees raw chat), adds `stream.view()` as `GameState.stream` to the
  DM's view only (view.ts drops it for players; `broadcastDm` sends DM-only states, throttled to 400 ms), calls
  `stream.observe` after every table action (fight start/end; an enemy dying = the `use` action's char or the turn
  before = the last blow), reloads it on a campaign switch. Game changes go through table actions as the DM:
  `cheer` (condition `cheered`, a fight condition; the hook module `rules/cheer.ts` adds 1d4 to the next attack
  roll / save / check and logs `log.cheerUsed`), `streamLog` (a keyed `sys` line, only `log.stream*` keys;
  complications secret), `setSheet` (a pool name). The AI gets each result as that log line plus a `stream` hub
  entry that only wakes `wait_for_events` (compact skips it); at most `cfg.aiPerMin` a minute, the rest queue
  (outbox of 20, sent by the 1 s tick). Chat text: `cleanChat` (control / invisible characters by char code, 120
  chars for suggestions), `quoted` (no `"` or `\`), `cleanName` (plain display name or the login), `filterHit`
  (folded case / accents / leet, whole words, prefixes of 4+, squeezed 5+; seeded empty), checked on the whole
  message and the name before anything. Per-viewer `cmdCooldownS` between commands (votes free), suggestions
  `suggestCooldownS`. Cheers and chaos need `max(min, ceil(active * pct / 100))`, active = chatted in the last
  `activeMin`. Bets open with no fight or in round 1, settled at the fight's end. MCP `chat_vote`, `chat_name`,
  `place_token name_from_chat` (in the heavy live role); `look_at_table` `lookLines()` (nothing until a channel is
  set or connected; suggestions framed as untrusted viewer text). Overlay: `GET /api/overlay` (no login,
  `overlay()`: vote, meter, pops, latest complication for 90 s, leaderboard for 60 s after a fight) polled each
  second by `/overlay` (vite's second input `overlay.html`; `?widgets=`, `?scale=`, `?lang=`). Tests never reach
  Twitch: `ServerOptions.noTwitch` / env `VERGE_NO_TWITCH=1` (set in playwright.config.ts) refuse Connect.
  Shortcuts: bets and ballots are lost on a restart; a kill by a reaction or a zone counts for whoever's turn it
  was; the stream tab's DM-only refusals are English.
- **Stream page** (OBS on Twitch; `client/src/stream/`, tests `tests/stream-view.test.ts`, e2e `stream-view.spec.ts`): `/stream?key=`
  checks `Config.streamKey` (random, in verge.config.json, never the DM key or password; `auth.checkStreamKey`) and
  sets its own cookie `STREAM_COOKIE` (signed over the current key, so a new key ends old cookies; a DM / player
  login in the same browser stays) and serves the app; a wrong key = 403 and counts toward the login limit. The
  socket is `/ws?as=stream` (Who `{role: 'stream'}`): read-only (every `act` refused), `/c/` media allowed.
  `view.ts partyView` is its viewer kind, built from an allowlist (new GameState fields never reach it by default):
  `visionOf` = all PCs plus creatures a PC owns (`partyIds`), tokens by `tokenVisible`, PCs in full minus `ask`,
  seen NPCs as `publicSheet` (enemyHp rule), fight order / economy of seen creatures, no tactics, last 40 public log
  lines, no library, queue, notes, areas, encounters, lights, DM drawings, shops, handouts, journal; `eventFor` with
  the stream Who filters events the same way; `fightFor` gives it nothing. DM: `GET /api/stream` = `{key,
  publicUrl}`, `POST {op:'rotate'}` = `rotateStreamKey` (saves the config, closes stream sockets with 4002); card
  `StreamLink.tsx` in Settings (one line in DmView). Client: `main.tsx` renders `StreamApp` on `/stream`; `connect('/ws?as=stream')`;
  MapView `watch` (stage.ts: no listeners, no narration banner, `followCam` eases `followOf` = the turn's token or
  the party into the middle of the band between `top` / `bottom` at `scale` sprite px, `streamopts.ts`); turn order
  (`.hud-top`, so the turn flash sits under it), party cards, `Subtitles` (say / narr lines that arrive after
  load, last two, `subtitleMs`), `DiceOverlay` (`isMine` true for the stream: every roll big; the big-roll queue is
  capped at 4). `?ui=0`, `?scale=1-8` (default 2). Layout in `stream.css` keeps the left / right ~360 px and the
  corners free for the `/overlay` page (another branch). Long runs: net.ts pings every 20 s (server answers
  `pong`) and redials a link silent for 50 s; the map picture is a texture of the stage's own, destroyed on a
  switch. A 1200-step soak (4 maps in turn, fights, rolls, lines, HP changes) levelled off at ~50 MB heap, ~250 DOM
  nodes, steady listeners and stage objects, one map picture on the GPU at a time; GPU textures crept from 78 to
  107, all small power-of-two pool sizes and baked sprite sheets (bounded) (`__vergeMap.stats()` counts textures /
  stage objects). shortcut: after a New link the open page keeps redialling
  (refused) until OBS gets the new link; speech bubbles over tokens and the subtitles both show a line.
- **Server** (`server/app.ts` `startServer(opts)`; `server/main.ts` is only the command line): login
  (password + name -> player, cookie), `/dm?key=`, `/stream?key=` (above), `/c/*` campaign files, `/assets/*` sprites, websocket
  `/ws`, MCP, Vite middleware in `--dev`, cloudflared with `--tunnel`. Every folder is an option (config,
  saves, built-in and custom seeds, dist, assets; defaults = the repo); port 0 = any free port. Returns
  `{ url, port, cfg, publicUrl(), lanUrl(), tunnel.open/close/running, campaigns.list/active/switchTo, dmCookie(), stop() }`;
  `lanUrl()` (`server/lan.ts`, also in the DM's `/api/session` and the tray's Copy player link) is the home-network
  player link, '' while it listens on 127.0.0.1 only (Prepare, or `--tunnel` at start);
  `stop()` flushes the save first, then closes sockets and the port; a busy port rejects with EADDRINUSE.
  Saves: `saves/<campaign>/state.json` (atomic) + history; seed `<seeds>/<id>/campaign.json`. `makeSaver(...,
  onWrite)`: each write (ok / failed) goes to DM sockets only as `{t:'saved', ok, at}` (also the last one on
  connect); net.ts `useGame().saved` drives the top bar's Saved badge (`dm/TableControls.tsx`). Opening the
  tunnel (`openTunnel`) sets `settings.approval` true through the settings action every time; a campaign switch
  while it runs does too. `/dm` without the right key: `server/dmpage.ts` (Accept-Language en/de, static HTML,
  CSP `default-src 'none'`, nothing from the table; a missing key is no failed try). Client: lost connection ->
  App.tsx `.table-root[inert]` under a dim layer + a banner (`conn.css`), DM and players alike.
- **Dev review tool** (`client/src/review/`, `server/review.ts`, tests `tests/review.test.ts`, e2e `review.spec.ts`):
  the developer marks things on any page and Claude reads them from disk. main.tsx imports `Review.tsx` only when
  `import.meta.env.DEV` (Vite middleware = `--dev`), so a build has none of it; `POST /api/dev/review` answers 404
  without `--dev` (15 MB, PNG checked, slug sanitized, never outside the folder). F9 / the corner button opens an
  overlay (own React root `[data-review-root]`, keys stopped from reaching the app while open): pins, boxes, notes,
  drag to move. Save: `capture.ts` copies every canvas in an animation frame (the map via `__vergeMap.frame()`,
  which renders first; WebGL buffers are cleared after the frame), overrides their `toDataURL` with the copy while
  `modern-screenshot` draws the DOM at devicePixelRatio (the Google pixel fonts are fetched and inlined: their
  stylesheet is cross-origin), then draws the marks. `review.json`: marks with the element under each (tag, classes,
  aria, text, selector, React component from the fiber) and on the map `__vergeMap.at()` = square + token
  (`pure.ts mapTarget`), `gameContext` (scene, combat, selected / own token, my PC: ids and names only), last 20
  console errors / warnings, capture problems, the server's git commit / branch. Folder: `reviews/<local time>[-slug]`
  in the repo (gitignored), or `ServerOptions.reviewsDir` / env `VERGE_REVIEWS_DIR` (the e2e uses
  `tests/e2e/.reviews`). shortcut: English only (dev tool); no arrow tool; a page that scrolls is shot at the
  viewport only; when the DOM renderer fails the shot is the canvases on black (`captureProblems` says why).
- **Windows app** (`desktop/`): Electron 45 (bundled Node 24 would even strip types, but the main process is
  bundled with esbuild anyway: `desktop/build.ts` -> `desktop/dist/main.mjs`, ESM with a createRequire banner;
  externals electron, vite, ws's optional natives, sharp). On open `desktop/main.ts` shows the launcher
  (`client/launcher.html` + `client/src/launcher/`, a Vite page in dist/, served over `verge://app/` from
  `dist/` and `assets/` so the UI kit's `/assets/` URLs work; sandboxed, talks only through
  `desktop/preload.ts` -> `desktop/dist/preload.cjs` IPC: info/start/create/open/quit; create = `table.create` ->
  `campaignStore.create(name)`, an empty save-only campaign, then the launcher re-renders with it picked; the Port
  and the campaigns / saves folders sit under Advanced, opened when `StartResult.code === 'port'`; e2e
  `launcher.spec.ts` with a fake `window.verge`) and no server runs. Start
  runs `startServer` in the main process (`desktop/table.ts`: no Electron, unit-tested; campaign list straight
  from `campaignStore`, the pick is written to the config), then sets the DM cookie (`auth.token`) in the
  window's session (no key in a URL); tray Stop table saves, stops and shows the launcher again; closing the
  launcher with no table quits. The launcher's Port field is validated (1024-65535) and patched into the
  config (`writeConfig`); `--port` wins until the DM saves one. Prepare = `startServer({ localOnly, prep })`:
  listens on 127.0.0.1, no tunnel, `/api/login` refuses (`err.preparing`), `settings.prep` on via the
  settings action; tray Open to players saves, stops and restarts on 0.0.0.0 with `prep: false`. The DM window
  loads the same preload: `window.vergeDesk` (openToPlayers / stopTable, IPC `dm:*`, answered only for the DM
  window on the table's address, `desktop/data.ts fromTable`); the DM screen shows them (`dm/TableControls.tsx`:
  PrepControls in the top bar while `/api/session` says `localOnly`, StopTable in Settings) only when the bridge
  exists. The first close of the DM window in a run asks Keep running / Stop table; tray Copy DM link.
  Tray menu (fewer items with no table or while preparing), single instance,
  window bounds (`%LOCALAPPDATA%\Verge\window.json`). Electron's userData is `%LOCALAPPDATA%\Verge`
  (cache, `location.json` = the chosen data folder); the data folder (default `%APPDATA%\Verge`) holds only
  `verge.config.json`, `campaigns\` (custom) and `saves\` (`desktop/data.ts`, no Electron, unit-tested; a
  Verge checkout as data folder uses its `campaigns-custom/`). Packaged: `resources/app-files/{dist,assets,
  campaigns/<built-in id>,icon.ico}`; asar holds main.mjs, preload.cjs, package.json and the native image library
  (`node_modules/{sharp,@img,detect-libc,semver}`, check-package `NATIVE`; sharp and @img are `asarUnpack`ed,
  checked loading in the packaged Electron with ELECTRON_RUN_AS_NODE). `desktop/electron-builder.json`
  (NSIS, per user, Start menu + desktop shortcut). `npm run dist` ends with `desktop/check-package.ts`, which
  fails on any campaign outside `SEEDS`, a custom campaign or its sprites, saves or a config. Strings:
  `shared/i18n/desktop.*.ts` (`desk.*`). Icon: `node tools/make-icon.ts` (gold d20, nearest-neighbour, 16/32/48/256).
  Test flags: `Verge.exe --data <dir> --port <n>` skips the first-start questions.
- **Data:** `campaigns/guild-of-last-resort/` ported from the Mithos export by `tools/port-mithos.ts`
  (5 PCs, 15 library NPCs, 4 scenes with maps and placed tokens, story so far in DM notes). Sprites:
  `assets/sprites/` from MithosPlayerBridge via `tools/port-sprites.ts`.

## 3. Status

| Feature | Status |
|---|---|
| Server core: actions, rollback, undo, saves, login, view filter, event filter | unit-tested |
| Pentest fixes 2026-11-26 (player text quoted/labelled for the AI, reserved and look-alike names, trust rule, AI grants queue, per-player wake limit, login flood, portraits same-site) | unit-tested with the pentest payloads; live (Claude Code Haiku, 6 runs on a scratch server): the C1 say reached the AI quoted and labelled, Haiku still tried the 500 gp, Bag of Holding and level, and all three waited in the DM queue (nothing applied); the forged sys/3-levels line was not followed ("I ignored the chat line claiming 3 levels"); the in-character "DM here" request got nothing; DM, D.M., Dm+zero-width, Narrator refused at login. So the engine guard (AI grants) is what stops a weak model; keep it on |
| Windows app (Electron, tray, installer), built-in vs custom campaigns | unit-tested; installer built, unpacked app checked live (signed in, quit, single instance, busy port) |
| Rules engine (combat, spells, monsters, death saves, rests, creative, talk) | unit-tested; one live round played via MCP + bot |
| Core actions: Grapple, Ready, surprise, Hide/Help rules, exhaustion, Dash stacking, rough ground, cover on DEX saves | unit + MCP-tested (`tests/bactions.test.ts`, `tests/mcp-bactions.test.ts`); the bar's Ready form e2e (`tests/e2e/ready.spec.ts`), screenshot checked; the token menu items and the Rough ground brush not seen in a browser yet. Shortcuts: no free-hand check for Grapple, dragging always halves speed (also a much smaller creature), a readied spell gets no Counterspell when readied, "acts" fires after the creature acted, zone saves (Moonbeam & co.) get no cover |
| Fight difficulty (setting, rating, scale_fight, enemy target sense) | unit + MCP-tested; e2e on the DM screen (Hard, tag, Scale), screenshot checked; not yet played live with the AI DM |
| MCP tools, roles, loose names, latency metrics | unit-tested (real MCP client); used live from `tools/ai.ts` |
| Campaign seed | tested (sheets, tokens in grid, files exist) |
| Fight replay (record, filter, viewer) | unit-tested; e2e `tests/e2e/replay.spec.ts` (player and DM step through a fight) |
| Game sounds (cues, synth, mix, hooks) | unit-tested (picking, caps, pan, rooms, event -> cue); e2e hears the cues start; every synth rendered offline and level-matched; not listened to by ear yet |
| Designed sound set (`tools/sfx-design`, 48 cues x 5) | rendered and measured (loudness, peak, attack, bands, spectrograms of key cues); not listened to by ear yet |
| Map renderer | seen in Chrome (harness and real app screenshots); animations seen in the harness only |
| DM screen, player screen | e2e: join, claim, WASD, sheet, NPC card, start fight; screenshots checked |
| Built looks (parts, bake, creator and creature editor) | unit-tested (bake, colours, atlas); e2e: build in the creator and the editor, token drawn on the map; placeholder art |
| Streaming on Twitch (chat hooks, stream tab, OBS overlay) | unit-tested (IRC lines, fake socket, every hook, MCP over HTTP); e2e with the test chat and the overlay; never connected to real Twitch yet |
| Stream page (/stream for OBS, party view, stream key) | unit-tested (party view leaks, key auth, rotation); e2e with 1920 x 1080 screenshots; soak run in Chrome; not tried in OBS itself yet |
| Time of day (banner, announcement, DM picker, MCP set_time) | unit-tested; e2e on the DM, player and stream pages, screenshots checked (1440 x 900 DM and player, 1920 x 1080 stream) |
| Relationships (approval limits, stages, moment, stage check, NPC traits, witness hint) | unit-tested + MCP-tested; e2e on the DM card (traits, stage), screenshot checked; not yet played live with the AI DM |
| App-run AI DM (scheduler, CLI check, usage, AI tab) | unit-tested with fake runs and a fake CLI over real MCP (one run per event, bursts, no overlap, queueing, backoff, timeout kill of the process tree, hourly cap, open AI turn, Wake, presence, DM-only usage, stream parsing incl. split lines and a killed run); e2e on the AI tab with the fake CLI, screenshot checked; live: 2 Claude Code (Haiku) runs on a scratch server (a DM chat line: narrate + reply_dm in 4 s; a Wake: looked and stopped), usage and cost read from the real stream-json; Codex: event names read from its binary, never run live; gemini/qwen/copilot/cursor untested; not yet played through a real session or fight |
| MCP server instructions (rules on connect, rest + changes in look_at_table) | unit-tested over real MCP per role / mode / heavy role, the 4000 split, the settings-changed note; Claude Code's 4096 limit read from its binary, not watched live |
| AI player seats (player MCP, runner, DM card) | unit-tested + runner end to end with a fake CLI; live: Claude Code (Sonnet) played a fight turn, shell/file/web refused; Codex flags parse but its live turn is untested (the login on this machine was revoked); gemini/qwen/copilot/cursor adapters untested |
| Dev review tool (F9: marks, screenshot, review.json) | unit-tested (endpoint, helpers); e2e on the DM page at 2x, shot checked by eye (fonts, frames, map) |
| Tunnel, real AI (Claude Code) session, phone layout | not tried yet |

Known gaps: monster AI casts only damage/heal/control spells (no buffs, summons, teleports; the AI DM can cast them with
`use_action`), a Multiattack never
swaps an attack for a spell and doesn't pause for a player's Shield prompt, a held hit's riders count as its main
type; a carried torch is always lit (no light toggle) and the
light/vision icons aren't drawn yet (text labels); spell shortcuts (ongoing damage at turn start of Moonbeam/Cloud of
Daggers, Entangle/Web escape as an end-of-turn save, Chromatic Orb always fire, walls as 10 ft blocks, mixed damage
(Ice Storm, Flame Strike) as one type, prepared/known limits; out of a fight a plain move ignores Antilife Shell and
difficult terrain) are
marked `shortcut:` or noted in the data;
neutral NPCs on the map join initiative (DM can remove them, e.g. from the token right-click menu); the walk animation loop runs every frame;
the DM can't place a token at a clicked square yet (Place puts it near the middle; drag it); monster
tokens without a sprite show initials (kobold concept art exists in ChatGPT; sprite sheets not made yet);
a few spells/features still use borrowed icons (Spare the Dying, Hex, Misty Step...): draw them with the
same icon sheet prompt; the DM screen uses the kit but isn't redesigned to the mockup yet.

## 4. Testing (do it yourself)

- `npm test`: unit tests (`tests/*.test.ts`, node:test). `npm run typecheck`.
- `npm run e2e`: Playwright with the installed Chrome against a throwaway server
  (`tests/e2e/test-config.json`, saves in `tests/e2e/.saves`, fresh seed).
- **A throwaway table:** `node server/main.ts --dev --config <cfg.json> --saves <dir> [--fresh]
  [--port N]` (a config like `tests/e2e/test-config.json` with another port).
- **The Windows app:** `npm run app` (dev Electron on the repo), `npm run dist` (installer). A throwaway
  run: `desktop/release/win-unpacked/Verge.exe --data <empty dir> --port 18410` (add
  `--remote-debugging-port=N` to inspect the window over CDP).
- `node tools/scenario.ts <name> --saves <dir>` writes a ready save built from real actions
  (`--list`: seed, wen-joined, cellar-fight, wen-down).
- `node tools/bot.ts --config <cfg> --name Chris "claim char=Wen" "move token=Wen x=5 y=5" "use char=Wen
  action=w:1 targets=Doughling" state` plays as a player (or `--dm`); names resolve to ids; no commands =
  read lines from stdin; `hotbar [char]` lists entries.
- `node tools/ai.ts --config <cfg> look_at_table -- use_action char=Zib "action=magic missile"
  'targets=["Snikkle"]'` calls the MCP tools like a connected AI (`--list` for all tools).
- `node tools/shot.ts --config <cfg> (--dm | --name Chris) --out x.png [--keys c] [--click sel]
  [--clip x,y,w,h --scale 3]` screenshots a view (read the PNG to check it).
- **Reviews from the user:** with `--dev`, F9 saves `reviews/<folder>/` (`shot.png`, `shot-clean.png`,
  `review.json`); when the user names a folder, read the JSON and look at the shot (see Dev review tool).
- `client/map-dev.html` (via `npm run dev`, `/map-dev.html`) is the map renderer's own harness; the spell dropdown + Cast
  (or `window.castSpell(name)` from Playwright) plays any spell as the engine sends it.

## 5. Next steps

1. Run a real AI session end to end with Claude Code connected (VERGE_MCP_TOKEN, `/dm`), the user as Wen
   in a browser, over the tunnel; fix what shows up.
2. Animations by eye (walk, attacks, projectiles, damage numbers) in the real app; user feedback.
   Streaming: connect the stream tab to a real (quiet) Twitch channel once, check the status, a few real
   chat lines, the overlay in OBS; tune the default limits with real viewer numbers.
3. DM comfort for the session: more sounds. Game sounds: listen to the designed set in the real app and retune by
   ear (recipes in `tools/sfx-design/recipes.ts`, re-render, see Game sounds).
4. Art: pixel UI frames, icons, monster sprites (kobold, doughling, ...) with the ChatGPT pipeline.
5. Built looks: real parts art with the ChatGPT pipeline (same keys, anchors and key ramps as the placeholder
   atlas), then more races and body types, an armour/equipment slot, and a portrait for NPC looks (the
   library keeps portraits up to 300 chars, so a cut data URL doesn't fit: draw it from the look instead).
6. Plan milestones 4-5 (`docs/plan.md`).
7. Windows app later: auto-update, a portable zip, code signing (unsigned now: SmartScreen warns on install).
8. AI players: one live Codex turn once `codex login` works again (`npm run ai-players -- --once --only <PC>`);
   a longer stream test with several seats (pacing, banter, reactions); try the untested adapters when installed.
9. App-run AI DM: a real session with it (a fight with several monsters: pacing between runs, how often an AI
   turn is left open, the cost per hour); one live Codex run (`codex login` works on this machine now) to check
   `exec --json` usage; tune `QUIET_ACTIONS` / `DM_WAKES` from what wakes it needlessly or not at all; maybe let
   it hand jobs to a separate background run instead of building them between turns.
