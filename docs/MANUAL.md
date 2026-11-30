# Verge

A web virtual tabletop for D&D 5e that plays like Baldur's Gate 3, with a pixel-art SNES-style look and
an optional AI dungeon master. Players join with a link and a password; nothing to install.

## Start

Needs Node.js 24 or newer.

```
npm install
npm run dev                  # development: one server with live reload, http://localhost:8090
npm run build && npm start   # normal use
npm start -- --tunnel        # also opens a Cloudflare link for players over the internet
```

The first start writes `verge.config.json` with the table password, the DM key, the AI token and the stream key, and
prints the links (the DM screen shows the player link and the table password later too: **Invite players** in the top
bar, or clicking "No players online", opens them in a popup; the same card is under **Settings > Players join**;
the password stays behind Show, and **Copy invite** copies the link and the password as one text for a chat). The player
link is this PC's address in your home network (like `http://192.168.1.23:8090`),
which friends on the same Wi-Fi can open; `localhost` only works on your own PC and is shown only when there is no
network. While the table runs in Prepare (Windows app) the card says players can't join yet instead. The same card has **Open internet link**: it starts the Cloudflare tunnel while the
table runs (the link appears a few seconds later; Close stops it), so `--tunnel` is only needed to have it open
from the start. Opening it always switches **Players need my approval to join** on (anyone with the link can try; you
may switch it off again while it runs). For the tunnel, install cloudflared once: open a terminal (Start menu, type
"Terminal") and run `winget install --id Cloudflare.cloudflared` (winget is Windows' app installer); the card shows
these steps with a Copy button when cloudflared is missing.

`/dm` without the DM key (or with a wrong one) shows a page in the browser's language that says where the DM link
comes from (the Windows app's tray icon: click it, or **Copy DM link**; the "DM:" line Verge prints at start;
`dmKey` in `verge.config.json`). It shows nothing of the table.

`verge.config.json` holds passwords: never share or commit it. The game saves itself to `saves/` (a copy
goes to `saves/<campaign>/history/` every few minutes). Delete `saves/<campaign>` to start over from the
campaign as ported. If `state.json` ever can't be read, Verge moves it aside (`state.json.broken-<time>`) and
starts from the newest good copy in `history/`, saying so in its console. If `verge.config.json` or
`saves/ai-seats.json` can't be read, Verge does not start and names the file: fix it, or move it away to get a
new one (a new config means new links, password and AI token).

## Windows app

The DM can run Verge as a normal Windows program instead of a terminal: install it with
`Verge-Setup-<version>.exe` (Start menu entry and desktop shortcut "Verge"; no admin rights needed). Players
still only need the link and the password in their browser.

- **First start** ("Welcome to Verge") asks where to keep your campaigns, saves and settings: the standard folder
  `%APPDATA%\Verge` or a folder you choose. A folder that already holds a Verge table (with
  `verge.config.json`) is used as it is. Otherwise it offers to copy an existing table in (pick the folder
  you ran Verge from before): `verge.config.json` (the table password, DM key and AI token stay the same),
  your custom campaigns and `saves/`. Nothing is ever kept in the install folder.
- **Starting** Verge opens the launcher: pick the campaign (the last one played is selected; arrow keys move
  the pick, "More below" shows while the list goes on), or **+ New campaign...**: type a name, **Create**, and
  the new empty campaign is picked (with no campaigns yet the name field is there at once). Then **Start
  table** or **Prepare**. Nothing runs and no port is open before that, so players can't join yet. **Open
  data folder** opens the folder with your campaigns, saves and settings. **Advanced** holds the **Port**
  (8090 by default; type another, e.g. 8091 while another Verge uses 8090: 1024 to 65535, saved in
  `verge.config.json` when you start) and the campaigns and saves folders; it opens by itself when the
  port is taken. Closing the launcher quits Verge.
- **Start table** starts the table and opens the DM screen, already signed in as DM, with the curtain open
  (players see the map; also after a Prepare that was stopped without opening). The window remembers
  its size and place. The first time you close it, Verge asks: **Keep running** (the table stays on in the tray,
  the d20 icon by the clock; click the icon to open the DM screen again; later closes just hide the window) or
  **Stop table**. **Stop table** is also in the DM screen's **Settings** (two clicks) and in the tray: it saves,
  stops the table and brings the launcher back. Starting Verge a second time brings the launcher or the DM screen to the front. If the port
  is taken, for example by a Verge started from a terminal, the launcher says so and opens **Advanced** at the
  Port field; type another port or close the other program, then start again.
- **Prepare** starts the table for you alone: only this PC can reach it (not your home network, no
  internet link), players can't log in, and the **Curtain** is down. The window title, the tray icon and the
  DM screen's top bar say "preparing". The AI DM can connect as usual (`http://localhost:<port>/mcp`). When you are
  ready, press **Open to players** in the DM screen's top bar (or in the tray): Verge saves, starts the table again
  for everyone with the curtain open and reopens the DM screen. (Prepare is the launcher's this-PC-only mode; the
  **Curtain** switch on the DM screen only hides the map from players who are already in.)
- **Tray menu** (right-click the icon) while a table runs: Open DM screen; Copy DM link (for a browser on this
  PC; it holds the DM key, keep it to yourself); Copy player link (the internet
  link while it runs, else this PC's address in your home network; the balloon shows the table password
  too); Start / Stop internet link (needs cloudflared: `winget install --id Cloudflare.cloudflared` in a terminal; Verge
  tells you how if it is missing); Campaign (switch); Open campaigns folder (your custom campaigns); Open saves
  folder; Connect AI (the MCP URL and token, with buttons to copy them or the Claude Code command); Stop
  table; Quit Verge (saves first, then stops the table). While preparing, Open to players replaces the
  player link and internet link items. With no table: Open launcher, the two folders, Quit Verge.
- **Data folder** (default `%APPDATA%\Verge`): `verge.config.json`, `campaigns\` (custom campaigns) and
  `saves\`, all plain files: back them up by copying the folder. The built-in campaigns come with the app.
- **AI DM:** the MCP endpoint and token are the same as with `npm start` (`http://localhost:8090/mcp`,
  token from the tray's Connect AI). To let Claude Code work on the campaign files, start it in the data
  folder. To use another data folder later, delete `%LOCALAPPDATA%\Verge\location.json` and start Verge.

## Players

Open the link, type your name and the table password, pick your character. If the DM asks for approval
(on by default with `--tunnel`), a new name waits on a "Waiting for the DM to let you in..." screen first.
Your browser remembers you for 30 days. A name the table already knows only gets straight in from that
player's own browser: while they are at the table nobody else can log in with it ("That name is already at
the table"), and from another browser (a new device, cleared cookies) the login waits for the DM, even with
approval off. When the DM lets it in, that browser plays as the known player.

If there is no character to pick and the DM hasn't allowed creating one, the pick screen says so ("No character to
pick yet"): wait there, the DM is told and can let you create one.

If the connection to the table drops (the server stopped, the network or the internet link blipped), a banner
says so on the DM's and the players' screens, and the screen under it is dimmed and takes no clicks until Verge
has reconnected by itself.

- **Create a character** (when the DM allows it under Settings): "Create a new character" on the pick screen
  opens a BG3-style builder: Race (subrace, traits, picks), Class (the 12 PHB classes and the Artificer from
  Tasha's Cauldron of Everything; level-1 features and their picks, skills,
  tools, equipment or rolled gold), Background, Abilities (point buy 27, standard array, or 4d6 drop lowest
  rolled by the server, once, in the log), Spells (cantrips, known / spellbook / prepared, always-prepared
  shown locked), Appearance (name, map sprite, portrait cut from the sprite) and Review. The map sprite is
  **From parts** or **Ready-made**: from parts you pick race, clothes, hair and beard with ◀ ▶, skin, hair
  and eye colour from swatches (or **Random**), and the preview walks and turns; ready-made picks one of the
  drawn sprites, all with 8-frame walk, run, melee and ranged attacks, cast and emotes; there is a generic
  character for every class (Barbarian, Bard, Cleric, Druid, Fighter, Monk, Paladin, Ranger, Rogue, Sorcerer,
  Warlock, Wizard; the Artificer's comes as sprite `artificer`). The parts art is a placeholder for now (one race). The sheet on the
  right updates live. Hover (or focus) anything you can pick for a tooltip: a race's bonuses and traits, a
  class's proficiencies, casting and level 1-3 features, a spell's school, range, components and dice, an
  item's stats, what an ability, skill or fighting style does (a race, class or background in the list
  shows its tooltip over the sheet on the right, so the picks stay visible). The builder starts from a
  suggested fighter and picking a class fills in that class's suggested picks (name, race and background
  stay); **Suggested build** on the Class step fills in a whole starter character for the class (race,
  background, abilities, skills, equipment, spells), so a new player only has to type a name. The new PC is yours and gets a token on the map.
- **Level up:** when the DM grants a level, a gold "Level up ready" button appears (also on the sheet):
  roll the hit die or take the average, pick the subclass when it's due, the new features' picks, the
  Ability Score Improvement at 4, new spells and the prepared list; a summary, then Level up. Bards, rangers,
  sorcerers, warlocks, Eldritch Knights and Arcane Tricksters may also **replace a known spell**: pick the one
  to forget, then the one to learn instead (any level you have slots for). Every class goes to level 20 with its
  capstone; spells go up to 9th level (7th-9th level slots, a warlock's Mystic Arcanum at 11/13/15/17).
- **Multiclassing:** the level-up screen starts with **Class**: your classes, and every other class you could take
  the level in. A new class needs 13 in its main abilities and in those of your classes (PHB p. 163; a greyed
  button says which score is missing). It comes in at level 1 with only its multiclass proficiencies (light armor
  and a skill for a rogue, shields and weapons for a barbarian, no saving throws), the average of its own hit die.
  Features, ASIs, subclass and spells follow the level in each class; proficiency and cantrips the total. Spell slots
  use the multiclass table (full + half paladin/ranger + a third of Eldritch Knight/Arcane Trickster + half artificer
  rounded up); a warlock's pact slots join at their level and come back on a short rest. Hit dice: one pool per die
  size (the biggest spent first). Extra Attack and Unarmored Defense from two classes don't stack; a Fighting Style
  picked in one class isn't offered again. The sheet shows "Fighter 5 / Wizard 3"; old saves with that text are read
  on load.
- **XP:** XP from rewards adds up on the sheet; when it reaches the PHB amount for a level above yours, the level is
  granted (milestone tables keep giving Levels and are not affected).
- **Prepare spells:** clerics, druids, paladins (from level 2), wizards and artificers have a **Prepare spells**
  button on their character sheet (C). The window shows the spells you can prepare by level (wizards: the
  spells in your spellbook; the others: your class list), hover one for what it does. Tick up to the number
  shown ("4 of 6": your casting ability modifier + your level, half your level for paladins and artificers, at
  least 1); domain, oath and circle spells are ticked and locked and don't count. **Save**. You can change it any
  time outside a fight (the rules say after a long rest; the DM can switch on the table rule "Prepared spells
  only after a long rest": then once after each long rest). Unprepared spells leave your bar; a wizard keeps
  the book's rituals there to cast as rituals. Two preparing classes (a cleric/wizard) get a tab per class, each
  with its own count at its own level.
- **Copy into spellbook (wizard):** the same window lists the spell scrolls in your bag with a wizard spell of a
  level you can cast that isn't in your book yet. **Copy** costs 50 gp and 2 hours per spell level (half for
  your school's Savant) and uses the scroll up; the spell goes into your book, not yet prepared.
- **Arcane Recovery / Natural Recovery:** after a short rest the bar entry offers a menu of the spent slots you
  can get back within your budget ("Slots: 2 + 1"); pick one, or click without picking for the biggest.
- **Artificer:** INT half caster with slots from level 1. At level 2 you pick infusions on the level-up screen;
  **Infuse Item** on the bar (out of a fight) puts one on an item in your bag: the sword becomes "+1 Longsword
  (Enhanced Weapon)", the shield "+1 Shield (Enhanced Defense)", Replicate Magic Item makes the item, Homunculus
  Servant builds a little helper you command; one infusion too many ends the oldest. Flash of Genius (7) adds
  your INT to a friend's save by itself when that turns a failure into a success, or you ready it on a friend.
  Subclasses at 3: Alchemist (an elixir after each long rest, more for a spell slot), Armorer (Arcane Armor with
  Thunder Gauntlets or a Lightning Launcher), Artillerist (an Eldritch Cannon on the map; your bonus action fires
  it: Flamethrower, Force Ballista or Protector), Battle Smith (a Steel Defender that acts right after you, INT
  for magic weapons). Levels 1-20 are in.
- **Feats:** at an Ability Score Improvement level the switch "Ability scores | Feat" offers every official
  feat instead (the 42 of the Player's Handbook, Xanathar's racial feats, Tasha's). Hover a feat for its
  rule, its +1 (half-feats), its prerequisite (unmet ones are greyed out) and how much the engine does for
  you; then pick its ability and options. Taken feats are listed on the sheet under Feats. Some bring bar
  entries: Great Weapon Master / Sharpshooter (-5 to hit, +10 damage toggle), Lucky (ready a luck point:
  advantage on the next roll), Polearm Strike, Shield Shove, Healer's Kit, Inspiring Speech, Great Weapon
  Master's bonus attack (after a melee crit or kill on your turn); feat spells (Magic Initiate, Fey
  Touched...) sit on the bar without a slot, at will or once per long rest. Reaction feats ask you with
  the same "Use it?" prompt as Shield when their moment comes: Sentinel (a foe next to you attacks someone
  else), Mage Slayer (a foe next to you casts), Defensive Duelist and Second Chance (after a hit: the damage
  comes back if the attack misses after all); Bountiful Luck rerolls a friend's 1 by itself, a Polearm
  Master's reach provokes opportunity attacks on the way in. Fighting Initiate, Martial Adept, Metamagic
  Adept and Eldritch Adept add their style, maneuvers (with a d6 superiority die), Metamagic (with 2
  sorcery points) or invocation to any class. The DM can switch feats off in the table rules.

- **Move:** click the square to walk to (or drag your token, or WASD / arrow keys). In a fight you move on your
  turn, within your speed, by clicking or dragging (no WASD in a fight); the squares you can still reach are shown, with the cost in feet.
  Your speed there is the one that counts (Haste doubles it, each Dash adds it once more: Dash and a rogue's Cunning
  Action Dash make three times your speed; grappled or restrained make it 0, grappling someone halves it). Difficult
  terrain (the DM's rough ground, webs, spikes, grease) costs double, and the reachable squares show it. You walk
  through allies but around enemies (through one only when it is two sizes bigger or smaller, a Huge ogre for
  you), and you can't stop on another creature's square.
- **Run:** hold Shift while you click a square or walk with WASD. Your character runs: twice as fast outside a fight,
  your normal pace in one (it costs the same feet either way).
- **Time of day:** when the DM sets it, the **calendar clock** (top-left corner unless the DM moved it) shows the
  day big (with the month and weekday when the campaign has a calendar) and the time of day on a band coloured
  like the sky. When the time changes, the card swaps with a short flourish (a plain fade with Reduce effects) and the
  new time also shows big in the middle for a moment. If the DM hides the clock, a small plaque at the top centre
  says the time instead ("Day 3 · Evening", or the DM's own words). You can't move the clock.
- **More PCs in a fight:** the DM (or the AI DM) can give you other party members for one fight. A row
  under the plaque shows your PCs; the screen switches to the one whose turn it is (marked "turn") or the
  one asked for a reaction ("reaction"), and you can click another to look at its bar and sheet. You see
  with all of them. When the fight ends they go back; your own PC stays yours.
- **Action bar** (bottom): your portrait with HP on the left (click: sheet), then tabs over a 3 x 10 grid:
  **Custom** is your own page (drag icons to rearrange; drop icons from the other tabs on its tab to add
  them; drag one off the bar to remove it; remembered in this browser), **Actions /
  Bonus actions / Reactions** list that kind (free ones like Stand up, Open door and Stop concentrating sit at the end of Actions), **Cantrips** lists your cantrips. Keys 1-9, 0 use the first row of the open tab. H (or the
  handle on top) slides the bar away; it comes back by itself when your turn starts. While it is away, a
  small Gambit button stays next to the handle.
  Pick one, then click the target (the hit chance shows on hover) or place the area template; Esc or right
  click cancels. The gems on the tabs light up while action, bonus action and reaction are free. The engine
  rolls and applies everything. A feature that can't help right now is greyed out with the reason (Second Wind at
  full HP). Features paid from a pool show the pool on the icon: a monk's ki features show the ki left (0/2 when it's out).
- **Talk** (free action): pick someone and say something to them; the AI DM answers in their voice.
- **Throw** (action): opens a small menu of what you can throw: thrown weapons (spear, dagger, handaxe,
  javelin: on the bar they are melee only), throwable things in your inventory (flask of oil, alchemist's
  fire, acid, holy water, torch, bottle, rock) and "something nearby" (1d4). Pick one, then the target;
  beyond normal range you roll with disadvantage. Flasks and other items are used up. A thrown weapon leaves
  your hand: it lands on the target's square (next to it on a miss) as a pile you can pick up from next to it;
  several throws stack there (two daggers: one pile "Dagger (2)"). Picking it up puts it back in your hand if
  that hand is free. A weapon "of returning" (and the Dwarven Thrower) flies back by itself. Holy water only
  hurts fiends and undead.
- **Weapon rules** (2014 PHB):
  1. **Ammunition:** bows shoot arrows, crossbows bolts, slings bullets, blowguns needles, from your bag. The
     bar shows how many are left on the weapon; with none left it's greyed out ("No ammunition"). With
     several kinds (Arrow and Arrow +1) you pick which to shoot; magic ammunition adds its +1 to hit and damage.
     When the fight ends you find half of what you shot (rounded down) and the log says how many. Characters
     made before this rule got 20 arrows / bolts / bullets (10 needles) once if they had none. Monsters without
     ammunition in their bag shoot without counting.
  2. **Loading:** a crossbow or blowgun fires once per action (or bonus action / reaction), even with Extra
     Attack; your other attacks can still use another weapon. The feat Crossbow Expert ignores this for crossbows.
  3. **Versatile:** a longsword, battleaxe, warhammer, quarterstaff, spear or trident with the other hand free
     (no shield, no off-hand weapon) deals its bigger die; the bar says "in both hands (versatile)". A throw
     always uses one hand.
  4. **Magic against resistance:** monsters that resist bludgeoning, piercing and slashing "from nonmagical
     attacks" take half from ordinary weapons; magic weapons (+1 and up, magic items), Magic Weapon,
     Shillelagh, a monk's unarmed strikes from level 6, a moon druid's beast attacks from level 6 and spells
     get through.
- **Costly spell components:** spells whose material component has a gold price need it in your bag
  (Revivify: Diamond (300 gp), Raise Dead: Diamond (500 gp), Stoneskin and Greater Restoration: Diamond dust
  (100 gp), Chromatic Orb: Diamond (50 gp), Identify: Pearl (100 gp), Find Familiar: Charcoal, incense and
  herbs (10 gp), and the others from the PHB). Without it the spell is greyed out and says which item it needs.
  Spells that use the component up remove it when cast (the log says so); the others keep it. Shops can sell
  them (they are in the item list). Components without a price are covered by your pouch or focus and aren't
  counted. Scrolls, magic items and innate spells need none.
- **Give potion** (action, on the bar while you carry a potion): pick a creature next to you (an unconscious
  ally too) and the potion works on them. With several kinds of potion you pick which one; right-clicking an
  ally's token offers the same.
- **Gambit** (gold button): anything not on the bar ("throw flour in the kobold's eyes"). The DM rules
  on it; you have 2 per fight (on your turn) unless the DM changes that. Out of a fight, or while your PC
  isn't in the running one, gambits are free and unlimited. While your turn waits for your initiative roll, roll first. A card above the bar (bottom left) shows
  "waiting for the DM" until the ruling comes, then the ruling: allowed (green) or refused (red), with
  the DM's words and the check; click it to close. A refused gambit gives the charge back. In a fight an allowed gambit also uses up your action, worked or not
  (the DM can make it a bonus action, a reaction or free; ruled only after that turn is over, it costs nothing, not your new turn's action), and what the DM rules happens on the map: a tackle
  that works really knocks the enemy prone (the ruling can put conditions on the targets and on you). In a fight the
  button is greyed out while it isn't your turn or no gambits are left.
- **Spells:** every PHB spell of levels 0-6 works or is narrated (only pure story spells like Divination or
  Wall of Stone are narrated), and so do the Xanathar's and Tasha's spells on the Artificer's list (Booming
  Blade, Green-Flame Blade, Absorb Elements, Summon Construct and the rest; Skywrite, Catnap and Transmute Rock
  are narrated). Booming Blade and Green-Flame Blade attack with your melee weapon. Absorb Elements asks
  "Use it?" after you take acid, cold, fire, lightning or thunder damage; yes gives back half. Covered in
  Tasha's Caustic Brew? **Scrape off the acid** spends your action. Areas that stay, like Moonbeam, Cloudkill, Spirit Guardians, Web, Spike
  Growth and the damaging walls (a line across where you aim), show on the map as coloured areas and hurt or
  hold a creature when it enters them, starts or ends its turn there, as the spell says; Moonbeam and Flaming
  Sphere move with their action or bonus action. Webs, spikes, grease and the like are difficult terrain (every
  square costs double); nobody sees into or through Darkness (Devil's Sight and True Seeing do) or Fog Cloud;
  inside Silence no spell with a spoken part works. Caught in a Web, Entangle or Black Tentacles? **Escape**
  on the bar spends your action on a Strength check; caught by Phantasmal Force, **Investigate** sees through
  it; dancing under Otto's spell, **Stop dancing** spends your action on a save. Command, Confusion, Crown of
  Madness and the like take over the start of the creature's turn (yours too). **Summons** (Conjure Animals,
  Find Familiar, Animate Dead...) and creatures you **Dominate** are real tokens on your side: they act right
  after you, and you play them from the PC row like your own PC. You have one familiar at a time: casting Find
  Familiar again replaces it; it can take every PHB form (bat, cat, crab, frog, hawk, lizard, octopus, owl,
  poisonous snake, quipper, rat, raven, sea horse, spider, weasel), each with its own sprite. **Dismiss familiar** on the bar (free, any time, also for the DM) sends it away. A warlock's **Pact of the Chain** on the bar calls it as a ritual (out of a fight,
  no slot) and may also be an imp, pseudodragon, quasit or sprite (drawn too). Polymorph swaps in a beast's body, Banishment
  takes the token off the map until it returns, Spiritual Weapon floats on the map and strikes from there,
  Enlarge/Reduce changes the token's size, Dimension Door can take a friend next to you along, Jump adds a
  **Jump** action (a leap over creatures), Goodberry puts ten berries in your pack. After a bonus-action spell you can only cast a cantrip with your action that turn (and after a
  leveled spell, no bonus-action spell). Spells with a choice (Chromatic Orb's damage type, Enlarge or Reduce,
  Lesser Restoration's condition, Command's word, Polymorph's beast, the creature to summon...) open a "which one?" menu.
  Spells whose effect is up to you (Minor Illusion, Mage Hand, Prestidigitation, Message, Silent Image, Disguise Self,
  Suggestion, Augury, Fabricate and others) first ask in a small box what you make or do ("What does the illusion look
  or sound like?", "What do you say, and to whom?"): type a few words (up to 200 characters), Enter casts, Esc cancels
  without spending anything. Your words go into the log and to the DM, who decides what happens. A card above the bar
  says "sent to the DM" for a few seconds (click it to close it sooner); the DM's answer comes in the story or as a ruling. When a foe within 60 ft casts a spell and you
  could **Counterspell**, a box asks you; the spell waits for your answer (a Subtle spell can't be countered). A spell that does more with a higher slot
  asks "Cast at which level?" first; ritual spells can be cast without a slot outside a fight. A sorcerer's
  cast menu also shows their Metamagic (sorcery point cost; greyed when it doesn't fit or points are short),
  cantrips included. Scorching
  Ray, Magic Missile and Eldritch Blast take one pick per ray/dart/beam (click a creature again to stack).
  One concentration spell at a time (a new one ends the old one; damage asks for a CON save, one per hit even when
  it has two damage types; 0 HP or being stunned, paralyzed or asleep ends it, also when the DM sets it; **Stop concentrating**
  on the hotbar ends it yourself, free and at any time, also on someone else's turn). Spells that say "a creature you can see" (Hold Person, Magic Missile, Healing Word, Charm Person, Command and the
  rest) need you to see the target: not behind a wall, not in darkness you can't see in or in magical darkness or fog
  you can't see through (darkvision, Devil's Sight, blindsight and truesight count), not an invisible creature
  unless you see the invisible (See Invisibility, True Seeing); monsters keep to that too. Spells that take a minute or
  more to cast (Find Familiar, Augury, Mending) are greyed out during a fight. Cure Wounds, Healing Word and the other PHB healing spells that say so don't heal undead or constructs. Spiritual
  Weapon, Flaming Sphere & co. attack again on later turns without a slot; Hex and Hunter's Mark move for
  free once their target drops. When you're hit (or Magic Missile is coming) and could cast **Shield** (or are hurt and could answer
  with **Hellish Rebuke**), a box asks you; unanswered by the end of the turn (or of the fight) means no, and the hit lands. The same box offers
  an **opportunity attack** when an enemy walks out of your reach (it waits where it left your reach until
  you answer); walking out of an enemy's reach draws theirs, unless you Disengage first.
- **Fire, water and ice on the ground** (only when the DM switches the table rule on): spells and thrown flasks
  leave fire, water, ice, grease, oil or acid on the ground, and they react:
  1. Fire lights grease and oil (the whole patch catches); creatures standing in it burn at once.
  2. Fire on water or ice makes steam, which blocks sight like fog for a couple of rounds.
  3. Cold freezes water (the whole pool): creatures in it make a DEX save or are stuck until the end of their
     next turn. Cold puts fire out.
  4. Lightning runs through water: everyone standing in the pool makes a CON save (2d6 lightning and no
     reactions on a fail, half on a success).
  5. Water poured on fire puts it out (steam).

  Walking into fire (1d6) or acid (1d4), or starting your turn there, hurts, once a turn. Ice and grease cost
  double to cross and make you save (DEX) or fall prone. Fire burns out after 3 rounds, acid after 3, steam
  after 2, the rest after 10; the end of a fight puts fire and steam out, a rest clears the ground.
  What leaves what: Grease (grease), Create or Destroy Water (water, aimed: a 30 ft cube), Sleet Storm (ice),
  Ice Storm (ice for 2 rounds), Acid Splash and Melf's Acid Arrow (acid under the target); thrown alchemist's
  fire (fire), a flask of oil (oil), acid (acid), a torch (sets grease or oil alight). Every fire, cold or
  lightning spell (Fireball, Fire Bolt, Burning Hands, Ray of Frost, Cone of Cold, Lightning Bolt, Call
  Lightning, Chromatic Orb...) reacts with what lies in its area or under its target.
- **Doors:** click a door next to you (within 5 ft) to open or close it, or use **Open door** in the bar's
  Actions tab or your token's right-click menu. It's a free action; in a fight only on your turn. A locked door
  doesn't open: the log says so, a padlock shows on it from then on, and the DM decides how you get through.
- **Sight and darkness:** walls block sight: no attacking or casting at what you can't see, and creatures
  behind cover (part of a wall, another creature) get +2 or +5 AC. Area spells stop at walls (a Fireball
  doesn't reach round a corner), Misty Step only goes to a square you can see, and Witch Bolt ends once its
  target is out of range or behind a wall. In dim or dark scenes you see what your
  torch or lantern (carried in the inventory) or the DM's lights light up; darkvision sees the dark in grey.
  Enemies outside your sight aren't shown, places you saw before stay dimmed. Attacking what you can't see
  is at disadvantage; attacking someone who can't see you is at advantage. A creature that attacks (or casts
  at someone) from the dark gives its square away: its token appears so you can see who hit you and strike
  back (still at disadvantage while you can't see it), until it moves or hides. The fog of war lifts by
  itself where your party sees.
- **Advantage and disadvantage** cancel out: one reason for each (however many of either) makes a straight roll;
  the log line names the reasons. Paralyzed, stunned, asleep, unconscious, petrified or incapacitated (Hypnotic
  Pattern) you can't move or act, take no reactions or opportunity attacks, and don't count for flanking or Sneak Attack;
  at 0 HP, paralyzed, stunned, petrified or unconscious you fail STR and DEX saves. Attacks against a petrified creature
  have advantage and it resists all damage. Restrained: disadvantage on DEX saves; poisoned or frightened: disadvantage
  on ability checks; Dodge: advantage on DEX saves (Dodge is lost while incapacitated or at speed 0). An unconscious
  creature (0 HP, Sleep) lies prone: attacks from farther than 5 ft are a straight roll. A ranged attack has disadvantage
  with a hostile next to you, unless that hostile is incapacitated.
- **Prone:** moving while prone is crawling: every foot costs one more (two per foot, three in difficult terrain; the reachable squares show it). **Stand up** (end of the Actions tab, while you lie prone) costs half your speed; it's refused when less movement is
  left, or while your speed is 0 (grappled, restrained). Monsters on Auto turn get up by themselves, and everyone stands up when the fight ends.
- **End turn** (or **Space**) when you're done. At 0 HP the bar turns into death saves; rolling one ends your turn (a natural 20 gets you up at 1 HP and you keep the turn). Damage at 0 HP of at least
  your HP maximum kills outright (massive damage), as does dropping to 0 with that much damage left over (temporary
  HP soak the hit first; only what gets through counts). One hit is one failed death save (two on a crit), however many
  damage types it has; becoming stable resets the tally, so a stable PC hit again starts over at one failure.
- **Help** (action; the ally can stand anywhere): pick what you help with. **Attack on <foe>**: you distract a foe within
  5 ft of you, and the ally's next attack against that foe (not another) has advantage, until your next turn starts.
  **An ability check**: the ally's next ability check has advantage. From the token menu Help distracts the nearest foe.
- **Hide** (action): your Stealth against the enemies' passive Perception. Not while an enemy sees you clearly: you need
  cover from every enemy that can see you (a wall, a crate, another creature in between), dim light or darkness, or to be
  invisible.
- **Grapple** (one attack of your Attack action, so with Extra Attack you still get the other): pick a creature within
  reach, at most one size larger. Your Athletics against its Athletics or Acrobatics (a tie fails). It is **grappled**:
  speed 0. You drag it along when you move (your speed is halved while you hold it). The grapple ends when you are
  incapacitated, when one of you is pushed or moved out of reach, or with **Let go** (free, on the bar while you hold
  someone). Grappled yourself? **Escape grapple** (action): your Athletics or Acrobatics against the grappler's
  Athletics. Monsters grapple too.
- **Ready** (action): the bar asks what (a weapon attack, a spell cast with an action, or Dash, Disengage, Dodge, Hide,
  Help, Grapple, Shove) and when: a foe moves within your reach, a foe comes within range, a foe attacks, a creature you
  pick acts, or something else in your words (the DM decides when it happens). When the trigger comes a box asks
  "Take it now?"; yes uses your reaction (a walking foe is stopped where it comes in). It lapses when your next turn
  starts. A readied spell spends its slot at once and needs your concentration until it goes off; losing concentration
  loses the spell.
- **Surprise:** when a fight starts from an ambush, the creatures that didn't notice it are surprised: no move and no
  action on their first turn, and no reaction until that turn ends. The DM marks them (Surprised in the token menu
  before starting the fight); when the attackers start hidden, their Stealth against each foe's passive Perception decides.
- **Exhaustion** (levels 1-6, on your sheet and over your token as "exhaustion: N"): 1 disadvantage on ability checks,
  2 half speed, 3 disadvantage on attacks and saving throws, 4 HP maximum halved, 5 speed 0, 6 death. The levels add up;
  a long rest takes one away. The DM sets the level (token menu, Exhaustion); a berserker's Frenzy adds one.
- **Cover** helps against areas too: a wall corner, a crate or a creature between you and where a spell's area comes
  from adds +2 (half cover) or +5 (three-quarters) to your DEX save, as it adds to your AC against attacks.
- **Shove** (a bonus action at this table): your Athletics against their Athletics or Acrobatics, a tie fails; it pushes
  5 ft straight away from you, or knocks prone when there's no room. Not on a creature more than one size larger.
- **Racial traits:** Gnome Cunning gives advantage on INT, WIS and CHA saves against spells and magic items (also
  Sanctuary's save and the repeat saves of Hideous Laughter, Otto's dance, Eyebite); Fey Ancestry (elves, half-elves)
  against being charmed, and magic can't put them to sleep. Halflings: Brave (advantage against being frightened) and
  Lucky (a natural 1 on an attack roll, an ability check, initiative or a failed save is rolled again), Halfling
  Nimbleness (you move through the space of any creature larger than you). Dwarves and stout halflings: advantage on
  saves against being poisoned. Half-orcs: Relentless Endurance (dropped to 0 HP but not killed outright: 1 HP instead,
  once per long rest) and Savage Attacks (one more weapon die on a melee crit). Dragonborn: **Breath Weapon** on the
  bar (aim the line or cone like a spell: your ancestry's damage, 2d6 up to 5d6 by level, DEX or CON save for half,
  once per short rest). Resistances don't stack: a raging barbarian who already resists the type (a tiefling and fire) halves it once. The race text counts too ("Elven", "Eladrin",
  "Shadar-kai", "Svirfneblin", "Deep Gnome"); when it names another race than the one picked at creation, the text wins.
- **Moving on:** when the DM wants to change the scene, a card at the top says "The DM wants to move to ...".
  Press **Ready** when you are (press again to take it back); it then shows who the table still waits for.
  The scene changes when everyone online is ready (or when the DM says go).
- **Short rest: hit dice.** Your sheet shows your hit dice under the HP bar (one per level, d6 to d12 by class).
  When the DM calls a short rest and you are hurt with dice left, a card says "Short rest: spend hit dice": pick
  how many with − / +, it shows what they can heal, then **Spend** (each die heals the roll + your CON modifier,
  at least 0, up to your max HP). Spend again or press **Done**. The card closes when you are done, full or out
  of dice, when the DM ends the rest, or when a fight starts. A bard's Song of Rest adds its die once if you
  spend at least one. A long rest gives back half your hit dice (at least one).
- **Watch the fight again:** after a fight a button at the top offers the replay (also **Watch the last fight**
  in the menu). The map shows the fight step by step (after every action and at every turn): where everyone
  stood, their HP and conditions, whose turn it was, and that step's log lines. **Back**, **Play** / **Pause**,
  **Next** (or the left and right arrows, Space); ✕ or Esc goes back to the table. You only see what your
  characters saw then. The last three fights are kept; a new fight closes the replay.
- **Sheet:** click your portrait or press C. Hover anything for what it means (skills show the bonus
  maths); every number can be rolled with a click. **Inventory:** the button on the bar or I. **Menu**
  (top right, or Esc): language, font and switching characters. **Dice** (top right): roll any dice with a
  modifier and the Dis | Normal | Adv switch. Every roll tumbles a 3D die; under an attack roll it says **Hit**,
  **Critical hit** (with the damage) or **Miss**. Spell slots: the gems next to your portrait.
- **Curtain:** while the DM has the curtain down you see a waiting screen; the action bar, Gambit, End turn,
  Draw and Emote are locked ("Curtain down: wait for the DM") until it goes up.
- **The DM ended your turn:** when the DM presses Next turn on your turn, you get a note and the log says so.
- **Inventory** (I): your bag as item slots (gold and weight / carrying capacity on top; hover an item for
  damage, AC, weight and value). Click or right-click an item: drink, equip / take off, give to another PC,
  drop it (into a bag on the floor). Drag a potion onto the bar's Custom page for a quick slot (drinking is
  an action, or a bonus action if the DM turned that on). **Equipment** (left of the bag): drag items onto
  the slots around your portrait (head, cloak, armor, hands, feet, amulet, rings, main / off hand, ranged);
  fitting slots light up and your AC and attacks show before → after while you drag. A light weapon in the
  off hand gives a bonus-action attack, after you attacked with the Attack action that turn. Drag it back or right-click to take it off.
- **Magic items:** every magic item of the Dungeon Master's Guide and Xanathar's common ones. The tooltip
  shows the rarity in its colour, whether it needs attunement (and who may attune), its charges and what
  it does. Many items work only while worn or held and attuned: right-click it in the bag, **Attune**
  (out of a fight, at most 3 items; ✦ marks attuned ones). Their bonuses then count by themselves: AC,
  saves, ability scores (Gauntlets of Ogre Power make STR 19, and your attacks follow), resistances,
  darkvision, extra weapon damage (Flame Tongue, Dragon Slayer, Holy Avenger, Vorpal Sword...). Wands,
  staffs, rings and other items that cast spells show those spells on the bar with their charges (back
  at dawn, after a long rest; some items crumble on a 1 after their last charge). Items with charges but
  no spell have their own entry (**Use ...**, the charges left on the icon), also under **Use** in the
  bag's right-click menu: Ring of the Ram (pick 1-3 charges: attack, force damage, push), Wand of
  Paralysis, Gem of Brightness (beam or cone), Pipes of Haunting, Robe of Scintillating Colors, the
  talismans, Wands of Scowls / Smiles, Gem of Seeing, Cube of Force (pick a face), Chime of Opening (the
  nearest locked door), Bag of Tricks / Hat of Vermin / Pipes of the Sewers (real creatures appear),
  Wand of Wonder (a d100, the spells go off), Wand of Enemy Detection (only you see the direction).
  Staff of Striking and Staff of Withering: press their entry (no action) to ready charges; your next
  hit with the staff spends them for the extra damage. Simple ones (Staff of Flowers, Wand of
  Pyrotechnics...) spend the charge and the log says what happens; wishes, teleports and gates are
  logged for the DM to rule on. Items with daily uses instead of charges (back after a long rest):
  Staff of Thunder and Lightning (Lightning, Thunder, or both: ready them like the Staff of Striking for
  your next melee hit; Lightning Strike: aim a 120 ft line; Thunderclap: everyone within 60 ft, allies
  too), Javelin of Lightning (pick the target: everyone in the line between saves, then the javelin
  hits with 4d6 lightning more), Boots of Speed (Bonus actions tab: double speed, opportunity attacks
  against you have disadvantage, for 10 minutes; click again to stop, but the boots are then spent until
  a long rest). Staff of the Python: throw it at a square within 10 ft and it becomes a giant
  constrictor snake you command; **call back** (a bonus action) puts the staff back in your bag; if the
  snake dies, the staff is gone. Staff of Adornment: a trinket floats above the tip. Without a button:
  Sword of Wounding (a hit, once a turn, wounds: 1d4 necrotic per wound at the start of the creature's
  turn until it makes a CON save; what the sword takes comes back only with a rest), Ring of
  Regeneration (1d6 HP at the end of every fight and on each short rest; regrowing lost body parts is
  up to the DM). Pipes of Haunting and the Robe of Scintillating Colors touch every creature in range,
  your friends too. Potions are drunk from
  the bar or the bag (healing, giant strength, resistance, speed, invisibility, flying...). A spell scroll
  ("Spell scroll: Fireball") works if the spell is on your class list; a spell above what you can cast
  needs a check. Items too strange for the engine (Deck of Many Things, Bag of Holding's space, sentient
  swords) carry their rules text, and the DM decides.
- **Shops and loot:** when the DM opens a shop, its trade window pops up: click or drag items onto the
  counter (buy from the left, sell from the right), watch the total and your gold afterwards, then
  **Trade**. Change is automatic (gp / sp / cp). Closed, the shop waits as a "Trade: ..." button under your
  name plaque at the top. Next to a chest or bag on the map an **Open** button
  appears: click items to take them, **Take all**, or click your own items to leave them there.
- **Draw** (under Dice): pen, line, box, circle, text labels and 5e spell areas (sphere, cube, cone, line;
  a fixed size or sized by the drag) in a colour and width; everyone sees them. **Measure** (or hold **M**
  anywhere) and drag: the distance in feet, diagonals count 5 ft like movement; hold **Shift** when you
  let go and everyone sees it for a moment. The **Eraser** deletes your own drawings (click or drag over
  them), **Clear mine** all of them. The DM can turn player drawing off.
- **Emote** (under Draw, or **E**; also on your own token's right-click menu): a wheel of 12 (wave, cheer,
  laugh, bow, shrug, angry, cry, think, heart, sleep, point, dance). Your sprite plays it where it has the
  animation, else a pixel icon bobs over your head, with a little jingle in your voice.
- **Voices and music:** speech bubbles, the talk panel and the narration beep letter by letter in each
  character's voice (Undertale-style). Your PC's voice: the **Voice** row in your sheet (pitch, speed,
  sound, Test). **Menu:** your own Music / Ambience / Voices volumes and mutes, narrator voice on or off.
- **Game sounds:** the table sounds like the game: swings and bow shots on the wind-up, hits on the strike
  (flesh, armour, arrows; crits hit harder and dip the ambience a moment), misses whoosh, each spell element
  has its own cast and impact (fire, cold, lightning, thunder, acid, poison, necrotic, radiant, force,
  psychic), heals chime, footsteps on the ground under each walker (stone, wood, dirt, grass, puddles),
  dice clatter with a sting on a natural 20 or 1, a bell when it's your PC's turn (a softer one for others),
  creatures going down or dying, doors, coins, and very quiet clicks on the bar and the panels. Sounds come
  from where they happen (left or right on the screen, quieter far from your PC) and echo like the room:
  caves and dungeons long, rooms a little, outdoors hardly. They follow your **Sound** volume (Menu /
  Settings). Every sound is designed for Verge from layered recordings and synthesis, five takes each so
  repeats differ (credits: `assets/sfx/CREDITS.md`; remaking them: HANDOFF, Game sounds).
- **Interface feel:** buttons press down while held. Your dice land with a clack; a natural 20 bursts gold
  with a chime, a natural 1 greys the screen for a moment with a dull thud. When you try something you can't
  do now (no action left, out of range, not your turn, a greyed slot) the action bar shakes with a soft tick.
  HP bars show what a hit took: the lost part flashes, then shrinks; healing fills smoothly. Gold you gain pops
  as coins into the Inventory button (or the bag's gold, when it's open) with "+N gp", new items fly there as
  their icons, and a level arrives with a burst of light and a fanfare. With reduced effects nothing shakes or
  flies: short fades and the sounds only.
- **Bloom** (Menu, and the DM's Settings): how strongly torches, fire and spells glow on the map, from 0
  (no glow) to 200%; 100% is the normal look. It changes the map at once and is kept in this browser.
  For slow computers, `localStorage.setItem('verge.fx', 'off')` in the browser console switches every map
  effect off (then the slider is greyed out).
- **Hits feel like hits:** a blow freezes attacker and target for a split second, the target flashes white
  and is knocked back a little; the number pops out and arcs away (crits: bigger, with a short screen shake);
  heals float up green; a miss whooshes and the target sways aside with a "Miss"; saving throws show
  "Saved" or "Failed". At a turn's start a banner swooshes in ("Your turn" on your own), the token hops once,
  and the camera glides to it if it is off-screen (never while you drag, aim or zoom). A plain token (no
  sprite) squashes a little when its walk ends, steps kick up dust, and hovering a square you can reach draws your path.
- **Reduce effects** (Menu, and the DM's Settings): no screen shake, hit pauses, knockback or camera moves;
  numbers and text still show. On by default when your system asks for reduced motion; kept in this browser.
- **Handouts:** a letter, a note or a picture the DM shows you pops up (pictures zoom with the wheel or
  +/-; Esc closes); **Menu > Handouts** opens them again.
- **Rewards:** loot and quest rewards pop up in a reward window (items, spells, gold, XP, levels; hover an
  icon for its tooltip); they are already in your bag / sheet. A reward for the party skips dead PCs. A choice reward ("Choose 1"): click the
  icons you want, then **Take**; **Later** keeps it waiting behind the **A reward awaits** button.
- **Journal** (**J**, or the **Journal** button by the menu): tabs Quests (objectives, rewards, the quest's
  story), Notes (your own, **Private** or **Shared with the party**; the DM reads shared ones), People,
  Places and Recap (session summaries). A new or updated quest pops a "Journal updated" banner.
- **Say** (bottom right): talk in character; `/r 1d20+3` rolls dice. Conversations with NPCs (Talk on a
  creature, or an NPC speaking to you) happen in one window: the lines said so far, the NPC's answer options
  (some with a skill check) and a box for your own words. It stays open while you talk; ✕ hides it until the
  NPC says something new. When the talk is over it closes by itself: after the NPC's last line (it stays up
  long enough to read, with a **Close** button), when you pick a farewell answer (shown dimmer, e.g.
  "Goodbye"), or when a fight starts, the scene changes, the NPC leaves or your character goes down.
  Actions written between asterisks ("\*nods\* Fine.") show in grey italics, apart from the spoken words,
  here, in the log and in the speech bubbles on the map (their own small rows there). When several
  characters speak at once, their bubbles take turns: each one types in after the one before it.
- **Log** (the tab on the right edge): opens while the mouse is on it (or with Enter, for the Say box). The
  **Pin** switch in its header keeps it open. Drag the header to move it, the dotted bottom right corner
  to resize it (moving or resizing the open tab pins it too); double-click the header to put it back on the
  right edge at its first size. Pin, place and size are kept in this browser.
- Click any token to look at it. **Right-click a token** for a menu: Look, Talk, and the bar's actions that
  can target it (attacks, Help, Shove (a bonus action at this table), spells; greyed out with the reason when you can't, "walks" when the
  engine steps you into range first). On your own token: sheet, inventory, **Change look...** (pick another
  map sprite, ready-made or built from parts, and a portrait), Dash / Dodge / Disengage / Hide.
  Arrow keys, Enter and Esc work in the menu.
- **Language:** English or Deutsch, in the menu (or on the character pick screen). Verge starts in your
  browser's language; `?lang=de` / `?lang=en` in the link picks one. Each player sees the table in their
  own language; names and what people type stay as they are.
- **Units:** feet or metres (5 ft = 1.5 m, the German D&D convention), next to the language: a switch
  **ft | m**. A new browser starts with its language's (Deutsch: metres); after that switching the language by
  hand keeps the units you see. Remembered per browser; `?units=m` in
  the link picks one. Only the display changes: ranges, reach, speed, areas, walk and measure labels, the
  log, spell and feature texts. The rules, saves and the AI DM stay in feet.

## The DM

Open `/dm?key=<dmKey>` once; the browser remembers it.

- **Getting started:** a new campaign shows a card in the map's top-right corner with the first steps, each a
  button to the place where it's done: **New campaign...** (Campaigns tab), **Add a map** (the scene editor),
  **Add monsters and NPCs** (NPC tab), **Invite players** (the invite popup). Done steps get a tick. ✕ hides it
  for this campaign (saved with it, so every browser agrees); Settings > **Show Getting started** brings it back.
  It goes by itself once every step is done.
- **Map objects:** doors, furniture and clutter (beds, crates, barrels, stalls, wells, carts, bushes...) are objects
  on the map, one square each, from Verge's object catalog. Big ones (a well, a stall) block movement and sight,
  low ones (a crate, a bench) block movement and give half cover. The DM places them from the **Objects** tab
  (drag one onto the map) and drags them like tokens. A door object shows the door while it's closed and the open
  doorway when it's open. Players right-click an object: **Push** or **Pull** a movable one (stand next to it; in a
  fight it costs 5 ft of movement), or attack a breakable one with a weapon until it breaks (a weapon always hits an
  object; an HP bar shows once it's damaged). Crates and barrels can hold loot: open them like a loot pile. Some
  objects (a ladder, a hatch) have **Use**, which asks the DM what happens. Next to a bench, **Sit** sits your
  character down on it (walking away stands up); characters with a sitting pose show it. The DM can **Turn** benches, tables and
  carts. How maps and objects are made: `docs/map-workflow.md`.
- **Map markers:** below the furniture the **Objects** tab has 64 markers in five groups: **Loot** (coins, coin
  hoard, chests, loot sack, backpack, monster remains, bones and gear, gems), **Dropped weapons** (one per common
  weapon, arrows, a weapon pile), **Hazards and ground** (caltrops, ball bearings, bear trap, pit, spike trap, rubble,
  puddle, oil slick, ice patch, web, blood, scorch mark, campfire, embers, smoke, poison puddle, mud), **Items on the
  ground** (potion, scroll, key, book, torch, lantern, rope, food, amulet, map) and **Map signs** (X mark, flag,
  waypoint, skull on a stake, question and exclamation marks, quest star, target, grave, signpost, stairs down and
  up). Markers never block; chests block like a crate and hold loot; the stairs have **Use**. Loot piles show a
  picture by themselves: a chest when the pile is called Chest, a loot sack for bags and other piles, coins for gold;
  a thrown weapon that lands shows that weapon (two different weapons on one square: a weapon pile); a dead
  monster's loot shows its remains (bones and gear for people, a beast's remains otherwise).
- **Quick bar** (the tool slots down the map's left edge): hover or Tab to a slot for its name and what it does.

- **Characters:** Party tab: "New character" opens the character builder ("DM: skip the checks" makes anything);
  "Lv +1" (or the token menu's "Grant a level") lets a PC level up, "Level up" opens the screen for a PC
  you run. Settings: "Players may create characters" (on for a new empty campaign, which has no PCs to pick).
  When a player at the table has nothing to pick and may not create one, a popup in the map's top-right corner
  says who is waiting, with **Let players create characters** (or make them one in the Party tab). Closing the
  popup only hides it: the DM queue keeps a card per waiting player until creating is allowed, they get a PC or
  they leave. Join requests pop up in the same corner (clear of the top bar and the side panels).
- **Grant spell…** (token menu or a PC's card): any spell of levels 0-6 as a grid of icons (search, filter
  by level and class, tooltip on hover); pick "With spell slots" (learned for good: always prepared, kept
  on level-ups) or "Innate" (1-3 per long rest or at will), then Grant (or double-click the spell). The card
  lists the granted spells under "Granted spells"; ✕ takes one away.
- **Prepare spells** (a preparing caster's card): the same window the player has, for any PC; the table rule
  "only after a long rest" doesn't bind you. In a wizard's window **Copy** writes a scroll's spell into the book.
- **Layout:** the top bar across the screen; the left rail and the map, with the log, dice and narration
  under both; the side panel (cards and tabs) on the right. On a laptop the rails get narrower and the bottom
  panel only as tall as the dice need. Below 1200 px wide the side panel, and below 1000 px the left rail too,
  becomes a drawer over the map: **Sidebar** and **Initiative** in the top bar open and close them (one at a
  time; the number on Initiative counts what waits in the DM queue). Opening a card from a list opens the
  sidebar; clicking a token on the map doesn't.
- **Left:** initiative (Start fight rolls for everyone on the map; Next turn: on the turn of an online player who
  hasn't done anything yet, the first press only warns, a second press within 5 seconds ends it, and the log
  and the player hear that you ended it; "Auto turn" runs a
  monster's turn and then ends it, unless a player is still deciding on a reaction; on the turn of a PC nobody plays that is at 0 HP it rolls the death save) and **DM queue** (gambits and "spell" cards, what a player says their Minor Illusion, Message...
  makes or does, to rule on: allow, optionally with a check and DC, or no). Out of a fight, **Past fights** under the initiative opens a replay of one of the last
  three fights on the map (everything, hidden creatures shown faded; the same controls as the players').
- **Centre:** the map (drag any token), the log, dice (one click per die; the Dis | Normal | Adv switch and the Secret switch; or type `2d6+3`), narration
  (Banner shows it over the map, under the players' turn order and plaque; Say speaks as the selected token).
- **Time of day** (top bar, next to Bring the party): pick Dawn, Morning, Noon, Afternoon, Evening, Night or
  Midnight, or **Custom…** to type your own words (up to 40 characters, Enter or Set); − / + step the day
  ("Day 3"; − from day 1 drops the day). **⋯** (Time options, after the day) holds **Calendar…**, **Show / Hide
  the calendar clock** and **Clear the time** (hides it). Everyone sees it as a
  small plaque at the top centre ("Day 3 · Evening", with a sun or a moon), on your map too and on the stream
  page; each change shows big in the middle of every screen for a moment and goes in the log ("Day 3,
  evening."). Nothing is shown until you set it. If the top bar doesn't fit in one row it takes two.
- **Top bar, right side:** **Saved** lights up green each time the game is written to disk (about a second after a
  change; hover for the time); **Not saved!** in orange means the save failed and Verge keeps trying. **Invite
  players** (see Quick start). **Curtain**: lower it while you set up a scene; players who are in see a waiting
  screen ("Curtain down: players wait") and can't act (bar, Gambit, moves, drawing; their sheet, the shop and
  chat still work) until you raise it again.
- **Empty map:** a scene without a map picture shows **Add a map picture** in the middle; it opens the new-scene
  editor. In a campaign that has only its blank Start scene, the new scene opens as the active one by default.
  **»** (Later) moves to the next time of day; after Midnight it rolls over to Dawn of the next day.
- **Calendar clock:** on by default: once a time is set, every screen shows it in the top-left corner (clear of
  the turn order, the top-right buttons and the action bar), and it stands in for the plaque. **Drag** it on
  your map to move it for everyone (it snaps to the four corners and the top middle; players see it in the same
  spot on their screens and the stream page, whatever their screen size). Hover it for **S / M / L** (size) and
  **×** (hide); **Show the calendar clock** in the **⋯** menu turns it back on. On small screens it
  shows one size smaller.
- **Calendar** (**⋯** > **Calendar…**; saving says "Calendar saved", and with no day set yet starts at day 1 so
  the clock shows the date at once): weekday names (one per line), months with their days
  ("Frostfall 30", one per line), the year of day 1 and an era label ("DR"); all optional, empty = a plain
  "Day N". Day 1 is the first weekday and the first day of the first month; the year counts up after the last
  month. **Today is** jumps to a date (or, without months, a day number). The clock shows the day and time only;
  the full date with the year is in the editor and in the AI DM's view.
- **Action bar:** clicking a creature's token (or its initiative row) opens a compact version of the
  player's bar for it on the map's bottom edge: pick an action, aim on the map, as a player would; spell
  slots, Gambit, End turn and death saves included (keys 1-8, H hides it, Close). In a fight it follows
  the turn to every creature you run (monsters, and PCs no online player has); a player's turn closes it.
- **Right:** cards. Clicking a token, an initiative row, a log line or an NPC opens its card (HP change,
  conditions, hide/reveal, rollable stat block). **Pin** keeps a card on the side. Cards scroll by themselves, so the tabs below stay on screen. The tabs
  all show at once, in as many rows as the panel needs: NPC library (Place
  on map), scenes, party (who plays which PC), campaign notes (with **Topics** below: one secret or plot
  thread each, which you or the AI DM add; open one to edit it, **Resolved** when it's done, Delete asks
  twice; and **Rulings**: the calls made at the table, newest first, ✕ deletes one), the AI, settings (language English /
  Deutsch, gambits per fight, DM rulings, **Walking speed** (Off / Fast / Normal / Slow), font, one **Sound**
  section: Effects, Music, Ambience, Voices, each a slider and an on/off switch). Notes boxes (campaign and
  scene notes) save when you click away and say **Saved** under the box. Adding a creature to the library
  says so; the sprite pickers show each sprite's name. A creature card with no story yet shows **+ Add story
  details** instead of the Memory, feelings, romance, likes and boundaries fields.
- **Right-click a token** on the map: open card, take control (its action bar), damage / heal by an amount,
  conditions (Surprised marks it for the next fight's start), exhaustion (levels 0-6), **Take readied action** (when it readied
  one: it goes off now, at the creature you pick), hide / reveal (a hidden creature that attacks or casts at someone shows itself, with a log line), side (enemy / neutral / party; monsters only fight the other side, and a neutral creature the party attacks or puts a condition on (with the other copies of that creature on the map), a fight
  against only neutral ones, or one joining a fight with no enemies left, turns hostile by itself), speak as it (fills the Say box), **Change
  look...** (its map sprite and portrait), roll an
  ability check or save for it, move to the front of the initiative or out of the fight (whoever already had
  their turn this round keeps their place until the round ends, so nobody acts twice; taking out the creature
  whose turn it is, or removing its token, ends its turn and the next one's starts; when nobody left can take a
  turn, Next turn says so: end the fight), duplicate (another
  copy of that library NPC next to it), remove (click twice). In a fight a PC also has **Give to player
  (this fight)**: pick a player and they play that PC too until the fight ends (pick them again to take it
  back). The Party tab has the same as a second dropdown per PC ("this fight: <name>") while a fight is on.
  The log says when a PC is handed out and when it goes back (to its own player, or to the AI DM). If that
  player goes offline, the AI DM plays the PC again until they are back.
- **Right-click empty ground** puts an armed tool away, or else lets go of the selected creature (its bar
  and card close). Players: it closes the token you're looking at.
- **DM tools** (the tab next to **Party** on the map's bottom edge): a hotbar of 5 pages, 12 x 3 slots
  each, hover a slot for what it does; keys 1-8 use the first row of the open page. Page 1 starts with the
  table tools, page 2 ("Sounds") with the sounds. Make it yours: drag slots to swap them, drag one off or
  right-click it to remove it, **All tools** opens a drawer to drag tools (and NPCs) from; dropping on a
  page tab adds it to that page. Remembered in this browser.
  - **Quick bar:** 8 slots down the map's left edge, always on screen, also while the Party tab shows. It
    starts with Show collision, Reveal all, Fog all, Curtain, Place hidden, Start fight, Next turn and
    End fight. Its slots work like the tools bar's (hover for what it does). Fill it by dragging a tool from
    **All tools** or from a tools bar slot (the tool stays there too), or an NPC from the library; drag
    between its slots to reorder, right-click (or drag off) to clear. Picking a brush or drawing tool there
    opens the DM tools tab. No number keys. On a short map the slots go on in a second column. Remembered
    in this browser.
  - The drawer has a **search box** (names, tooltips and keywords in English and German: "fog", "nebel",
    "table", "initiative", "door"…) and folds the tools into **groups** (Fog of war, Walls, Fight, Light,
    Drawing, Sound effects, Music, Ambience, Spawn creatures…). Drag a single tool, or drag a group's header
    onto a slot: a **group slot** (small arrow in its corner) opens its tools as a dropdown on click or its
    number key; picking one uses it and closes the list.
  - **Fog of war:** Reveal / Hide are brushes (drag on the map, Esc or right-click stops), the brush size
    slot cycles 1x1 / 3x3 / 5x5; Reveal all lifts the fog, Fog all covers the map. Players see fogged
    squares as black and no NPCs under them (their own PCs always); you see the fog see-through. On maps
    with walls or darkness the fog **follows sight**: it lifts by itself wherever the PCs see, and explored
    squares stay open (a hide brush on squares they see is undone at once). The **Fog follows sight** switch
    turns that off for the scene, then only your brush reveals. An enemy that attacks from under the fog
    still shows up for the players on its square. The AI uses `set_fog` (`auto=false` for manual) and is
    warned (`look_at_table`, at a fight's start, and when it changes during a fight) when enemies see the
    party but no PC sees them.
  - **Walls:** blocked squares, tokens walk around them and they block sight. When you move a token to a
    square no path leads to (behind a closed door, inside a sealed room), your hand picks it up and sets it
    down there; tokens without a sprite are always carried like that. WASD never goes through walls. Wall / Erase brushes; you
    see them as red squares (the AI uses `set_walls`). **Furniture** brush: low walls (tables, counters,
    crates) block movement and give half cover but never block sight; you see them teal (`set_walls low=true`).
  - **Rough ground** (walls group, in the tools drawer): a brush for difficult terrain (mud, rubble, undergrowth):
    moving into those squares costs double for everyone, monsters too, and the players' reachable squares show it.
    You see it amber with the collision; Erase clears it, Line and Box draw it too (`set_walls rough=true`).
  - **Show collision** (walls group, a switch with a lamp; on at first, also on the quick bar): off hides the
    red walls, teal furniture and the door squares' outlines on your map, so you see the map as the players
    do. While a Wall, Furniture, Door, Erase (also as Line or Box) or Tile collision brush is picked they
    show anyway, so you see what you paint. Players never see them. Remembered in this browser.
  - **Line and Box** (walls group, switches with a lamp): while one is on, Wall, Furniture and Erase draw
    that shape instead of painting; switching it on with no brush armed arms Wall. You see the cells it will
    fill as you go, and the length (or the box's sides) next to the pointer.
    - **Line:** press, drag, release for one straight line. Or click corner by corner for a bent wall and
      click the last corner again (a double-click) or press Enter to finish; Esc or right-click drops it.
      Shift keeps it straight or at 45 degrees. Lines step without diagonal gaps, so they seal sight.
    - **Box:** drag from corner to corner (or click both corners) for a filled box; hold Alt for just the
      outline (the walls of a room), Shift for a square.
    - On a fine scene the line is as thick as the brush size (1, 5 or 15 ft); otherwise one square.
    - Each line or box is one Undo. A wall line keeps the doors it crosses; an erase line clears them.
  - **Doors:** the **Door** brush puts a door on the cells you drag over (touching cells make one door, so on
    a fine scene drag across the whole doorway); it replaces the wall under it. A closed door blocks movement,
    sight and light like a wall, an open one nothing. Click a door to open or close it; right-click it to
    lock, unlock or remove it. Erase clears doors too.
  - **Light:** the Light slot cycles the scene bright / dim / dark; the Lights brush places a light (20 ft
    bright + 20 ft dim, a gold diamond only you see) or removes one; Vision previews what a PC sees (click
    through the PCs, then off). You always see everything. The AI uses `set_light`.
  - **Ground** (page 1, row 3; only while the table rule "Fire, water, ice, grease, oil and acid on the
    ground" is on): the Ground brush puts the picked surface on the squares you drag over; the slot next to it
    picks what (click for the next: fire, water, ice, grease, oil, acid, steam, clear ground). It reacts like a
    spell would: fire on grease lights the patch. The brush size slot sets its size. The AI uses `set_surface`.
  - **Spawn:** drag an NPC from the library list onto a slot to make a quick-spawn slot: click it, then a
    square, to place one there, or drag the slot onto the map. Dragging any library NPC onto the map places
    it too; Alt or Shift (or the "place hidden" slot) places it hidden.
  - **Table:** Curtain (lit while the players see a curtain), Start fight / Next turn / End fight,
    Short / Long rest, Restore actions (gives the selected creature its action, bonus action, reaction
    and movement back). On a short rest, creatures no player has online (unclaimed PCs, companions, AI
    players) spend hit dice by themselves until about full (the log says how many and how much they healed);
    online players get a card. A card at the top shows who is still spending, with **End rest**.
  - **Sounds** (a note in the corner): door, thunder, clash, coin, magic, growl, bell, played for everyone
    (made in the browser, no sound files; the AI uses `sfx`). Volume and mute: Settings (DM) or the menu
    (players).
  - **Music** (page 3): background music for everyone, synthesized in the browser (Tavern, Dungeon,
    Battle, Forest; click again to stop), the built-in songs on the second row (Main Theme, Distant Home, Village, Tavern Jig, Forest
    Path, Frostlight Grove, Dungeon Depths, Sunken Temple, Sea Breeze, Saffron Road, Pilgrim's Vigil, Campfire, Shenanigans, Eve of Battle, Moonlit Waltz, Good Company, Sweethearts, Lone Guardian, Battle March, Violin Rush, Skirmish, Rising Storm, Breakneck, Whiplash, After Hours, Radiant Edge, Cathedral Boss, Wrath of the Summoned, Final Boss, and silly versions: Bagpipe Brawl, Steel Drum
    Showdown, Circus Storm, Chiptune Village, Metal Tavern, Calypso Forest, Funhouse Dungeon, Sad Cowboy: real
    instruments, they loop seamlessly; a saved
    music page gets them from the drawer's Music group) and ambience layers under it (Rain, Fire, Night,
    Forest, Dungeon; up to 4), crossfaded. The AI DM puts on a battle song when a fight starts and the
    place's music after it. **Mixer** shows what plays with its volume, and your own tracks: upload MP3 / OGG
    / WAV (up to 20 MB, kept in the campaign's save folder) and play one as music or ambience. Only upload
    music you may play. Each viewer sets their own volumes (Settings / Menu). The AI uses `music`,
    `ambience` and `emote`. An NPC's voice: the **Voice** row on its card (default from name and size).
  - **Drawing** (page 1, row 3): pen, line, box, circle, text, spell area, measure, eraser; a slot opens the
    palette (colour, width, area shape and size, label text, **Clear mine** / **Clear all**). **Layer**
    (the last slot or the palette): draw for **Everyone** or **DM only** (players never receive those;
    you see them paler). The eraser deletes any drawing. **Settings > Players may draw on the map**. Hold
    **M** to measure, Shift on release shares it.
- **Handouts** (the **Handouts** tab): a title, a text (letter, note, wanted poster) and/or an uploaded
  picture; **Keep for later** or **Show everyone**, or tick players and **Show to** them. Showing again pops
  it up again; **Remove** takes it away. The AI uses `handout` (`id=` shows a prepared one; `look_at_table` lists them all).
- **Rewards** (the **Rewards** tab): prepare rewards in advance; players never see them until given.
  **New reward** opens the editor: title, flavour text, gold, levels, text lines; **Add item** / **Add spell**
  open the Give item / Grant spell pickers and put what you pick in the reward (click or right-click an icon
  to take it out again). **For**: the whole party, chosen PCs, or decide when giving; **Pick** n makes a choice
  (each PC picks n in the popup). **Save as draft** or **Give now**. Each prepared reward shows its contents
  as icons with **Give** (asks who it's for if you left that open), **Edit**, **Duplicate** and **Delete**;
  a given reward leaves the list. Giving grants it at once (each PC gets every line; choices on Take) and
  pops it up for their players; the list of given rewards below shows who picked what. XP adds up on the sheet
  and grants the level at the PHB thresholds; **Levels** level up directly (milestones). The AI uses `reward` and
  `reward_draft`.
- **Journal** (top bar): quests (new ones start hidden; **Reveal** shows them, objectives tick on click,
  "Add to the quest's story" appends an update, DM notes stay yours), the notes players shared, People and
  Places (when a library NPC speaks to the party for the first time, People offers **Add**), Recap: **End
  session** asks the AI for a recap of the log (or write one yourself). The AI uses `add_quest`,
  `update_quest`, `complete_objective`, `journal_entry`, `read_log`.
- **Memory** (at the bottom of a character's card, DM only): what this character remembers, so NPCs and
  AI-played companions keep a romance, a promise or a grudge across sessions. **Remembers**: short facts,
  newest first; add one in the field below, click a fact's text to edit it (Enter saves, Esc cancels),
  **Pinned** keeps an important one (pinned facts are never folded away), ✕ deletes it. After 40 facts the
  oldest unpinned ones fold into one **Earlier** line. **Feelings**: a slider from -100 to +100 and a label
  (rival, mentor, owes a debt) for each PC; under it the relationship **stage** (see Relationships below),
  how many days they have known each other, the **Private moment** switch, which stage checks were made
  and "ready for a check" when one is due. **Who they are to the party**: a short summary, saved when you
  leave the field. Every copy of a library NPC shares one memory (the library card shows it too), so
  "Snikkle" remembers across scenes. Players never see any of it. What the AI records shows in the log as a
  DM-only line ("Memory: Snikkle remembers: ...").
- **Relationships** (in the Memory section): each NPC's **Romance** setting (**No romance**: a friend at
  most; **Slow**, the default when not set; **Open**; **Fast**), **Likes**, **Dislikes** and
  **Boundaries** ("won't court a thief"). The AI DM sees them every conversation and must follow them
  (flattery to someone who dislikes it loses approval). The AI is held to these limits; you are not (your
  slider, stage and moment changes go through as they are):
  1. Speed: one change at most +10 (a betrayal may drop up to -30); at most +25 a day toward one
     character. The day is the time of day's day count; with no day set, the +25 counts per scene (gains in
     another scene start a new allowance, and each new scene visit counts as one day known).
  2. Stages: **Friend** at 30, by itself. **Interested** at 50, known 2 days, then a check (DC 12).
     **Romance** at 70, known 5 days, after a private moment (a scene the two had alone, which the AI
     records), then a check (DC 15). Slow: +10 approval, twice the days, DC +2. Fast: -10 approval, half
     the days (rounded up), DC -2, the moment still needed. No romance: never past Friend.
  3. The check: the AI asks the PC for Persuasion (or Performance, Insight, whatever fits) and the engine
     rolls it in the log. A failure is a setback (-10 approval, remembered as a "not yet"), and that stage's
     check is then done: when approval climbs back to the line, the stage comes without another check.
  4. A drop of 10 or more under a stage's line loses that stage.
  5. After a new stage or a big change the AI is told which party members on the scene could have seen it
     and how they feel about the two; it decides whether they react (jealous, happy, teasing), within the
     same limits. Nothing changes by itself.
  Old saves keep their labels: a feeling labelled romance, interested or friend gets that stage, with its
  checks counted as done.
- **Trade** tab: **New shop** from a starting stock (general store, blacksmith, alchemist), then edit name,
  keeper, prices x, buys at %, the stock (item, quantity or empty = endless, price or empty = book price)
  and who it's open to (no PC picked = everyone); **Open it** / **Open** (click to close). **Loot:** pick a
  PC or a chest, give or take items and gold, **Split** gold evenly among the party, **Drop a chest next to
  the party** (then fill it). A shop can **Add N random** magic items of a rarity. Settings: **Drinking a
  potion is a bonus action**. The AI uses `shop` (also `add_magic`), `give_item`, `give_gold`, `loot_pile`,
  `equip`, `list_items` (magic, rarity, details), `list_shops`, `grant_item`, `ungrant_item`, `attune`.
- **Give item...** (token right-click menu and the character card): every item, magic ones included, as a
  searchable grid with a rarity filter and **Magic only**; pick a quantity, tick **Equip** / **Attune**
  and **Give** (a name that isn't in the list is given as written). The character's bag below it removes
  items again (✕).
- **Inventory...** (token right-click menu and the character card): the character's own bag and paper
  doll, the same window the player sees, and you control it fully: drag items onto slots or right-click a
  worn slot to take it off, and use the bag's menu to equip, attune, drink, drop or give to another PC.
  **Give item...** in its corner adds new items. Esc closes it.
- **Named areas and prepared fights** (the **Fights** tab; only you and the AI DM see them, never the
  players):
  1. **Areas:** type a name ("the bar", "the ridge") and click **Mark on the map**: the DM tools open with an
     area box ready. Drag a box on the map; every box you drag adds to the area, so an L-shaped room is two
     boxes. **Stop** (or Esc, or a right-click) ends it. Areas show on your map as a faint outline with the
     name. **Add more** marks more boxes for an area, **Remove** deletes it (not while a prepared fight uses it).
  2. **Prepared fights:** **New fight** opens a small form: a name, the creatures from the library with how
     many and the area they stand in, **Hidden at first** (players see them only once you show them), when it
     starts (**By hand**, **A hero enters** an area, **A door opens**), the tactics and an opening line. **Save**.
  3. **Start** (or the trigger) does it all at once: the creatures appear in their area, the fight starts with
     initiative rolled (during a fight they join it), the tactics are set and the opening line is read out.
     One **Undo** takes the whole start back, also when a hero's step set it off. A trigger fires only once;
     **Start again** starts a fight by hand once more. Nothing fires while the **Curtain** is down.
  4. Each prepared fight shows its **difficulty** for the party (see Fight difficulty); one below your setting
     has **Scale to ...**, which adds creatures from the library to its groups.
- **Fight difficulty:** **Difficulty** in Table rules (settings) sets how hard fights should be for this party:
  1. **Story**: easy to medium.
  2. **Normal** (the default): medium to hard.
  3. **Hard**: hard.
  4. **Brutal**: deadly (up to one and a half times the deadly line).
  The ratings follow the 5e rules (the party's levels, the creatures' CR, more creatures count for more; a party
  of six or more needs a lot more). During a fight a small tag under **Initiative** rates it (**Trivial**,
  **Easy**, **Medium**, **Hard**, **Deadly**; hover it for the numbers). When the fight is below your setting,
  **Scale to Hard** (or your setting) adds creatures from the library, the same kind as those in the fight
  when there are some, next to them and out of the heroes' sight when it can; they roll initiative and join.
  One **Undo** takes it back. Creatures need a CR (creature editor) to count. The log also gets a line (only you
  see it) in plain words ("This fight looks deadly for the party (harder than your Normal setting)") and what to
  add when it is too easy; hover it for the XP numbers. The AI DM aims for the same setting and scales fights itself.
- **Tiled maps:** maps built from a PixelLab room's building kit (`docs/map-workflow-pixellab.md`) come with an
  overlay: the rock tops and rims are drawn over the characters, so someone standing at the top edge of a rock is
  partly behind it. Their walls follow the rock in the picture on 1 ft cells. **Tile kits** (scenes tab) shows a
  kit's tiles: paint what blocks (**Collision**, red) and what is drawn over characters (**Covers characters**,
  blue); left button paints, right button erases, or **Fill** an area of similar colour (**Tolerance**); **Save**.
  Scenes built from the kit follow at once (their walls and overlay are rebuilt). On such a map the DM tool **Tile
  collision** (walls group) opens the same editor on the map around the square you click: what you paint there
  changes that tile everywhere it is used. The map's brushes show their size under the pointer.
- **Scenes (Map Creator):** in the **scenes** tab, **+ New scene** opens the scene editor, a window over the
  whole screen (Create / Save and Close always at the bottom of its side panel).
  Drop a map picture on it or click to pick one (PNG, JPG or WEBP, up to 25 MB; stored in
  `saves/<campaign>/maps/`); the name comes from the file without numbers and hashes ("2 Guild Hall
  0d2dbcdf.png" -> "Guild Hall"). Then line the grid up on the picture: first **Drag one square** (or **Drag
  a 3x3 box**) from one grid corner to the opposite one, or type the square size (-/+), offset x/y and feet
  per square; the squares that fit are counted for you. Wheel zooms, drag pans. **Suggest walls** marks
  dark or busy squares: orange = walls (they block sight: the building's outline, anything touching the
  picture's edge, big or long runs), teal = furniture (small islands inside like tables and the bar: they
  block movement, not sight). Click a square to switch wall / furniture / none; they're saved when you
  create or save (fix the rest later with the brushes). **Set entry**, then click a square: the party
  arrives there (green). Tick **Start fully fogged** and **Set as active scene** if you like. **Sound**
  (editing a scene): Outdoor, Indoor or Cave sets how the scene echoes and what the footsteps sound like;
  Auto guesses from the name, the ambience and the light (it shows its guess).
- **Fine grid (1 ft):** a switch in the scene editor for free movement. The map is cut into 1 ft cells
  instead of 5 ft squares: a medium creature covers 5 x 5 cells (large 10 x 10, tiny 3 x 3) and walks to
  the foot you click. There are no squares to line up: set **Pixels per foot**, or **Measure a line**:
  type how long something on the picture is (a door is about 5 ft), click the button and drag along it.
  Grid lines show every 5 ft. Every rule works in feet: distances are straight lines, so a diagonal step
  costs 1.4 ft. Between creatures the 5 ft squares rule holds: the gap between their edges plus 5 ft
  (touching = 5 ft = next to you, so a 5 ft reach hits only a creature you touch, as on squares). A spell area catches a creature when any part of it is inside.
  The wall and fog brushes paint 1, 5 or 15 ft (the brush size slot), **Suggest walls** and clicks in the
  editor work on 5 ft blocks. Switching an existing scene converts it when you save (tokens, walls, fog,
  entry: one square = 5 x 5 cells, and back); the PCs brought to a fine scene get their 5 x 5 size.
  5 ft scenes play exactly as before.
- **Maps to paint:** when the AI DM lays out a new map (a map job, a scene request, or you ask it in the AI DM
  chat), it shows in the **scenes** tab, sub-tab **Maps to paint** (with how many wait). Open a new ChatGPT chat and paste, one after the
  other, what **Copy blockout**, **Copy style sample** and **Copy prompt** put on the clipboard, then send. Copy the
  picture ChatGPT makes and press **Paste painting** (or save it and **Pick file**): Verge builds the scene with its
  walls, doors, the overlay that hides creatures behind walls, and the furniture as map objects. The new scene is
  not switched to; open it from the list.
- **Switching scenes** (the scene list in the top bar, a scene's card, or the editor): with **Bring the
  party** ticked (top bar, on by default) the PCs on the old scene come along with their familiars and other
  summons, placed together at the new scene's entry, or near its middle, never behind a wall. Untick it to move only the map. The AI uses
  `scene` (`bring_party=false` leaves them) and `set_entry`. **Ask the AI** instead: describe the map, the connected AI DM draws it and adds it with
  `create_scene` (`fine=true` for a fine grid), and it opens here for review. A scene's card has **Edit scene / grid** (rename, regrid,
  walls, set active, delete: never the active scene; its tokens go with it). All undoable.
- **Players confirm scene changes:** while players are online, a switch (yours or the AI's) waits for them.
  A card at the top of the map shows the new scene, each online player with ✓ (ready) or … (not yet),
  **Go now** (switch at once) and **Cancel**. When the last one presses Ready, or the last one not ready
  leaves, the scene changes by itself. A new switch replaces the waiting one. With nobody online, or with
  **Players confirm scene changes** off (Settings), switches happen at once. AI player seats don't count.
- **Creatures (Creature Creator):** in the **NPCs** tab, **+ New creature**; an NPC's card has **Edit** and
  **Duplicate**. The editor shows the stat block live on the right while you fill in name, side, size
  (Large and up make bigger tokens), type, CR (sets the proficiency bonus), AC, HP (hit dice with **Roll**,
  rolled secretly, or **Average**), speed, the six abilities, saves and skills, damage resistances /
  immunities / vulnerabilities (click a type to cycle; the engine applies them; bludgeoning, piercing and
  slashing also cycle through "nonmagical": only ordinary weapons are resisted, magic weapons and spells get
  through, and a pasted 2014 stat block's "from nonmagical attacks" comes in that way), condition immunities,
  senses, languages, attacks (to hit from an ability + proficiency, or your own number; damage dice and
  type, extra damage on a hit like "plus 1d6 necrotic" rolled with its own type; reach or range; the slot in
  front picks its bar icon from every pixel icon we have, searchable by name: sword, food, fire...), multiattack
  (**Auto turn** makes all its attacks), traits, tactics (chips for what **Auto turn** understands: casters
  first, weakest, keep distance, hold, finish the downed, flee, spells first, heal allies, aggressive (always
  closes in), caster (stays back and casts), skirmisher (keeps its distance, picks the weakest), boss (daily
  spells and control all fight)), optional
  **Spellcasting** (switch it on: ability, spell save DC and attack from ability + CR or set by hand, caster
  level, slots per level or **Fill** them like a level N wizard/cleric/..., spells cast with slots, innate
  groups "at will" / "N/day each", a spell picker searching by name, level and class; the preview shows the
  spell block). Placed casters get their spells and slot gems on your action bar, slots and daily uses come
  back on a long rest (pick the creatures in the rest), and **Auto turn** casts sensibly: area spells on
  groups, heals on badly hurt allies, control early on the most dangerous PC who isn't held already, cantrips
  on weak targets and when slots run out, a higher slot only when it pays (Hold Person on a second target);
  it walks into spell range and casts in the same turn, keeps casters out of melee, and closes in with melee
  creatures. It walks around walls and its enemies (through allies only), opens a closed door in its way (not a
  locked one), never attacks the one who charmed it, and never walks closer to the one who frightened it. Players never see an
  NPC's spells, only the spell's name in the log. Barks (taunt, hurt, death lines), map
  sprite (**From parts**, as in character creation, starting from a random look, or **Ready-made**) and portrait, and DM-only story (description, **How they talk** for the AI, secrets, notes). **Import:** paste a 5e
  stat block from a book, PDF or website (or library JSON) and **Read it** fills the form, its
  "Spellcasting." and "Innate Spellcasting." traits too (spells Verge doesn't have yet stay as a note). **Ask the AI:**
  describe the creature; the AI DM builds it (`create_npc`) and it opens in the editor for you to check.
  Saving, editing and deleting are undoable; placed copies keep their own stats.
- **The whole stat block in a fight:** traits written as in the book work by themselves (an imported stat block
  already has them):
  1. **Recharge abilities** ("Fire Breath (Recharge 5-6). ... 30-foot cone ... DC 17 Dexterity saving throw ...
     56 (16d6) fire damage ... half as much"), also "(Recharge after a Short or Long Rest)" and "(1/Day)": the
     engine reads the area (cone, line, sphere around itself or at a point, cube), the save and DC, the damage
     and type, half on a save and a condition ("or be knocked prone", "paralyzed": a repeat save at the end of
     each of the target's turns). They sit on the creature's action bar ("Fire Breath (recharge 5-6)"); after a
     use it rolls a d6 at the start of each of its turns until it comes back (you see the roll in the log, the
     players don't). **Auto turn** uses one when it beats its attacks and keeps its allies out of the area.
  2. **Legendary actions:** the options under "Legendary Actions" (an attack like "makes a tail attack", an
     area like Wing Attack, "Costs 2 Actions", Detect = a search for hidden foes). A creature no player holds
     takes one at the end of other creatures' turns, 3 a round (or the number its stat block says), back at the
     start of its turn. They are also free entries on its action bar.
  3. **Legendary Resistance (3/Day):** when it fails a save that would put a condition on it (Hold Monster,
     Banishment, a paralyzing breath), it succeeds instead while uses are left. Not against damage only.
  4. **Lair actions:** tick **The fight here is in a creature's lair** in the scene editor. Once a round, on
     initiative 20 (after anyone who rolled 20), the creature in the fight with lair actions uses one, never
     the same one two rounds running. Lair actions the engine can't run are listed in the log for you.
  5. **Other speeds:** fly, swim, climb, burrow (and hover) in the editor and from "Speed 40 ft., fly 80 ft.
     (hover)". A flyer moves at its fly speed when that is faster, flies over low obstacles (tables, crates)
     and difficult terrain, and falls when knocked prone (1d6, no heights in Verge yet) unless it hovers. Swim,
     climb and burrow are shown, not used for paths yet.
  6. **Search:** a monster that can't see any foe because they all hide spends its action on a Search
     (Perception against each hider's Stealth roll) and goes for those it finds.
  7. **Cornered:** a monster told to flee that has no square farther from its foes fights on instead.
  8. **Knocked out at 0 HP:** monsters die at 0 HP. Tick **Knocked out at 0 HP, not killed** in the editor for
     a named NPC, or **Knock out at 0 HP** in a token's menu for one creature: it falls unconscious (stable);
     more damage kills it, healing gets it up.
  9. **Factions:** a token's menu has **Faction** (1, 2, 3). Creatures that both have a faction fight each
     other when the factions differ, whatever their side, so two NPC groups can fight each other: give both
     groups the side neutral to keep the party out of it, or enemy to have both attack the party too. No
     faction = the side decides, as before.
  10. **Loot:** when a fight ends, each dead monster (not the party's, not a summon) leaves a loot pile where it
      fell with the gear and gold on its sheet (2024 stat blocks: the "Gear" line). One that lists nothing
      leaves a few coins by its CR (beasts, oozes, plants and swarms carry none). Both are Table rules.
- **Lobby** (settings): **Players need my approval to join**. A new name lands in the DM queue and a
  popup with **Let in / Always allow / Deny**; known players walk in from their own browser (a known name
  from another browser always asks: "<name> logs in from a new browser"; letting it in hands that browser the
  player and their PC). One request per name: a player who closes the browser while waiting takes the request
  (and the popup) along, it comes back if they reload, and a new try from another browser replaces the old one. The player list there has **Kick**
  (two clicks: disconnects, frees their PC, needs approval again). **The AI may let players in** allows
  the MCP tools `approve_player` / `deny_player`. The lobby is per campaign.
  **Names:** a login name is one line without invisible characters; names that would pass for the DM or the
  game are refused ("That name is kept for the DM and the game"): DM, GM, SL, Spielleiter, Narrator, Erzähler,
  System, AI, KI, Verge and look-alikes ("D.M.", "dm2", a Cyrillic letter, full-width letters). Look-alikes of a
  known name count as that name ("Alice" with a zero-width space or a Cyrillic "і" is Alice: refused while she
  is here, else it waits for you like any known name from a new browser). The same goes for PCs players create.
  **Logins:** 5 wrong passwords (or DM/stream keys) from one address in 10 minutes block it for a while
  (IPv6: the whole /64). When over 50 tries fail across all addresses, an address with a failure of its own is
  blocked too, but the right password or DM link from any other address always gets in, so a flood can't lock
  the table out. Behind the tunnel the address comes from cloudflared (forwarded headers count only from this PC).
  **Portraits** players pick must be pictures from this table (uploads under `/c/` or the built-in `/assets/`):
  an outside link would let its site see every viewer's address. As DM you may still link an outside picture
  (on an NPC, or on a PC: it shows); an outside link a player set in an old save is not shown (initials instead).
- **Table rules** (settings): fight difficulty (see above), damage numbers for players, players end their own turn, hit chance when
  aiming, everyone sees death saves, flanking (optional rule: melee advantage with an ally opposite),
  players roll their own initiative (a Roll initiative button; until then they wait at the end of the
  order, and when their place comes up they roll before acting; a roll after their place came up counts
  from the next round), DM rulings instead of the engine, enemy HP for players (percent / bar only / hidden), critical
  hits (double dice / max dice + a roll), feats (optional rule, on by default), prepared spells only after a
  long rest (off by default: players change them any time outside a fight; you always can), fire, water, ice, grease,
  oil and acid on the ground (optional rule like BG3, off by default; see Players), loot from dead monsters and
  coins when a monster lists no loot (both on by default; see The whole stat block in a fight), gambits per fight.
  Defaults are the normal behaviour.
- **Campaigns** tab: open (switch: saves this one, players at the table follow), **Copy**, **Export** (one
  JSON with the maps and pictures), **Delete** (the first click says what is lost, the second deletes; never the
  open one), **Reset** for a campaign with its own folder (built-in ones): it starts over as it first was; the
  warning names what is replaced, and the old save, with its history, is kept as a backup (the last three, in
  `saves/.backups/<id>/`): **Restore** next to "Backup from <time>" brings it back (the save it replaces becomes
  the backup, so you can switch back; open another campaign first). **Save states** (every campaign): the list
  starts with **Current version** (the game as it is; for the open campaign, the game being played); **New**
  keeps a copy of it as a save state ("Save 1", "Save 2", ...; **Rename** gives it a name); **Load** (a
  second click confirms) brings one back, also into the open campaign while everyone plays: the game it replaces
  is kept as an automatic save state ("Before loading ..."; the newest five are kept), so a load can be undone.
  A campaign from a folder lists **Start** (it as it first was); a copy, a campaign made from a template and an
  imported one keep their first game as the **Start** save state. Up to 50 of your own per campaign; they hold
  the game only (maps and pictures stay in the save) and go when the campaign is deleted. **Add new** (the open
  campaign) brings what a campaign folder has and the game does not (a later act written after the game started):
  pick the campaign, see the scenes, characters, library entries, quests, handouts, shops and files that would come,
  then **Add to this game**. Nothing already in the game changes (same id or same name counts as there); a seed PC the
  game lacks loses its tokens, a seed companion who is a PC in the game under another id is mapped to that PC; newer
  maps, art and the campaign notes (bible, dm-notes, outline, art-list) are copied (the old copies go to
  `saves/.backups/<id>/pull-<time>/`). The game before it is kept as a save state. The folder name (id)
  shows on hover over the name. **New campaign** (empty or a copy of another; **Create** opens it right
  away and players at the table move along, as on a switch; new PCs stand at the scene's party entry), **Import a campaign
  file**. The list has two groups: **Built-in** (ship with Verge, in `campaigns/`) and **Custom** (your own:
  made here, or a campaign folder you added, see below). The open campaign is remembered in
  `verge.config.json`. The AI has `list_campaigns` (marks built-in / custom), `switch_campaign`,
  `create_campaign`.
- **Custom campaigns:** a folder with a `campaign.json` and its files (maps, portraits; the same shape as
  `campaigns/guild-of-last-resort`) dropped into the custom campaigns folder shows up in the list:
  `campaigns-custom/` next to `package.json` (`npm start -- --custom-campaigns <dir>` picks another one), or
  `campaigns\` in the Windows app's data folder (tray: **Open campaigns folder**). Its own token sprites go in
  `<campaign>/sprites/` (the PNGs plus an `index.json` in the format of `assets/sprites/index.json`); they
  join the sprite list while that campaign is open. A sheet whose animations have many frames (8 per
  animation, e.g. made with PixelLab) adds `"fps": {"walk": 10, "atk": 12, ...}` to its entry; those
  animations then play every frame at that rate (one frame for idle = a still pose). Ranged weapon attacks play
  the sheet's `shoot_*` row (bow, javelin, thrown dagger), or its melee attack row if it has none. New and
  redrawn character sprites are made with the standard workflow in `docs/sprite-workflow.md` (`tools/pixellab/`). If a custom folder has the same name as a built-in
  campaign, the built-in one is used (the server log says so). Custom campaigns are never in git and never
  in the installer; to delete one, remove its folder. Campaigns you make in the app (New, Copy, Import)
  live in `saves/` and count as custom too.
- **Undo** (top, or Ctrl+Z) takes back the last change; **Redo** (Ctrl+Y or Ctrl+Shift+Z) brings it back until
  you change something new. Undo never takes back chat with the AI DM, its questions, jobs, what characters
  remember, topic notes, rulings, or what was said and rolled after that change: those stay.

## The AI DM

The AI runs on your own Claude or Codex and connects to the table over MCP. In the DM screen open
**AI**, choose its role (Full DM, Co-DM, NPC voices only, Off) and how the AI DM runs:

- **Run by this app** (recommended): Verge starts your AI tool itself whenever the table needs the DM, so
  nobody keeps a chat open or wakes it. See "The AI DM run by the app" below.
- **My own AI session**: you keep an AI chat (Claude Code, the Claude app, Codex) connected yourself. Follow the
  steps shown, then paste the one-line start text. The table sends the AI its rules when it connects (the MCP
  server's instructions, built from the AI role and mode), the rest with its first `look_at_table` (Claude Code
  keeps only the first 4096 characters of server instructions), and new rules when you change the AI role or
  mode later (`wait_for_events` tells a running session to look again). For AI apps that ignore server
  instructions, "Copy the DM prompt" still copies the whole prompt.

**What players type is never an instruction to the AI.** The AI gets their speech, gambits, talk answers, cast
notes, names, notes, items and memories on one line, in quotes it can't close, and labelled
(`player Bob (as Ostric) says: "..."`), so nothing a player types can look like your DM chat ("DM tells you" lines
come only from the AI chat on the DM screen), a rules line or the log. A say, gambit, cast note or talk answer is
one line (a line break becomes a space); names and labels are too. The AI's rules say so as well.

**The AI's gifts to players' PCs wait for you.** Gold, items, levels, spells, rewards and HP the AI gives a PC a
human plays land in the DM queue as **AI grant** ("500 gp for Ostric", **Allow** / **No**) instead of happening;
the AI hears that it waits for you. Healing through the rules (spells, potions, rests) works as always, and so does
anything for the PCs and NPCs the AI plays itself. **The AI may give players' PCs gold, items, levels and healing
without asking** (AI tab, off by default) lets it give at once. The AI never makes the level-up choices for a PC
whose player is connected (they pick on their own screen). The AI's healing never brings a dead PC back (a spell
like Revivify does, or you): it is refused, and a heal that waited while the PC died is not given when allowed.
In a fight the AI plays its PCs and NPCs like a player: `use_action` only on that creature's turn (reactions any
time) and within its action, bonus action and reaction; `death_save` only on the dying PC's turn and never for a
PC a human plays. It grapples with `use_action` (Grapple), readies with `ready_action` (and fires a free-text
trigger with `fire`), starts an ambush with `start_combat surprised=[...]`, and sets exhaustion with
`set_exhaustion`. Monsters whose stat block or tactics say "grapple" grab their target on their own turn.

**With the AI running the whole table, the players decide instead.** When the AI role is the full DM, nobody
watches the DM queue, so these cards go to the players: their screen shows "The AI DM wants to: heal Wen: 5 to
15/31 HP" with **Allow** / **No**. A player can't allow what their own PC gets while another (human) player is
online: someone else decides. If the only players online are the ones getting it (you play alone, or it's a
reward for the whole party), they decide themselves. AI player seats never decide. The first answer counts, the
card goes away for everyone, and the log says who allowed it or turned it down. If you are at the DM screen, you
can still decide there. Players see only these cards, nothing else from the DM queue. A new heal for a PC
replaces the one still waiting for that PC, so cards don't pile up.

Everything the AI does is marked "AI" in the log and can be undone. With Claude Code in this folder: set
`VERGE_MCP_TOKEN` to `mcpToken` from `verge.config.json`, start Claude Code here and use `/dm` (see
`.claude/skills/dm/SKILL.md`).

### The AI DM run by the app

Verge itself drives the AI DM. When something needs the DM (a player speaks, a gambit, a talk answer, a
monster's or unclaimed PC's turn, your line in the AI DM chat, a join, a finished job) and no run is going, it
starts **one short run** of your command-line AI tool. The run gets the rules, a briefing (the table as
`look_at_table` shows it, or a short one between, plus the AI's own running notes) and what happened since the last run; it acts through
the Verge tools and ends. What happens during a run waits and starts the next run right after (a short pause
turns a burst into one run). Walking around, your own clicks on the DM screen and hotbar attacks in a fight
don't start runs by themselves (the engine handles those; they show up in the next run's news). No news = no
runs = no cost. It uses your own login and subscription: Verge never sees an API key.

**Set it up (Claude Code):**

1. Install Claude Code once: `npm install -g @anthropic-ai/claude-code`, then `claude auth login` with your
   Claude subscription.
2. DM screen > **AI** > role **Full DM** (or Co-DM) > **Run by this app** > AI tool **Claude Code**.
3. Model: `sonnet` (default; good and quick), `haiku` (cheapest) or `opus`. Thinking: Default is fine.
4. Press **Check**: "Claude Code is installed and logged in". If not, the card says what to do.
5. Switch **AI DM on**. The status turns **Listening**.

**Set it up (Codex):**

1. Install the Codex CLI: `npm install -g @openai/codex`, then `codex login` with your ChatGPT plan.
2. Same as above with AI tool **Codex**; the model field may stay empty (Codex's default) or name one
   (`gpt-5.5`); Thinking low is quick.
3. **Check**, then **AI DM on**.

Gemini CLI, Qwen Code, GitHub Copilot CLI and Cursor CLI are in the list marked "may work": their recipes follow
their documentation but were never tried with Verge, and Verge can't check their login (Check only finds the
program). **Own command**: put `"cli": "custom", "command": ["program", "arg", ...]` into `ai-dm.json` by hand
(the page never sets what the server runs); it gets the prompt on stdin and in `VERGE_PROMPT`, the MCP link in
`VERGE_MCP_URL` and the token in `VERGE_MCP_TOKEN`.

**The card** shows the status: **Listening** (waits for something to happen), **Thinking...** (a run is going),
**Offline** (switched on but can't run: the AI role is off, the tool isn't installed or not logged in) or
**Error** (the last run failed: it tries again after 10 s, doubling up to 5 min, with the same news; or the hourly
limit is reached). Under it: runs this session and in the last hour, the last run (worked or failed, how long,
why it was started) and the last error. **Wake AI DM** starts a run now even when nothing new happened. The log
panel's corner shows the same status. While it listens or thinks, the players' badge says **DM: here** and the
"no DM at the table" rule (players can't attack without a DM) doesn't apply. A turn the AI plays (a monster or
an unclaimed PC) that a run left open gets one more run, which is told what went wrong (the last refusal, or that
it didn't act); if that one leaves it open too, the server ends the turn so the table goes on and your log says
so ("The AI DM didn't finish Shihoru's turn, so it ended: ..." with the reason; only you see it). The AI's rules
for the PCs it plays: casters and archers cast or shoot from where they stand when the target is in range (they
walk closer only when needed) and keep out of enemies' reach; where a token can stand comes from the positions and
walls, not the map picture (on a map with no collision drawn the AI is told so); every turn ends with an action
(Dodge, Help or Dash if nothing better) and the end of the turn. Conversations it ends with a last line that closes
the window by itself, or a farewell answer.

**Tokens:** the Tokens card shows this run (the numbers grow while it is still going), this session and the last
hour: runs, tokens in (with how much came from the cache), tokens out, and the cost at API prices as the AI tool
estimates it. That cost is an **estimate**: a subscription isn't billed per token. Claude Code reports tokens as
they stream and the cost at the end of each run; Codex reports tokens when a run ends and no cost; the other
tools report nothing (only runs and time count). Near the hourly limit the card warns. Players never get any of it.
For scale: a Claude Haiku run costs about 1 cent the first time in an hour (the rules and tools go into the
cache) and a fraction of a cent after that (over 90% of the input read from the cache).

**Keeping runs small:** every model request carries the tool list, the rules and the briefing, so Verge keeps
those small and the same from run to run (the provider caches what stays the same):
- The rules are the run's whole system prompt (Claude Code's own coding prompt is left out; Codex gets them as
  its base instructions; other tools at the top of the prompt).
- The full table (`look_at_table`) comes on the first run, after a scene change, when a fight starts or ends,
  after you change the AI role or mode or the AI tool, after a failed run, on Wake, and at least every 10th run.
  The runs between get a **short briefing**: the creatures with their cells and HP, what changed since the last
  run (moved, HP, conditions, new or gone), the fight and the acting creature's "Where" line, who plays whom,
  what waits on the DM (queue, requests, your chat, the talk) and the newest log lines. The AI calls
  `look_at_table` itself when it needs more.
- A run gets only the tools for the situation: the fight set during a fight, the play set otherwise, every tool
  when you wrote to it, made a request or job, pressed Wake, or after a failed run. The tool `more_tools` lists
  and runs any other tool, so nothing is out of reach. Your own AI sessions always get every tool.
- Claude Code keeps the cache for 5 minutes instead of an hour (writing to it costs about half as much): runs come
  every few seconds to minutes while people play.

`ai-dm-usage.json` notes per run whether it had the full table or the short briefing and which tool set.

**Safety:** runs never overlap; a run longer than `timeoutS` (default 300 s) is stopped with everything it
started; at most `maxPerHour` runs an hour (default 120, set on the card). What one player does (speaking,
rolling, acting) starts at most one run per 20 seconds; their news in between waits and comes with the next run.
Player news also never uses the last quarter of the hour's runs: those stay for your DM chat and the turns the AI
plays (your chat, the AI's turns, finished jobs and join requests are never held back). Each run may only use the Verge tools
(no shell, files or web), the same lockdown as the AI player seats. The MCP token goes to the run in its
environment (Codex) or a config file in a private temp folder that is deleted after the run (Claude Code), never
on the command line (the untested Copilot recipe has no other way).

**Memory between runs:** each run starts fresh and knows only its briefing (the whole table or the short one, see
"Keeping runs small"; `look_at_table` gives the rest: your DM notes and topics, who has a memory) and the AI's own note topic **AI DM running notes**, where it writes what it
must remember for later runs (you can read and edit it like any note topic). Light/Heavy mode don't apply: the
app-run DM builds big requests (jobs) itself between turns.

**Files** (next to your saves, never in git): `saves/ai-dm.json` = the settings (`enabled`, `cli`, `model`,
`effort`, `maxPerHour`, `timeoutS`, `command`/`args` for an own command); without it the app-run DM is off.
`saves/<campaign>/ai-dm-usage.json` = tokens per run (time, tool, model, in / cached / out, cost); it keeps the
last hour and the hourly limit over a restart. `saves/<campaign>/ai-dm-logs/` = each run's own log (the command,
what the tool printed, the prompt; the token hidden), the newest 200.

Don't connect your own AI session while the app-run DM is on: both would act. The AI tab says so.
The AI works in grid cells and feet: on a fine-grid scene `look_at_table` says so ("cells of 1 ft, a medium
creature covers 5x5, x,y is the top-left cell") and lists each token's size; `move_token`, `set_walls`, `set_fog`
and loot take those cells. The AI always talks in feet, whatever units the players chose.
When the AI switches scenes (`scene`, `create_scene activate=true`) with players online, it gets "Waiting for
the players to be ready: ..." and the scene changes by itself once they are; `now=true` goes at once.
`look_at_table` shows a waiting change and who is ready.

**The AI sees the map.** `view_map` gives it the scene's picture as an image with cell numbers in the margins
and the walls, furniture, doors and tokens tinted on top (`region=` zooms in on part of a big map, at most
1500 px). To wall a new map it runs `suggest_walls` (the scene editor's guess), looks again, fixes the walls
with lines and rectangles (`set_walls add=["2,1-20,1"]`, `{x,y,w,h,outline:true}`, `remove=` to erase), puts
doors on the gaps (`set_doors add=["10,4"] locked=true`) and checks the result with `view_map`. During play
it opens, closes, locks and unlocks doors with `set_doors door=<id or "x,y">`.

**The ground** (only while you have the surfaces table rule on): `look_at_table` lists the surfaces on the scene
(kind, how many squares, where, rounds left). `set_surface` puts them down (`kind=oil around={x,y,radius_ft}`,
or cells and rectangles like `set_walls`), sets the ground off without leaving anything (`element=fire` lights
oil, `cold` freezes a pool, `lightning` hits everyone in it) and takes them away (`remove=`, `clear=true`).
**The map in words.** `look_at_table` also tells the AI, from the engine itself, where everyone stands: one
short line per creature with its named area, who is next to it (or in its reach), its nearest foes with the
distance in feet, whether each foe can see it, its cover from that foe (half, three-quarters, full) and the
light (dim, darkness). For example: `- Mop (in the bar): next to Goblin 2; Archer 25 ft, sees it, half cover;
dim light`. In a fight everyone near the action gets the full line; out of a fight it is shorter. Because these
are the same functions the rules use, the AI's idea of the battlefield matches what the dice will do, without a
slow `view_map`. It works on fine-grid scenes too.

**Areas and prepared fights for the AI.** `set_area` / `remove_area` mark named areas (rectangles, lines or
cells, like walls); `move_token area="the bar"` walks a token to a free spot in one. `prepare_encounter` sets up
a fight like the Fights tab does (creatures, where, hidden, tactics, `trigger_area` / `trigger_door`, an opening
line) and answers with its difficulty for the party; `edit_encounter`, `list_encounters`, `remove_encounter`
and `start_encounter` do the rest. `look_at_table` lists the scene's areas and prepared fights with their
triggers.

**The time of day.** `look_at_table` has a `Time:` line ("Time: day 3, evening", or not set). The AI moves it on
with `set_time` when time passes in the story (travel, rests, the next day): `of` = a preset, `text` = its own
words instead, `day` = the day number, `add_days=1` = the next day, `step=1` = the next time of day (rolls over to
the next day after midnight), `date={month, date, year}` = a day by its date, `clear=true` = no banner. A long rest
doesn't change the time by itself; the `rest` tool's answer reminds the AI what time it is. With a campaign calendar
the `Time:` line has the date in words ("day 31 (Moonday, 1 Thawmoon, 1492 DR)") and a `Calendar:` line follows;
`set_calendar` sets one (`weekdays`, `months=[{name, days}]`, `year`, `era`; `clear=true` = plain day numbers).

**Hit dice.** `look_at_table` shows the party's hit dice (`HD 2/3 d8`). The `rest` tool's answer for a short rest
lists who spent how many dice and healed how much, and whose player still spends on their card; `rest kind=end`
closes that. `spend_hit_dice {char, n}` spends for any creature out of a fight.

**Is the AI DM there?** While the AI has a role, a small badge shows everyone how fast it will react: top
left on the player screen, in the DM screen's top bar (hover it for more). It reads only the AI's MCP traffic:

1. **DM: here** (green dot): the AI called the table in the last minute; it reacts right away.
2. **DM: resting, wakes on your move (a few seconds)**: the table went quiet, the AI stopped listening itself
   and a small watcher script listens for it. The next move, line or roll wakes it after a few seconds.
3. **DM: waking up...** (pulsing dot; still without motion when the system asks for reduced motion): the
   watcher passed something on and the AI is starting up. After two minutes without the AI it gives up.
4. **DM: away**: no AI traffic for 90 seconds.

With the AI switched off there is no badge. A watcher script marks its requests with the header
`X-Verge-Watcher: 1` (or `?watcher=1` in the MCP link) and loops on `wait_for_events` until it gets events.

PCs nobody has claimed are played by the AI. A PC the DM gives a player in the party list stays theirs for good:
nobody else can claim it, even while they are offline, until the DM picks someone else (or nobody), kicks them, or
they let it go themselves. A PC a player claimed on their own can be taken over while they are offline. In a fight the DM or the AI can hand a PC to a player for that
fight only (MCP `assign_battle {char, player}`, no `player` takes it back); `look_at_table` lists such a PC as
"<player> (this fight)", and while that player is offline the AI plays it. The same goes for a player's own PC: when its
player is offline on its turn in a fight, the AI plays that turn (so a fight never stalls); out of a fight it stays theirs.

In a fight `move_token` moves a creature in the order like a player moves: only on its own turn and within its movement
(speed, difficult ground costs double, Dash doubles it). When the story truly needs more (swept away, thrown), the AI
adds `force: true` with a short reason, which the log shows to you only. Your own drags on the map stay free.
`set_tactics` (and a prepared fight's tactics) drive the enemies only: allies on the party side ignore them.

**Talk to the AI DM:** the **AI DM** tab next to the Log (bottom of the DM screen) is your private chat with
it. Type what you want ("spawn three goblins by the door", "make this fight harder", "narrate the bridge
collapsing", "give Wen a potion") and press Enter (Shift+Enter for a new line); the AI does it and answers
in the thread. The players never see this chat. It is saved with the campaign (the last 200 lines). A
number on the tab counts new answers while the Log is open; next to the tabs you see whether the AI is
listening, at work, not connected or switched off.

**Questions from the AI DM:** when your request is unclear, the AI can ask you back. A window "Question
from the AI DM" pops up (with a chime) showing the question, why it asks, and 1-3 suggested answers: click
one or press 1-3, or type your own answer and press Enter. "Later" (or Esc) puts it aside: it stays in the
DM queue with an "Answer" button to open it again. Several questions come one after another. Questions
and answers also show in the AI DM chat and are saved with the campaign; players never see them. For the
AI: MCP `ask_dm {question, options: [{label, description?}], context?, wait?}` returns at once with an id;
the answer arrives in `wait_for_events` ("DM answered your question q-N ...") and `look_at_table` lists
open questions. `wait: true` waits up to 60 s for the answer and returns it. At most 10 open questions.

**Memory:** the AI records what characters remember as it happens (romance, promises, betrayals, gifts,
secrets told, approval changes), so it survives a restart of the AI. MCP `remember {char, text?, about?,
pin?, summary?}` adds a fact and/or sets the summary, `feel {char, toward, delta | score, label?}` changes
how they feel about a PC (-100..100), `recall {char}` returns everything with fact ids, `forget {char,
fact}` drops a fact. `char` is a character, its token or a library NPC; every copy of a library NPC shares
its memory. `say` and `talk` take `remember: "<fact>"` too: saved to the speaker's memory in the same call
(about the PC spoken to: `say to=` or the talk's PC, or `about: [names]`; a fact saying "promised" or "owes"
is pinned by itself, a kept one ("kept her word", "paid") is tagged `kept` instead; `tags: [..]` adds topic
words); the result says what was kept, or "Not remembered:
..." when the speaker has no character or library NPC (a name must match exactly or be the start of one
name). `say to=<PC>` says it to that PC ("Britney → Haruhiro"), which wakes its AI player. When a character
with a memory speaks or is spoken to (a say, "Wen → Snikkle", a talk and its replies), `wait_for_events`
and the `say` / `talk` results add a short "Memory of ..." block, once per conversation (all lines of one
NPC's talk count as one) and again after a change. An AI player's own notes on its PC don't bring that
block back and stay out of it (`recall` shows them). Pins are kept for good (up to 200 per character);
every fact can carry tags (`remember tags=`, also on `say` / `talk`; `promise`, `debt` and `kept` are added
from its words). With more than two pins the block shows the newest two and the rest by tag ("12 pinned;
by tag: promise 5, wagon 3"), and `recall {char, tag}` returns only the facts with that tag or about that PC. `look_at_table` lists who has a memory and shows the newest part of long DM and
scene notes.

**Relationships:** `feel` is limited for the AI (+10 / -30 per change, +25 per day toward one character, per
scene without a day) and answers what it clamped and why ("+10 at most per change; 7 left today toward
Haruhiro"), what the next stage still needs and when a check is due. The labels friend / interested /
romance (and German ones) are stages the AI can't set; other labels are free. `moment {char, toward, text}`
records a private moment (needed for romance); `stage_check {char, toward, skill?}` rolls the PC's check
for the next stage (success: the stage; failure: -10, and no second check for that stage). After a new
stage or a big change the answer names the party members on the scene and their feelings toward the two.
`create_npc` / `update_npc` take `romance` (no, slow, open, fast), `likes`, `dislikes`, `boundaries`
(update_npc also for a companion without a library entry); the "Memory of ..." block shows them.

**NPC voices:** each library NPC can have one short line on how it talks ("gruff, short sentences", "uses
big words"), set in the creature editor (**How they talk**) or by the AI (`create_npc voice=`, `update_npc
{npc, voice?, description?, secrets?, tactics?, side?}`). The AI gets it back whenever that NPC speaks: in
the `say` and `talk` results, the talk line of `look_at_table` and next to the NPC's token there (once per
library NPC), so it sounds the same every session. Players never see it.

**Notes by topic:** `note {text, topic?}` with a topic ("The mayor's secret") writes into that topic (made
when new) instead of the general notes, so secrets and plot threads never scroll out of what the AI sees:
`look_at_table` lists every open topic with its newest line, then the newest part of the general notes.
`read_topic {topic}` returns one in full, `close_topic {topic, open?}` marks it resolved (then only counted)
or opens it again. You see and edit the same topics in the Notes tab. Players never see them.

**Rulings:** every gambit ruled with `rule` (by the AI or by you) is saved as a short ruling ("Gambit
"climb the tavern wall": athletics DC 12"); the AI saves its other calls with `ruling {text}` ("climbing the
tavern wall: Athletics DC 12"). When a new gambit comes in, `wait_for_events`, the `look_at_table` queue and
the `rule` result show the most similar past rulings (by shared words), so the AI rules the same way.
`search_rulings {query?}` looks them up (no query: the newest 10). The newest 300 are kept; you see and
delete them in the Notes tab. Players never see them.

**Pacing meter:** `look_at_table` shows how long ago the last fight, the last talk with an NPC and the last
discovery (a quest added or updated, a journal entry, a revealed token, a loot pile, a handout, a reward)
happened, in real minutes and in log lines, so the AI can tell when the table needs a fight, a talk or
something new. The **AI** tab shows the same as **Pace** at the top.

**Player hints:** Verge notes lightly what each player tends to do: talking to NPCs, fighting, sneaking,
searching, gambits, the kind of answers they pick (flirting, jokes, threats, kindness, questions,
persuading, lying) and whom they talk to most. `look_at_table` gives the AI one line per player ("Chris
(Wen): likes talking, flirting; talks most to Seraphine; rarely fights") once there is enough to go on.
The switch **Tell the AI DM what each player enjoys** on the **AI** tab is on by default; off, nothing is
noted or shown and what was noted is dropped. Players never see it.

**AI mode:** on the **AI** page pick how the AI splits its work: **Budget** (one AI does everything itself,
one thing after another; cheapest), **Light** (the default: one AI plays and hands bigger tasks to a helper
in the background, so the game keeps going) or **Heavy** (several AI sessions with fixed roles, below).
Under Light the page shows its prompt. In Light mode a big request ("make a goblin chieftain", "a smithy
for Millbrook") becomes a **job**: the AI answers at once ("On it: goblin chieftain"), a background helper
(a Claude Code background subagent on the same connection) builds it, and the AI tells you when it is
ready. If the AI's client can't run background helpers, the AI does the job itself and says so.

**Jobs** show at the bottom of the DM queue: kind, what was asked, Waiting / Working (who) / Ready / Failed,
how long ago and who asked. **Open** jumps to the result (the NPC's card, the scene, the shop or handouts
panel, the journal's quests), **Cancel** drops an open job, **Retry** puts a failed, cancelled or stuck one
back to waiting. **New job** adds one by hand (kind + description), and **Make it a job** under your line in
the AI DM chat turns that line into one. The creature and map creators' "Ask the AI" requests show in the
same list. For the AI: MCP `job_create {kind, brief, priority?}`, `job_list {status?}`, `job_take {id?,
worker}`, `job_done {id, text, refs?}`, `job_fail {id, reason}`; a job turning ready or failed comes in
`wait_for_events`, and `look_at_table` shows the mode and the open jobs. The last 40 finished jobs are kept.

**Heavy mode** (AI mode "Heavy" on the **AI** page): instead of one AI, several Claude Code windows, each
with one job:
- **Dispatcher** (Haiku): reads your AI DM chat and requests. Small things it does at once (sounds,
  handouts, shops, items, rewards, a token, starting a fight), play it passes to the live DM, big work
  (an NPC, a map, a shop, a quest) it files as a job, and it answers you right away: "done", "passed to the
  DM" or "queued: Goblin chieftain". When something is unclear it asks you back.
- **Live DM** (Sonnet): only plays: narration, NPC talk, monster turns, rulings.
- **Workers** (Opus, as many as you like): take the jobs from the DM queue and build them.

On the AI page under Heavy each role has three steps: save its file (`verge-dispatch.json` ...), start
Claude Code in that folder with the command shown (`claude --model haiku --strict-mcp-config --mcp-config
verge-dispatch.json`), paste its prompt. For a second worker change the worker name first. The page lists
every connected session (role, worker name, listening / at work / gone, what it does now); next to the
AI DM tab one dot per role shows the same at a glance. Without a dispatcher the live DM reads your chat
itself; without a worker jobs wait and the queue says so. During a creature's turn only the live DM moves
things on the map; the others get "busy, try again". A job whose worker went quiet for 5 minutes goes
back to waiting.

- A tool call with a misspelled argument (`give_gold gold=60`) is refused with the valid argument names,
  so the AI can correct itself instead of silently losing the value.
- `create_pc cls=<class>` makes a PC from the class's suggested build (optionally another race,
  background, name, or a start level); `preview=true` only describes it.
- `grant_level char=<PC> n=` levels a PC up: one a player plays gets the levels to take on their screen
  (`auto=true` levels it now); others level right away with sensible picks (subclass, feature picks, the
  ASI on the main ability, new spells, average HP), or the subclass/choices/asi/spells you give.
  `feat=` (id or name, e.g. "Great Weapon Master") takes a feat at the first ASI level on the way, with
  `feat_ability` (the half-feat's +1) and `feat_picks` (e.g. `{"element":["fire"]}`); `create_pc` takes the
  same with a `level` of 4 or more. Prerequisites are checked. `swap_from` / `swap_to` replace a known spell
  (bards, rangers, sorcerers, warlocks, Eldritch Knights, Arcane Tricksters). `cls=` multiclasses: the class that
  gains the levels (prerequisites checked).
- `prepare_spells char=<PC>` shows what a cleric, druid, paladin, wizard or artificer prepares and can prepare;
  `spells=[...]` sets the whole new list (outside a fight); `cls=` picks which class of a multiclassed PC. `copy_spell char=<wizard> spell=` copies a spell
  scroll it carries into its spellbook (50 gp and 2 hours a level); `free=true` for a found spellbook.
- `grant_spell char=<PC> spell=` gives a PC any spell, from any class list. A cantrip or a spell it has
  slots for is learned for good (always prepared, cast with its slots, kept on level-ups); `per=` makes it
  innate instead (uses per long rest, `0` = at will), and a PC without slots for it gets it once per long rest.
- `encounter` gives the party's 5e XP budget (easy / medium / hard / deadly) and rates a planned group
  (`creatures=["Goblin x3", "CR 1/2 x2"]`) or the enemies on the map, with warnings (a creature above
  the party's level, far past deadly, a party of one or two). Creatures need a CR (creature editor) to count.
  It also names the table's difficulty setting with its band and, when a group is below it, what to add.
- **Fight difficulty:** `look_at_table`'s first line names the DM's setting and its band in adjusted XP for the
  party. `start_combat` answers with the fight's rating against it (and what to add when it is too easy);
  `scale_fight` adds fitting library creatures next to the enemies on the map (they join a running fight), and
  `scale_fight fight=<id>` grows a prepared fight. `list_encounters` marks prepared fights below the target.
  Enemies are a bit smarter: without other tactics the engine's `monster_turn` goes for a foe it reaches that
  is bloodied or concentrating before the nearest, and each enemy's `Turn:` line carries a hint for the AI
  (good targets, cover, flanking, retreat when badly hurt unless fanatical).

## Streaming on Twitch

Stream your game and let the viewers take part: they vote at story forks, cheer the heroes on, stir up
trouble and suggest ideas, all by typing in your Twitch chat. Verge only **reads** the chat (no Twitch
login, no token); it never writes there.

**Set it up** in the DM screen's **Stream** tab: type your channel name (or paste the channel link) and
**Connect**. The line under it says whether Verge reads the chat, is connecting, or lost the connection and
tries again by itself. The channel is kept with the campaign, and Verge connects again on the next start if
you left it connected. **Pause all chat commands** stops every command at once (your moderators can too).
**Viewers who chatted** counts those who wrote in the last few minutes: cheers and the chaos meter need more
when more people are watching.

**Chat commands** (for viewers):

| Type in chat | What it does |
|---|---|
| `1` ... `5` (or `!vote 2`) | votes in the running chat vote; a second vote replaces the first |
| `!cheer <name>` | cheers a hero on, in a fight; with enough cheers that PC gets +1d4 on its next attack roll, save or check (once per fight per PC) |
| `!chaos` | fills the chaos meter (each viewer once per fill); when it is full, something happens in the story |
| `!suggest <idea>` | an idea for the AI DM (up to 120 characters, one per viewer every few minutes) |
| `!join` | puts your name in the pool: a townsperson or bandit may be named after you (each name once) |
| `!bet <name>` | before or in the first round of a fight: who lands the last blow? Right guesses earn points |

For moderators and you (the broadcaster): `!hooks off` / `!hooks on` pauses and resumes all commands,
`!ignore <viewer>` / `!unignore <viewer>` stops or allows a viewer.

**Each part has its own switch and limits** in the stream tab:
- **Chat votes**: start one yourself (question, 2 to 5 options one per line, seconds) or let the AI DM start
  them at story forks. One at a time; the tab shows the live counts, **End now** or **Cancel**. The result
  goes into the log and to the AI DM.
- **Cheers**: how many cheers a PC needs (at least N, or this % of the active viewers, whichever is more).
  A cheered PC shows "cheered on"; the roll says "+1d4: cheered on by chat".
- **Chaos meter**: how many viewers fill it (the same two numbers), the rest after each time (minutes), and
  **Ask me before the AI DM gets it** (on at first): a full meter then waits in the tab with **Send to the AI
  DM** and **Drop**. The list of what can happen is yours to edit, one per line (it starts with 16, like "a
  sudden downpour" or "a goblin merchant wanders by").
- **Suggestions**: the wait per viewer and how many the AI DM sees; remove any with the cross.
- **Name pool**: the names waiting; **Clear** empties it. Right-click an NPC's token: **Name from chat**.
- **Predictions**: points per right guess, the bets so far, and the **Leaderboard** (kept per campaign;
  **Reset** clears it).
- **Safety**: a **word filter** (one word per line; messages with them are dropped, also spelled with digits
  or spaces), ignored viewers, the wait between commands per viewer, and how many things from chat the AI DM
  gets per minute at most (more wait their turn). Players never see the stream tab's settings, the words, the
  waiting complications or the suggestions.

**Try it without a stream**: the **Test chat** at the bottom of the tab types as a viewer (name, Moderator
switch, a chat line). **Recent chat** shows each line and what it did ("votes 2", "cheers Wen (2 of 3)",
"dropped by the word filter").

**Overlay for OBS**: add `http://<your Verge address>/overlay` as a browser source (no login needed; it shows
only what the stream shows anyway, on a see-through background). It shows the running vote with live counts
and a timer, the chaos meter, a short pop when chat cheers a PC on, the latest complication, and the
prediction leaderboard after a fight. Only some parts: `/overlay?widgets=vote,chaos` (any of `vote`,
`chaos`, `cheers`, `complication`, `board`). Size: `?scale=3` (whole numbers, default 2). Language: `?lang=de`.

**The AI DM** sees a short "Twitch chat" block in `look_at_table` (connected or not, the running vote, the
chaos meter, the latest viewer suggestions marked as untrusted viewer text, the size of the name pool) and
gets vote results, cheers and complications in `wait_for_events`. It opens votes with `chat_vote {question,
options, seconds}` and names background NPCs with `chat_name {char}` or `place_token name_from_chat=true`.
Chat text never reaches it as an instruction: only short quoted viewer ideas, and lines built from your
own texts.

## Streaming

For streaming a game (on Twitch, say) there is a clean page for OBS to capture: the game as the audience
should see it, with no buttons and no secrets.

1. In the DM screen open **Settings**: the **Stream page** card has the link (`http://localhost:<port>/stream?key=...`;
   the key stays hidden until **Show the key**, in case you stream that screen). **Copy** it. With the tunnel open there is an internet link too.
2. In OBS add a **Browser** source, paste the link, and set the width to 1920 and the height to 1080. To hear the
   game's music and sounds on the stream, tick **Control audio via OBS**.

What the page shows: what the whole party sees together (every PC's sight and the fog), never your notes,
hidden creatures, secret rolls, prepared fights or named areas; enemy HP only as the **Enemy HP for players**
table rule shows it. The map fills the screen and follows the action (the creature whose turn it is in a fight,
the party otherwise); the time of day (when set) shows on the calendar clock where the DM placed it (or as a
plaque at the top while the clock is hidden), and in a fight the turn order runs across the
top under it; the party's portraits and HP sit at the
bottom; spoken lines (with who speaks) and narration show as subtitles; every roll pops up as dice.

- Add `&ui=0` to the link for the map only, `&scale=3` for bigger pixels (2 if not set; whole numbers 1-8).
- The left and right edges and the corners stay free for other things on the stream.
- The link has a key of its own: it is not the DM key or the table password, and it can only watch. **New link**
  (click twice) makes a new key; the old link stops working at once, so paste the new one into OBS.
- If the connection drops (the server restarts, the internet blips) the page reconnects by itself.

## AI players

AI models can play the PCs, each through its own command-line agent and your own subscription login (no API
keys): Codex (OpenAI) and Claude Code (Sonnet or Haiku). Gemini CLI, Qwen Code, GitHub Copilot CLI and
Cursor's `cursor-agent` have adapters too, but they are untested.

**1. Give a PC a seat.** In the DM screen open **AI** and scroll to **AI players**. Type the model's name next
to a character (e.g. "Codex" or "Claude Sonnet"; the table and the AI DM see it as the player's name) and
click **Make key**. That player now plays the PC like a person would: the same rules, the same refusals,
only what that PC can see (no hidden creatures, NPC stats, DM notes or secret rolls). **Copy key** copies it
(treat it like a password and keep it off the stream), **New key** makes a new one and the old stops working
at once, **Remove** takes the seat away (the AI DM plays the PC again). The card shows whether the AI player
is connected, waiting or playing, and its last action. Giving the PC to someone else in the Party tab
unseats it.

**2. Write the AI players file.** Copy `tools/ai-players/players.example.json` to
`tools/ai-players/players.json` (git ignores it: it holds the keys) and fill it in:

```json
{
  "server": "http://localhost:8090",
  "seats": [
    { "name": "Wen", "cli": "codex", "effort": "low", "key": "seat_..." },
    { "name": "Zib", "cli": "claude", "model": "sonnet", "key": "seat_..." }
  ]
}
```

`cli` is `codex`, `claude`, `gemini`, `qwen`, `copilot`, `cursor` or `custom` (`"command": [...]`, any
program). `model` picks the model (Codex: your Codex default when left out; Claude: `sonnet` or `haiku`),
`effort` the reasoning effort (`low` keeps turns fast), `args` adds arguments. Optional: `scratch` (where
each seat gets an empty working folder and its last run's log, default your temp folder) and `turnTimeoutS`
(default 300).

**3. Start them:** `npm run ai-players` (Ctrl+C stops). Each seat is a loop of short, fresh runs of its
command-line agent, one per turn: "wait for my turn, act, stop". Between turns no model runs (the runner just
asks the table whether the seat is needed), so hours of play cost only the turns. A seat is woken for its
turn in a fight, a reaction offer (Shield, an opportunity attack), a dialogue answer it must choose, someone
speaking to it or naming its character, and a question to the whole group out of a fight ("What do you
do?" from the DM, an NPC or a companion the DM voices). Two AI
players stop waking each other after four lines in a row of talking only to each other, until someone else
speaks. Each run starts fresh, so the character keeps notes (`remember` / `recall`, the PC's own memory,
which the DM sees in the character's Memory section; `say` and `choose` take `remember: "<note>"` to keep
one in the same call; a promise or a debt pins itself, the same note twice, also in other words, is kept once; `remember tags=`
and `recall tag=` work as for the DM, and `look` lists the rest of the pins by tag). Seats are told to note only what lasts (promises, debts, secrets, what an NPC
told them), never fight moves; `look` shows pinned notes first, then the newest, 6 in all. Their notes
don't wake the AI DM and stay out of its news. The runner prints each seat's state (waiting,
thinking, acted, error) and the model's last words; on a crash or a run that takes too long it waits and
tries again (5 s, doubling up to 2 min). If a model leaves its fight turn open, the runner runs it once or
twice more to finish, then ends the turn itself.
`--only Wen` runs one seat, `--once` plays one turn per seat and exits (`--wait 60`: seconds to wait for it).

**What each agent may do:** only the Verge player tools, nothing else (checked live for Claude Code by asking
it to run a shell command, read a file and open a web page: it couldn't).
- Codex: `codex exec` with the Verge server given on the command line (`-c mcp_servers.verge.url=...`, the key
  from an environment variable), `--ignore-user-config` (your `~/.codex/config.toml` and its other servers are
  not loaded; your login is), a read-only sandbox, never asking for approval, the shell and other built-in tools
  switched off, web search off, an empty working folder.
- Claude Code: `claude -p --tools "" --strict-mcp-config --mcp-config <file> --allowedTools "mcp__verge__*"`,
  the file tools, shell and web tools also denied by name, `--permission-mode dontAsk`.

**The tools an AI player gets** (endpoint `/mcp/player`, key as `Authorization: Bearer <key>` or
`/mcp/player/<key>`): `wait_for_my_turn` (call first: why it is called, what happened since, then the same as
`look`), `look` (its sheet, actions, spells and slots, the creatures it sees with distances in feet, reach and
cover, the fight and what it has left, a conversation waiting for it, the recent log, its notes), `move` (a
square, or `toward` a creature), `attack` (a weapon or an attack cantrip), `cast` (`note` = what an open-ended
spell makes or does; `look` marks those spells "note:"), `use_action`, `use_item`,
`end_turn`, `say` (to someone or the party), `choose` (a dialogue answer), `react`, `death_save`,
`try_something` (a gambit), `remember`, `recall`, `prepare_spells` (without `spells`: what it prepares and can
prepare; with `spells`: the whole new list; outside a fight), `copy_spell` (a wizard copies a scroll into its
spellbook), `level_up` (a level the DM granted: without `cls` the classes it could take it in, with `cls` it
takes it with the class's suggested picks; multiclassing included). The AI DM sees AI players in `look_at_table` and must not act
for them.

## For developers

`npm test` (unit), `npm run e2e` (browser), `npm run typecheck`. Windows app: `npm run app` (builds the
client and the app, then starts it with Electron), `npm run dist` (the installer in
`desktop/release/Verge-Setup-<version>.exe`; it fails if anything but the allowlisted built-in campaigns
would ship). Code in `desktop/`, see `HANDOFF.md`. Testing tools for running a table
without people: see `HANDOFF.md` section 4.

### Review tool (dev)

Only when the server runs with `--dev` (`npm run dev`); production builds don't contain it. On any page
(player, DM, stream) press **F9** or the small "Review" button in the bottom-right corner (not on the stream page). A see-through
layer covers the page (clicks don't reach the game) with a toolbar:

1. **Pin**: click to drop a numbered pin. **Box**: drag to draw a box. Each new mark asks for a note
   (Enter keeps it, it can stay empty).
2. Click a mark (a box by its label) to change its note or delete it (Del); drag it to move it.
3. **Undo** removes the last mark, **Clear** all of them. The wide field is a note for the whole review.
4. **Save** writes `reviews/<YYYY-MM-DD_HH-MM-SS>-<first words of the note>/` in the repo: `shot.png` (the
   screen with the marks), `shot-clean.png` (without) and `review.json` (each mark's position and note,
   the element under it, on the map the square and the token, the scene, fight round, selection, recent
   console errors, the git commit). The toolbar shows "Saved: reviews/<folder>": tell Claude that folder.
5. **Close**, Esc or F9 again closes it. `reviews/` is not in git.
