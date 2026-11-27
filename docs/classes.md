# Classes

The 12 PHB classes and the artificer, levels 1-20, with multiclassing. Each class lives in its own files, so one person (or agent) per
class can work without touching anyone else's lines.

## Who owns what

| Class | Data + texts | Behaviour | Tests |
|---|---|---|---|
| `<id>` | `shared/classes/<id>.ts` | `server/rules/classes/<id>.ts` | `tests/classes/<id>.test.ts` |

`<id>` is one of `barbarian bard cleric druid fighter monk paladin ranger rogue sorcerer warlock wizard artificer`
(the 12 PHB classes, then the Artificer from Tasha's Cauldron of Everything).

Shared, owned by the foundation (change only when a class truly needs it, and say so in the commit):
`shared/classes/types.ts` (the contract), `shared/classes/common.ts` (slot tables, fighting styles,
terrains, proficiency labels), `shared/classes/index.ts` (registry, `FEATURES`, `maxHpAt`, migration),
`server/rules/classes.ts` (hook types and dispatch), `tests/classes/helper.ts`.
Spells (`SpellDef`s, `shared/spells/`) and which spells a class may learn (`classSpells(list, maxLevel)`)
belong to the spells work; a class refers to its list by id (`spellcasting.list`, = the class id;
Eldritch Knight and Arcane Trickster use `'wizard'`). Slots: `statsOf(c).slotsMax` comes from the class
tables (`common.slotsFor`), the spell engine spends them; Pact Magic slots come back on a short rest in
`server/rules/classes/warlock.ts` `rest`.

## The data: `ClassDef` (shared/classes/types.ts)

- core: `hitDie`, `primary`, `saves`, `armor` / `weapons` / `tools` (label keys `prof.<x>`), `skills`
  (`count` + `from`), `equipment` (rows of options; one option = fixed).
- `spellcasting`: `ability`, `kind` (`full` / `half` / `third` / `pact` / `artificer` = half rounded up, slots from `common.slotsFor`),
  `list`, `cantrips(level)`, `known(level)` (wizard: spellbook size) or `prepared(level, mod)`, `ritual`.
  Subclasses may bring their own (`eldritch-knight`, `arcane-trickster`), and `spells` (domain / oath
  spells by class level, always prepared) or `expanded` (patron spells added to the list).
- `features`: `{ id, name, level, cost?, target?, ally?, max?, rest?, passive?, text?, choices? }`.
  - `cost` set = it gets a bar entry (`feat:<id>`); no `cost` = sheet only (Danger Sense, Expertise).
  - `peace: '<refusal key>'`: only outside a fight (rituals, Infuse Item, Know Your Enemy); greyed on the bar during
    one with that reason (the feature's `use` still refuses it). tests/classes/bqa-fuzz.test.ts uses every enabled entry once.
  - `max(level, c)` + `rest` (`short` / `long`): uses, counted in `Character.resources[id]`; a short
    rest clears every `rest: 'short'` feature, a long rest clears all resources.
  - `choices: { count, options, key }`: what the level-up screen offers; the pick is saved in
    `Sheet.choices[<feature id>]` (string, or string[] when count > 1); option labels are `<key>.<option>`.
    More picks later = another feature with the same `key` (`metamagic-10`, `maneuvers-7`): options picked through
    one of them, before or in the same level-up, are neither offered nor accepted (`create.ts pickedBefore`).
  - `choices.grants` (`skill` / `expertise` / `skill+expertise`): what a pick does to `Sheet.profs` in character
    creation and level-up (`shared/create.ts`). Unset: skill picks of an `expertise*` feature give expertise, other
    skill picks proficiency. Set it where that guess is wrong (Blessings of Knowledge: `skill+expertise`).
    Picks with key `sp` are spell keys and go into `Sheet.spells`; when all options are from the class's own
    list (wizard Cantrips / Spellbook) they replace that many of the spell step's picks.
  - ids are unique across all classes (`fighting-style`, `fighting-style-paladin`); tests check.
  - `granted(c)`: the feature is had whatever the class, level and subclass (`featuresOf`): a feat's pick brings
    it (Martial Adept's maneuvers, Eldritch Adept's invocation). Feat picks are read with `featPicks(sheet, feat,
    choice)` (common.ts); the class readers add them to their own (`stylesOf`, `maneuversOf`, `metaKnown`,
    `hasInvocation`), with Martial Adept's die (`supLeft`, `supDieOf`: d6 without Battle Master) and Metamagic
    Adept's 2 sorcery points (`pointsMax`).
- `subclassLevel`, `subclasses: { id, name, features, spells?, expanded?, spellcasting? }`.
- derived stats shared by the sheet, bar and engine: `ac(c, ac)`, `speed(c, ft)`, `dcAbility`
  (monk: Ki DC), `unarmedDie(level)` (Martial Arts). `acOf` / `speedOf` in `shared/spells.ts` apply them.
- `innate(sh)`: spells the class casts without a slot, `{ per, spells }[]` (`per` uses a long rest, 0 = at will, cast
  at the spell's level): `innateOf` / `innateSpells` (shared/spells.ts) ask it, so the bar, `castSpell` and the AI
  treat them like a creature's innate spells, even when the spell is also in `Sheet.spells` (warlock: Mystic Arcanum,
  at-will invocations). A `sp` pick above the class's slot levels isn't a known-spell pick (`spellPickKind`).
- `en` / `de`: every text of the class. Keys: `cls.<id>`, `sub.<subId>`, `hb.<featureId>` (name),
  `hb.<featureId>.text` (bar tooltip), option labels, and the class's own log lines / refusals /
  `why.<reason>` / `extra.<label>`. They are spread into `shared/i18n/en.ts` / `de.ts`; never add class
  keys there. tests/i18n.test.ts checks both languages have the same keys and every key used exists.
  These files may import only types, `./common.ts` and `../i18n/msg.ts` (import cycle otherwise).

## The sheet (shared/types.ts `Sheet`)

`classId`, `level`, `subclass`, `choices`, `profs` (`skills`, `expertise`, `armor`, `weapons`, `tools`),
`hitDiceUsed`, `spells` (known / spellbook), `prepared` (unset = all of `spells`), plus the old fields.
Skill and save totals stay stored in `skills` / `saves` (whoever builds or levels a sheet writes them).
`statsOf(c)` gives `cls`, `sub`, `level`, `prof`, `castAb`, `spellDc`, `spellAtk`, `slotsMax`.
`maxHpAt(cls, level, conMod)`: max HP with the fixed average. Old sheets (only the `cls` text, like the
ported campaign PCs) get `classId`, `subclass`, `choices`, `profs` from `migrateSheet` when a campaign
loads (`server/store.ts migrate`).

## Multiclassing

- **Data:** `Sheet.classes` = every class with its level and subclass, only when there are two or more; `classId` /
  `subclass` mirror the first, `level` is the total, `cls` reads "Fighter 5 (Champion) / Wizard 3"
  (`setClasses` / `classText` in shared/classes/index.ts keep them in step; `migrateSheet` reads old multiclass texts
  and fixes a `classes` list out of step). Single-class sheets are unchanged.
- **Reading levels:** `classLevels(sh)`, `levelIn(sh, cls)` (0 = not that class), `classLevel(sh, cls)` (the class level, else
  the character level: a feature named on an NPC sheet or brought by a feat), `hasSubclass(sh, sub)` (common.ts); in
  server modules `clsLevel(c, cls)` and `levelOf(c, cls)` (shared/hotbar.ts, NPC cls text included). `statsOf(c).level`
  is the character level (proficiency, cantrip tiers); never use it for a class feature. `featuresOf` checks each
  class at its own level; feature `max(level)` / `text(level)` get the class level.
- **Slots:** `multiSlots` / `sheetSlots` (common.ts, PHB p. 164): full + half paladin/ranger (down) + a third of Eldritch
  Knight / Arcane Trickster (down) + half artificer (up) on the full table; one spellcasting class alone keeps its own
  table. shortcut: Pact Magic slots join the pool at their level; the warlock short rest gives back up to that many
  slots of that level.
- **Casting ability:** `statsOf(c, spell)`: the class whose list (or subclass spells) has the spell, else the best of the
  character's casting abilities (`castsAs`). Known / prepared counts are per class (`spellPlan` at the class level).
- **Hooks of every class:** `acOf` (Unarmored Defense: each takes the better AC, they don't stack), `speedOf` (Fast and
  Unarmored Movement add up), `rangeOf`, `innate`, the Martial Arts die. `attacks` already takes the highest (Extra
  Attack doesn't stack).
- **Level-up:** `LevelInput.cls` (+ `multiSkills`, `multiTools`); `levelClasses(sh)` lists own classes and the others
  with the missing prerequisites (`MULTI_REQ`, 13s); a new class brings `MULTI_PROFS` (no saves), the average of its hit
  die. `pickedBefore` looks at every class (a Fighting Style isn't picked twice). Hit dice: one pool per die size
  (`hitDiceOf(...).pools`, biggest spent first). Prepare window: `prepOffer(sh, cls)`, `prepClasses`, one tab per class.
- **Channel Divinity** (cleric + paladin): one pool, the higher count.
- MCP: `grant_level cls=`, `prepare_spells cls=`; AI players `level_up cls=`. Tests: tests/classes/multiclass.test.ts.

## Behaviour: hooks (server/rules/classes.ts)

A class module exports any of these as `function` declarations (not `const`: import cycle):

| Hook | Called | Use it for |
|---|---|---|
| `use(ctx, c, me, f, targets, opts)` | a `feat:<id>` bar entry of this class is used | active features: Rage, Second Wind, Wild Shape, Channel Divinity |
| `attack(x)` | before an attack roll | `x.adv(±1, why)`, `x.bonus += '+1d4'`, `x.critOn = 19` (Improved Critical) |
| `hit(x)` | an attack hit, before damage | `x.extra('+2', 'rage')`: Sneak Attack, Divine Smite, Hunter's Prey; `x.reroll = 2` (Great Weapon Fighting) |
| `rolled(x)` | an attack was rolled, hit or miss not decided | change `x.total` / `x.ac`: Bardic Inspiration, Cutting Words, Combat Inspiration, Precision Attack |
| `attacked(x)` | the attack is decided and logged, damage not applied yet | lower `x.out.damage`, riders, reactions to a miss: Parry, Riposte, maneuver saves |
| `roll(x)` | before a save or check (`kind 'init'`: initiative) | `x.adv`, `x.bonus`: Danger Sense, Jack of All Trades, Rage (STR); `x.against` = the conditions a failed save brings (spell saves; `saveRoll(ctx, c, ab, against)`): Countercharm; `x.min` = checks: a lower natural d20 counts as this (Reliable Talent) |
| `attacks(c)` | a weapon attack with the action | weapon attacks per Attack action (Extra Attack: 2; the highest wins). The first spends the action, the rest count down in `Economy.attacks` and stay usable on the bar. Engine-played creatures without a Multiattack trait use it too (monster.ts `multiattackOf`) |
| `damaged(x)` | damage about to be taken | return the new amount: Rage resistance, Relentless-style "drop to 1"; `x.spell` = spell damage (`Hit.spell`: a cast, a lasting effect's tick, a hit held for a reaction): Aura of Warding |
| `saved(x)` | a save failed against a DC the caller passed (`saveRoll(ctx, c, ab, against, dc)`: spell saves, repeat saves, concentration, every class module's own saves with a known DC) | return the new total; `x.again()` rolls the same save once more: Indomitable; `x.nat()` = the natural die (Bountiful Luck). Pass the DC wherever you know it |
| `saveDamage(x)` | a spell's damage after the target's save (`x.saved`, `x.half`, `x.rolled`) | return the new amount: Evasion (rogue, monk) |
| `turnStart` / `turnEnd(ctx, c)` | each creature's turn | effects that end or tick |
| `rest(ctx, c, kind)` | after a short / long rest | resources the engine doesn't restore (Pact slots) |
| `casting(x)` | a spell is about to be cast (before the slot) | refuse, or set `x.sp` to a changed copy for this cast (Metamagic; `x.meta` = the `use` action's `meta`) |
| `entry(ctx, c, e, a)` | a bar entry is about to be used | change its cost / range for this use (Quickened, Distant) |
| `cast(x)` | a spell was cast (`x.slot`, `x.killed`) | Arcane Ward, Grim Harvest |
| `spare(x)` | saves against the caster's own spell | `x.spare(id, unharmed)`: Sculpt Spells |
| `keepFocus(ctx, c, key)` | damage would ask for a concentration save on spell `key` | return true to keep concentrating without the save: Focused Conjuration |
| (resistance) | inside `damaged` | halve with `resist(x)` (classes.ts), not `Math.floor(x.amount / 2)`: it skips damage another module already halved or the sheet resists (resistances don't stack) |
| `immune(c, cond, ctx?)` | `addCond` is about to put a condition on a creature (core.ts) | return true and it doesn't land (logged when the caller passed a ctx): Mindless Rage, Nature's Ward, Purity of Body, Divine Health, Auras of Courage / Devotion (`ctx` to look at the scene; unset when the caller has none). Stat-block `condImmune` is checked there too |

**Reactions** use the same mechanism as the spells (Shield, Hellish Rebuke): `Character.ask`, shown to
the player as a "Use it?" prompt and answered with the `react` action. From any hook (e.g. `damaged`,
`attack`), call `offerReaction(ctx, c, '<feature id>', attacker)` (classes.ts); a yes runs your `use`
with the attacker as the target and spends the reaction. Feats' reaction entries (`FEAT_ACTIONS`: Sentinel,
Mage Slayer, Defensive Duelist, Second Chance) go the same way to `server/rules/feats.ts` `use`. Only ask PCs whose player is online; decide for
NPCs and AI-played PCs in the hook. A `feat:` entry with cost `'reaction'` can also be used from the bar
on others' turns.

Every hook runs for every creature (PCs, NPCs, monsters): check first that it's yours, with
`hasFeature(c, '<feature id>')` (class + level + subclass, or the feature named on an NPC sheet) or a
condition you set. Read picks from `c.sheet.choices`. Helpers: `spendUse` (classes.ts); `target`,
`liveTarget`, `tooFar`, `common`, `weaponAttack`, `isRefusal` (combat.ts); `heal`, `damage`, `addCond(c, cond, ctx?)`
(pass the ctx when you have it, and check its result: false = immune), `dropConds`, `has`, `rollEv`, `checkRoll`, `saveRoll`, `allyNextTo`, `stamp` (core.ts). Refuse with
`refuse(key, params)`; the table rolls everything back. Pass the ctx to `addCond` whenever the condition lands
on another creature (immunities, auras). Conditions that last only a fight go in
`FIGHT_CONDS` (core.ts) - ask the foundation, or clear them yourself in `rest`.

## Between fights: the class window and level-up swaps

- **Prepare spells** (`shared/prepare.ts` `prepOffer` / `validatePrepare` / `applyPrepare`, handler `prepareSpells`
  in `server/rules/classui.ts`, window `client/src/player/ClassWindow.tsx`, MCP `prepare_spells` for the AI DM and
  AI players): any class whose `spellcasting.prepared` gives a count at its level. Spellbook classes (`known` +
  `prepared`: the wizard) pick from the book into `Sheet.prepared`; the others from the class list (+ subclass
  `expanded`) up to their highest slot level, written as the leveled class spells in `Sheet.spells` (others on the
  sheet are kept, `Sheet.prepared` is dropped). `alwaysPrepared` spells are locked and not counted. Outside a fight
  only; `settings.prepRest`: players once per long rest (`resources._prepped`, a long rest clears it).
- **Copy into spellbook** (`copyOffer` / `canCopy` / `copyCost`, handler `copySpell`, MCP `copy_spell`): a wizard
  spell of a level with slots, from a spell scroll in the bag (used up), 50 gp + 2 h a level, half for the school's
  Savant (`<school>-savant`, subclass id = school name). The DM side may pass `free` (no scroll, no gold).
- **Replace a known spell on a level-up** (`LevelInput.swap {from, to}`, `swappable(sheet, plan)` in shared/create.ts):
  known casters (`known` without `prepared`): bard, ranger, sorcerer, warlock, Eldritch Knight, Arcane Trickster.
  Feature picks (Pact of the Tome, Mystic Arcanum), DM grants and racial spells can't be swapped.
- **Slot recovery menus** (`recoveryPicks` in common.ts): Arcane Recovery (after a short rest) and Natural Recovery
  offer the slot combinations within the budget as `picks`; the pick comes as `item` "2,1".

## Adding a feature

1. Data: the feature in `shared/classes/<id>.ts` (`feat(id, name, level, {...})`), its `hb.<id>` (and
   `hb.<id>.text`) in both `en` and `de` of the same file.
2. Behaviour: a `case` in your module's `use`, or a passive hook.
3. Test it in `tests/classes/<id>.test.ts`, then tick it in the checklist below.

## Testing

```ts
import { fight } from './helper.ts';
const { use, q, hero, foe, table } = fight('barbarian', 3, { subclass: 'berserker', choices: { ... } });
use('feat:rage');                       // as the player, on the hero's turn
q.push(10, 4);                          // the next dice: d20 = 10, then 4
use('w:0', [foe.token]);                // attack the kobold next to the hero
```

`fight()` puts the hero (16 in the primary ability, 14 CON, HP from the hit die) at 1,1, Zib (an ally) at
1,2 and a kobold (30 HP, AC 12) at 2,1, and starts the fight with the hero's turn (`noFight` to skip).
`heroSheet(cls, level, opts)` builds just the sheet. Run `npm test` and `npm run typecheck`.

## Checklist (levels 1-20)

Status: `-` listed only, `impl` implemented, `tested` implemented and tested. Shared limits for now: no
equipped-armor tracking (Unarmored Defense / Movement must guess from the sheet). Levels 13-20 are tested in
`tests/classes/<id>-20.test.ts` (with a 1 -> 20 level-up per subclass); spells of levels 7-9: tests/spells-789.test.ts.

### Barbarian
- [tested] Rage (bonus damage on STR melee, B/P/S resistance, STR advantage, 1 minute, fades without
  attack/damage, ends when knocked out or used again, ends concentration, refused in heavy armor) -
  [tested] Unarmored Defense (armor guessed from inventory) - [tested] Reckless Attack (STR melee, before
  the first attack) - [tested] Danger Sense (all DEX saves while not blinded/deafened/incapacitated)
- Berserker: [tested] Frenzy (free right after raging; Frenzied Strike bonus attack on later turns;
  exhaustion when the rage ends, also after a fight; exhaustion 1/2/3/5/6 effects; long rest -1)
- Totem Warrior: [tested] Spirit Seeker (ritual bar entries, out of combat, logged for the DM),
  [tested] Totem Spirit (pick: bear resists all but psychic / eagle bonus Dash (opportunity attacks: no
  engine OAs yet) / wolf advantage for allies' melee next to you)
- [tested] no spells while raging (racial / feat spells refused in `casting`, greyed on the bar; a magic item's spell still works) - Limits: exhaustion 4 (half max HP) not applied
- Levels 4-12 (`tests/classes/barbarian-12.test.ts`, incl. 1 -> 12 level-ups per path): [tested] Extra Attack (5,
  `attacks` hook) - [tested] Fast Movement (+10 ft in `speed`, not in heavy armor) - [tested] Feral Instinct
  (initiative advantage; raging ends `surprised`) - [tested] Brutal Critical (bar info; extra weapon dice rolled
  apart on a melee crit) - [tested] Relentless Rage (bar info; CON save DC 10 +5 per try at 0 HP while raging,
  reset by a rest). Berserker: [tested] Mindless Rage (`immune` to charmed / frightened while raging;
  either one is shed when the rage starts), [tested] Intimidating Presence (30 ft, WIS save, kept up with the action,
  saved = immune until a long rest, ends past 60 ft; no line-of-sight check). Totem Warrior: [tested] Aspect of
  the Beast (pick; bear: advantage on plain STR checks; eagle / wolf narrated), [tested] Spirit Walker
  (Commune with Nature ritual entry, out of combat, DM answers)
- Levels 13-20 (`tests/classes/barbarian-20.test.ts`): [tested] Brutal Critical 2 / 3 dice (13 / 17) - rage +4 (16), 6 rages (17), unlimited (20) - [tested] Persistent Rage (15; no fading, ends only when knocked out or ended) - [tested] Indomitable Might (18; `RollInfo.min`: a STR check totals at least the score) - [tested] Primal Champion (20; +4 STR / CON up to 24 on the sheet through `ClassFeature.gain`, max HP raised for every level). Berserker: [tested] Retaliation (14; reaction on a hit from within 5 ft, online players asked, others strike at once). Totem Warrior: [tested] Totemic Attunement (14, pick `attunement`; bear: foes next to the raging barbarian get disadvantage against others, not creatures that can't be frightened; wolf: Wolf Knockdown bonus action after a raging melee hit, Large or smaller prone; eagle flight DM-ruled)

### Bard
- [tested] Bardic Inspiration (60 ft; BG3-style: added by itself to an attack that misses by no more than the
  die, else to the next save/check; Font of Inspiration at 5) - [tested] Jack of All Trades (initiative too)
  - [tested] Song of Rest (once per creature that spends a hit die on the short rest: server/rules/hitdice.ts) - [tested] Expertise (pick)
  - [tested] spellcasting (CHA, known spells, full slots)
- Lore: [tested] Bonus Proficiencies (pick 3), [tested] Cutting Words (readied from the bar on a creature: off its
  next attack roll or check; NPC / AI bards by themselves when it turns a hit into a miss).
  Valor: [tested] Bonus Proficiencies (`profs`), [tested] Combat Inspiration (weapon damage, or AC as a reaction)
- Engine hooks the bard added: `rolled` (an attack's number before hit/miss), roll kind `'init'` (`initRoll`)
- Levels 4-12 (`tests/classes/bard-12.test.ts`): inspiration d8 / d10 and Song of Rest d8 (text and rolls follow the
  level), cantrips 3 / 4, slots to 6th level, ASIs (shared). [tested] Font of Inspiration (sheet line; uses back on a
  short rest), [tested] Countercharm (action; condition on the bard to the end of its next turn; friends within 30 ft
  get advantage on saves whose failure brings charmed / frightened, through `RollInfo.against`; out of a fight it
  lasts to the next rest; ending an existing charm is for the DM), [tested] Expertise 10 (pick 2),
  [tested] Magical Secrets (2 picks of any class's spells up to 5th level or cantrips, key `sp`; they come on top,
  so the spells-known table leaves out its +2 at 10). Lore: [tested] Additional Magical Secrets (2 picks up to 3rd
  level, on top). Valor: [tested] Extra Attack (`attacks` hook, engine-wide: `Economy.attacks`)
- Levels 13-20 (`tests/classes/bard-20.test.ts`): [tested] Song of Rest d10 / d12, Bardic Inspiration d12 - [tested] Magical Secrets 14 / 18 (`magical-secrets-14` / `-18`, any class up to 7th / 9th level, on top of the spells known) - [tested] Superior Inspiration (20: initiative with no inspiration left gives one back). Lore: [tested] Peerless Skill (14: free toggle, the next ability check gets the die and spends the use). Valor: [tested] Battle Magic (14: bonus-action weapon attack after a spell cast with the action this turn)

### Cleric
- [tested] Channel Divinity (one pool, short rest; every option counts it) - [tested] Turn Undead (WIS save,
  turned undead flee on their turn, damage ends it) - [tested] domain spells always prepared (`alwaysPrepared`),
  prepared count + options (`preparation(c)` in the module) - [tested] bonus proficiencies (`SubclassDef.profs`)
- Knowledge: [tested] Blessings of Knowledge (pick; checks topped up to expertise), [tested] Knowledge of the Ages (narrated)
- Life: [tested] Disciple of Life (spell code), [tested] Preserve Life (5 x level, even split, half max cap)
- Light: [tested] Light cantrip, [tested] Warding Flare (goes off by itself), [tested] Radiance of the Dawn
- Nature: [tested] Acolyte of Nature (skill + druid cantrip picks), [tested] Charm Animals and Plants
- Tempest: [tested] Wrath of the Storm (asks online players), [tested] Destructive Wrath (whole turn; the spell from the log)
- Trickery: [tested] Blessing of the Trickster, [tested] Invoke Duplicity (marker token, move as a bonus action;
  no concentration link, spells not cast from it)
- War: [tested] War Priest (after a weapon attack), [tested] Guided Strike (primed: +10 to the next attack this turn)
- Levels 4-12 (`tests/classes/cleric-12.test.ts`, incl. 1 -> 12 level-ups per domain): [tested] Destroy Undead (failed
  Turn Undead save + stat block CR <= 1/2 / 1 / 2 destroys; no CR known: only turned) - [tested] Divine Intervention
  (d100 <= level, `item` = the plea, the DM decides the miracle; the 7 days after a success aren't tracked) -
  [tested] domain spells 5/7/9 (4th/5th level keys show once shared/spells has them) - slots to 6th, 2 Channel
  Divinity uses at 6. Divine Strike (8, per domain id `divine-strike-<domain>`, once a turn): [tested] Life radiant,
  Trickery poison, Tempest thunder as their own damage roll (`attacked`; lost when the hit waits for a Shield answer),
  War in the weapon's type, Nature cold / fire / lightning, whichever the target resists least.
  Knowledge: [tested] Read Thoughts (WIS save, condition `read-thoughts` 1 min; the DM supplies the thoughts),
  [tested] Read Thoughts: Suggestion (ends it; charmed without a save until hurt or a long rest; the DM plays it),
  [tested] Potent Spellcasting (`casting` hook: WIS onto cleric cantrip dice, Toll the Dead's wounded dice too).
  Life: [tested] Blessed Healer (`casting` remembers whether someone else is healed, `cast` heals 2 + slot).
  Light: [tested] Improved Flare (an ally attacked by a foe within 30 ft of you; by itself like Warding Flare, no sight check).
  Nature: [tested] Dampen Elements (by itself, with the reaction, not on a type already resisted).
  Tempest: [tested] Thunderbolt Strike (10 ft push after lightning from a spell, Wrath of the Storm or a strike; not with DM calcs).
  Trickery: [tested] Cloak of Shadows (id `cloak-of-shadows-trickery`; invisible to the end of the next turn, an attack
  or a spell). War: [tested] War God's Blessing (players ready it from the bar, a free toggle; NPC / AI clerics use it
  by themselves; +10 when an ally's attack within 30 ft misses by 10 or less: reaction + Channel Divinity)
- Levels 13-20 (`tests/classes/cleric-20.test.ts`): [tested] Destroy Undead CR 3 / 4 (14 / 17) - [tested] Divine Strike 2d8 (14) - [tested] 3 Channel Divinity uses (18) - [tested] Divine Intervention Improvement (20: always succeeds, d100 still logged) - [tested] one Channel Divinity pool with a paladin (multiclassing). Knowledge: Visions of the Past (sheet, DM-ruled). Life: [tested] Supreme Healing (`casting`: healing dice and upcast dice at their max; not item casts). Light: [tested] Corona of Light (action, 1 minute or until used again; foes within 60 ft: disadvantage on saves against fire / radiant spells). Nature: Master of Nature (sheet, DM-ruled). Tempest: Stormborn (sheet: fly speed outdoors, DM-ruled). Trickery: [tested] Improved Duplicity (4 doubles around the aimed square, moved together, any one gives advantage). War: [tested] Avatar of Battle (B/P/S resistance against damage that isn't from a spell, `resist()`; magic weapons not told apart)

### Druid
- [tested] Druidic (narrated) - [tested] prepared spells, rituals - [tested] Wild Shape (`BEASTS`, 13 SRD forms; CR / swim / fly
  limits; sheet swapped via `Character.form`, revert at 0 HP with overflow; Revert Form; Beast Multiattack; Pack
  Tactics, prone and poison bites; no beast sprites yet, no duration in hours, form picked by `item` or the favourite pick)
- Land: [tested] Bonus Cantrip (pick), [tested] Natural Recovery, [tested] Circle Spells (pick terrain, `pickSpells` -> `alwaysPrepared`).
  Moon: [tested] Combat Wild Shape (bonus action, shared uses; mending with a slot), [tested] Circle Forms (CR 1)
- Levels 4-12 (`tests/classes/druid-12.test.ts`): [tested] Wild Shape Improvement 4 / 8 (sheet lines; CR 1/2 + swim, CR 1 + fly),
  cantrips 3 / 4, slots to 6th level, ASIs (shared). Land: [tested] circle spells at 5 / 7 / 9 (`CIRCLE_SPELLS`; 4th-5th
  level keys come from the spells work), [tested] Land's Stride (advantage on saves vs `PLANT_SPELLS`: the cast's own
  saves through `casting`/`cast` keyed by ctx, repeats through the lasting effect; the bar button logs "unhindered" for
  the DM: no difficult terrain on the map yet), [tested] Nature's Ward (poison damage 0; `immune` to poisoned / diseased;
  the button ends charmed / frightened, DM checks the source).
  Moon: [tested] Circle Forms CR 2-4 (6 new SRD beasts: polar bear, saber-toothed tiger, rhinoceros, giant scorpion,
  ankylosaurus, elephant; `rider` attacks), Primal Strike (description only: the engine doesn't tell magical attacks
  apart), [tested] Elemental Wild Shape (`ELEMENTALS`, two uses, bonus action; the form's resist / immune / vulnerable
  on the sheet, counted in the 0-HP check; Whirlwind, Earth Glide, Fire Form, Whelm are for the DM)
- Levels 13-20 (`tests/classes/druid-20.test.ts`): Timeless Body (sheet) - [tested] Beast Spells (18: spells kept in Wild Shape, spells with M refused; before 18 innate spells are refused in beast shape too) - [tested] Archdruid (20: no Wild Shape / Elemental uses spent; V and S dropped so Silence can't stop the spell, M allowed in beast shape; costly components not told apart). Land: [tested] Nature's Sanctuary (14: a beast or plant whose attack would hit saves WIS or misses; a success makes it immune until a long rest; a natural 20 still hits). Moon: [tested] Thousand Forms (14: Alter Self at will through `innate`)

### Fighter
- [tested] Fighting Style (pick): Archery, Defense (armour guessed from the inventory; "included" on the
  sheet = already in AC), Dueling, Great Weapon Fighting, Protection (shield; used by itself), Two-Weapon
  Fighting (off-hand `Attack.hand`) - [tested] Second Wind - [tested] Action Surge
- Champion: [tested] Improved Critical. Battle Master: [tested] Combat Superiority (dice, pick 3 of 16) and
  all 16 maneuvers, each its own bar entry (`when`): on-hit ones + Precision ready the next attack (die
  spent on the hit / the miss), Parry and Riposte asked like Shield, [tested] Student of War (pick).
  Eldritch Knight: [tested] spellcasting (abj/evo `schools`), [tested] Weapon Bond (can't be disarmed, summon)
- Levels 4-12 (`tests/classes/fighter-12.test.ts`, incl. 1 -> 12 level-ups per archetype): [tested] Extra Attack (5: 2,
  11: 3, `attacks` hook) - [tested] Indomitable (9; a failed save with a known DC is rerolled by itself through the
  `saved` hook, long rest; the class modules pass their DCs too: Stunning Strike, Turn Undead, Hypnotic Gaze...).
  Champion: [tested] Improved Critical (19-20), [tested] Remarkable Athlete (7; +half proficiency rounded up on STR /
  DEX / CON checks without proficiency and initiative; the longer running jump is text), [tested] Additional Fighting
  Style (10, pick; the first style isn't offered again, both apply). Battle Master: [tested] Know Your Enemy (7; out of
  a fight, bar menu of the 21 pairs, `item` 'str+ac'; a narrator log line says equal / superior / inferior, no
  numbers; a creature without a class has 0 levels), [tested] two more maneuvers at 7 and 10 (`maneuvers-7` / `-10`,
  `maneuversOf` merges), [tested] Improved Combat Superiority (d10). Eldritch Knight: [tested] War Magic (7; bonus
  action after a cantrip with an action cast time this turn, `_cantripAt`; a weapon that reaches, else one with the
  range; the bar range follows the longest weapon), [tested] Eldritch Strike (10; a weapon hit marks `eldritch-struck`
  to the end of the knight's next turn: disadvantage on the next save against its spell, as cast or as a repeat save
  of a spell it holds), [tested] slots 4 / 3 and 8 spells known at 12
- Levels 13-20 (`tests/classes/fighter-20.test.ts`): [tested] Indomitable 2 / 3 uses (13 / 17) - [tested] Action Surge 2 uses (17), once a turn - [tested] Extra Attack (3) (20; four attacks). Champion: [tested] Superior Critical (15; 18-20), [tested] Survivor (18; turn start at half HP or less and above 0: 5 + CON). Battle Master: [tested] two more maneuvers (15, `maneuvers-15`), [tested] Relentless (15, `relentless-bm`; initiative with no dice: one back), [tested] Improved Combat Superiority d12 (18). Eldritch Knight: [tested] Arcane Charge (15; free entry right after Action Surge, teleport up to 30 ft to a free visible square, once per surge), [tested] Improved War Magic (18; War Magic after any action spell)

### Monk
- [tested] Unarmored Defense - [tested] Martial Arts (bonus unarmed strike after attacking, die, DEX for
  monk weapons; the bonus strike and the die need no armor or shield) - [tested] Ki (pool on the bar, short rest): Flurry of Blows, Patient Defense, Step of the
  Wind (Dash / Disengage) - [tested] Unarmored Movement - [tested] Deflect Missiles (taken by itself;
  catch at 0, throw back for 1 ki: the player is asked)
- Open Hand: [tested] Open Hand Technique (Flurry: Topple / Push / Addle). Shadow: [tested] Shadow Arts
  (2 ki spells, minor illusion). Four Elements: [tested] Disciple of the Elements (pick), Elemental
  Attunement, all seven level-3 disciplines (Shape the Flowing River narrated; Fangs' reach only for
  Martial Arts / Flurry; no push from thunderwave / gust of wind yet)
- Levels 4-12 (`tests/classes/monk-12.test.ts`, incl. 1 -> 12 level-ups per tradition): [tested] Slow Fall
  (reaction, logs 5 x level less for the DM: no falling in the engine) - [tested] Extra Attack (`attacks`) -
  [tested] Stunning Strike (free toggle `stunning strike`; the next melee weapon hit pays 1 ki, CON save, stunned
  until the end of the monk's next turn via `resources._stun:<id>`; a fight ending doesn't clear it, a rest does)
  - Ki-Empowered Strikes (text: no magical-damage flag) - [tested] Evasion (`evasion-monk`, the rogue's
  `saveDamage`) - [tested] Stillness of Mind - Unarmored Movement on walls / water (text) - [tested] Purity of Body
  (poison damage 0; `immune` to poisoned / diseased)
- Open Hand: [tested] Wholeness of Body, [tested] Tranquility (condition after a long rest; a hostile attack roll
  asks a WIS save vs the ki DC, a failure misses; a natural 20 and non-attack spells ignore it; ends on attacking or
  casting). Shadow: [tested] Shadow Step (dark/dim to dark/dim within 60 ft by `lightLevels`, teleport,
  advantage on the next melee attack this turn), [tested] Cloak of Shadows (`invisible` in the dark; ends on an
  attack, a spell or a turn ending in bright light). Four Elements: [tested] discipline picks `elemental-discipline-6`
  / `-11` (key `discipline`, already known ones not offered), Clench of the North Wind, Gong of the Summit, Flames of
  the Phoenix, Mist Stance, Ride the Wind; [tested] extra ki: the bar's ki menu (`picks`, sent as `item`) up to
  `kiCap` (3 at 5, 4 at 9) raises the spell level, or +1d10 per ki for Fist of Unbroken Air / Water Whip.
  `ClassFeature.picks` may return undefined (no menu while only the base cost fits)
- Levels 13-20 (`tests/classes/monk-20.test.ts`): Martial Arts d10 (17), Unarmored Movement +25 / +30 (14 / 18) - Tongue of the Sun and Moon (13, sheet) - [tested] Diamond Soul (14; all saves on the sheet through `gain`; a failed save with a known DC rerolled for 1 ki via `saved`, a bar switch turns it off) - Timeless Body (15, sheet) - [tested] Empty Body (18; 4 ki, invisible + resistance to all but force for 10 rounds; Astral Projection 8 ki out of a fight, DM-ruled) - [tested] Perfect Self (20; 4 ki back at initiative with none). Open Hand: [tested] Quivering Palm (17; free toggle, 3 ki on the next unarmed hit; End action: CON save or 0 HP, else 10d10 necrotic; the mark is lost on a long rest). Shadow: [tested] Opportunist (17; reaction when a creature within 5 ft is hit by someone else). Four Elements: [tested] discipline pick at 17, Breath of Winter (cone of cold 6 ki), Eternal Mountain Defense (stoneskin 5 ki, self), River of Hungry Flame (wall of fire 5 ki), Wave of Rolling Earth (wall of stone 6 ki; the wall's shape is DM-ruled)

### Paladin
- [tested] Divine Sense (counts in the log, names for the DM only) - [tested] Lay on Hands (`item`: HP to spend
  or 'cure' = 5 for a poison/disease; not undead/constructs) - [tested] Fighting Style (Defense, Dueling, Great
  Weapon Fighting as the average reroll gain, Protection taken by itself with a shield) - [tested] Spellcasting
  (half, CHA, prepared CHA + half level) - [tested] Divine Smite (free toggle, `item` = slot level; next melee
  weapon hit; dice in the weapon's type) - [tested] Divine Health (`immune` to diseased) - [tested] Channel Divinity (one pool per
  short rest, every option shows it)
- [tested] oath spells always prepared (`alwaysPrepared`). Devotion: [tested] Sacred Weapon, [tested] Turn the
  Unholy. Ancients: [tested] Nature's Wrath, [tested] Turn the Faithless. Vengeance: [tested] Abjure Enemy
  (speed not enforced), [tested] Vow of Enmity. Turned creatures' fleeing is up to the monster AI / DM
- Levels 4-12 (`tests/classes/paladin-12.test.ts`): [tested] Extra Attack (5, `attacks` hook) - [tested] Aura of
  Protection (6: +best CHA, min +1, to saves of the same side within 10 ft of a conscious paladin) - [tested] Aura
  of Courage (10) / Aura of Devotion (Devotion 7): frightened / charmed can't land in the aura (`immune`; without
  a ctx only the paladin's own); a creature that walks in with it loses it at the next turn start / end) - [tested]
  Improved Divine Smite (11, in the weapon's damage type) - [tested] Aura of Warding (Ancients 7: spell damage halved,
  `DamageInfo.spell`, incl. lasting effects at turn start (Spirit Guardians) and hits held for a reaction) - [tested] Relentless Avenger (Vengeance 7:
  logged after an opportunity hit, the DM moves the token) - [tested] oath spells at 5 and 9, slots up to 3rd level
  (4th-level paladin spells come at 13)
- Levels 13-20 (`tests/classes/paladin-20.test.ts`): [tested] Cleansing Touch (14) - [tested] Aura Improvements (18, auras 30 ft) - [tested] oath spells 13 / 17 - [tested] Channel Divinity pool shared with cleric levels. Devotion: [tested] Purity of Spirit (15), [tested] Holy Nimbus (20; bright light narrated). Ancients: [tested] Undying Sentinel (15; no aging is text), [tested] Elder Champion (20). Vengeance: [tested] Soul of Vengeance (15), [tested] Avenging Angel (20)

### Ranger
- [tested] Favored Enemy (pick; advantage on Survival/INT checks while one is on the scene) - [tested] Natural Explorer
  (pick; narrated) - [tested] Fighting Style (Archery, Defense, Dueling, Two-Weapon via `Attack.hand === 'off'`) -
  [tested] spellcasting (half, WIS, known table) - [tested] Primeval Awareness (slot spent, types in a secret DM log)
- Hunter: [tested] Hunter's Prey: Colossus Slayer, Giant Killer (reaction), Horde Breaker (bar entry, pick the creature).
  Beast Master: [tested] Ranger's Companion (own token `<ranger id>-companion`, played by the ranger's player, out of
  the initiative order; bar: call, Command: Attack/Dash/Disengage/Dodge/Help, Companion: Move; long rest heals it)
- Levels 4-12 (`tests/classes/ranger-12.test.ts`, incl. 1 -> 12 level-ups per archetype): [tested] Extra Attack (5,
  `attacks` hook) - [tested] Favored Enemy (2nd) (6, own pick `favored-enemy-2`, counts for the advantage) - Natural
  Explorer 2nd / 3rd terrain (6 / 10, picks, narrated) - [tested] Land's Stride (8: advantage on saves against the
  druid's `PLANT_SPELLS`, first save and repeats; terrain and thorns narrated) - [tested] Hide in Plain Sight (10:
  out of a fight, condition `camouflaged`, +10 Stealth until the ranger moves, attacks or casts) - spells: slots to
  3rd level at 9, known 7 at 11 (4th-level ranger spells come at 13)
- Hunter: [tested] Defensive Tactics (7, pick: Escape the Horde = disadvantage on `opportunity` attacks, Multiattack
  Defense = +4 AC in `rolled` after a hit this turn, Steel Will = `RollInfo.against` 'frightened'), [tested] Multiattack
  (11, pick; `when`-gated bar entries Volley = every hostile creature within 10 ft of a square in range, Whirlwind
  Attack = every hostile creature in reach; one roll each, allies spared, no ammunition).
  Beast Master: [tested] Exceptional Training (7: Training: Dash/Disengage/Dodge/Help as bonus actions, refused after
  the companion attacked this turn and blocking its attack after; "magical attacks" text only), [tested] Bestial Fury
  (11: Command: Attack makes two attacks, the second at the same creature if it still stands)
- Levels 13-20 (`tests/classes/ranger-20.test.ts`, also with Favored Foe): [tested] Favored Foe (TCE, a Favored Enemy option at 1; free toggle, the next hit marks with concentration for 1 minute, first hit each turn +1d4 / 1d6 at 6 / 1d8 at 14, proficiency uses per long rest; the AI marks by itself; no favored enemies at 6 / 14 then) - [tested] Vanish (14, Hide as a bonus action; untrackable is text) - [tested] Favored Enemy (3rd) (14) - [tested] Feral Senses (18, no disadvantage for unseen targets; sensing the invisible is text) - [tested] Foe Slayer (20, +WIS once a turn to the roll or the damage against favored enemies / the Favored Foe mark). Hunter: [tested] Superior Hunter's Defense (15, pick: Evasion / Uncanny Dodge reuse the rogue's, Stand Against the Tide by itself). Beast Master: Share Spells (15, logged, DM-ruled)

### Rogue
- [tested] Expertise (pick of 2 incl. thieves' tools; totals live in the sheet, `toolsBonus` for tools) -
  [tested] Sneak Attack (once a turn, none out of a fight limit; adv, or ally + no disadvantage; crit doubles) -
  [tested] Thieves' Cant (narrated) - [tested] Cunning Action
- Thief: [tested] Fast Hands (bonus: Sleight of Hand, thieves' tools, Use an Object = logged for the DM),
  [tested] Second-Story Work (narrated: no climbing/jumping in the engine).
  Assassin: [tested] Bonus Proficiencies (sheet text), [tested] Assassinate (adv by round-1 initiative order;
  condition `surprised`, set by the DM, makes hits crit via `AttackInfo.critHit` and ends after the creature's
  first turn; the engine doesn't yet stop surprised creatures acting).
  Arcane Trickster: [tested] spellcasting (`schools` enc/ill, `anySchool`, `always: mage hand` for the
  level-up screen), [tested] Mage Hand Legerdemain (bonus action, needs the cantrip, Sleight of Hand roll)
- Levels 4-12 (`tests/classes/rogue-12.test.ts`, incl. 1 -> 12 level-ups per archetype): [tested] Sneak Attack
  scaling (6d6 at 12) - [tested] Uncanny Dodge (5; reaction on a hit by an attacker it sees: the AI halves at
  once, a player is asked like Parry and gets half back) - [tested] Expertise 6 (`expertise-rogue`, 2 more) -
  [tested] Evasion (7; `saveDamage` hook, spell saves only) - [tested] Reliable Talent (11; proficient checks
  and thieves' tools, `RollInfo.min`). Thief: [tested] Supreme Sneak (9; Stealth advantage after moving at most
  half speed, always out of a fight). Assassin: [tested] Infiltration Expertise (9; description + a free bar
  entry that logs it for the DM). Arcane Trickster: [tested] Magical Ambush (9; casting while `hidden`: saves of
  that cast at disadvantage), [tested] slots/known/cantrips by the third-caster tables (2nd-level spells at 12).
  Limits: "hidden" is one condition, not per creature; Evasion doesn't cover monster abilities outside spells
- Levels 13-20 (`tests/classes/rogue-20.test.ts`): [tested] Sneak Attack 10d6 (19) - Blindsense (sheet, the DM tells) - [tested] Slippery Mind (15, `roll` hook adds proficiency to WIS saves) - [tested] Elusive (18, `AttackInfo.noAdv`: only disadvantage counts while not incapacitated) - [tested] Stroke of Luck (20, free toggle, short rest: the next miss hits / the next check counts as 20; the AI by itself on a miss). Thief: [tested] Use Magic Device (13, `ignoresItemLimits`: attunement and scrolls), [tested] Thief's Reflexes (17, a second order entry at initiative - 10 in round 1). Assassin: Impostor (13, DM-ruled), [tested] Death Strike (17, CON save or double damage on a surprised creature). Arcane Trickster: [tested] Versatile Trickster (13, bonus action, needs Mage Hand, advantage this turn), Spell Thief (17, DM-ruled)

### Sorcerer
- [tested] Spellcasting (CHA, spells known) - [tested] Font of Magic (sorcery points = level; bar: make a slot,
  bonus action, `picks` = slot levels) - [tested] Flexible Casting (slot -> points, free, capped at the max)
- [tested] Metamagic (pick 2): Careful, Distant, Empowered, Extended, Heightened, Quickened, Subtle, Twinned
- Draconic: [tested] Dragon Ancestor (pick; Draconic language and dragon CHA checks are text only),
  [tested] Draconic Resilience (`SubclassDef.hpPerLevel` in `maxHpAt`, AC 13 + DEX unless the inventory names armour).
  Wild Magic: [tested] Wild Magic Surge (d20 after 1st+ spells, d100 table `surge.1-50`; ~20 entries automated,
  the rest narrated), [tested] Tides of Chaos (next 1st+ spell always surges and brings it back)
- [tested] **UI for Metamagic** (`client/src/player/meta.ts`, bar.tsx cast popover, also for cantrips): toggles for
  every known option from `metaOptions` (greyed: not for this spell / not enough points), one option plus
  `empowered`, sent as `meta` with `use`; Twinned aims two picks, Distant doubles the aim range, Twinned greys
  out slot levels where it stops fitting. Shortcut: a spell greyed out because the action is spent can't be
  opened for Quickened yet. Server: hooks `entry`
  (cost / range of the bar entry) and `casting` (checks, pays, a changed SpellDef for the cast) in classes.ts.
- Levels 4-12 (`tests/classes/sorcerer-12.test.ts`): [tested] slots to 6th level, cantrips / spells known from the
  tables (4th-6th level spells come from the spells data by `classes`), Font of Magic up to 5th-level slots;
  [tested] third Metamagic option at 10 (own feature `metamagic-10`; known options aren't offered or accepted: `pickedBefore`).
  Draconic 6: [tested] Elemental Affinity (ancestor-type damage spells get `mod` = +CHA in `casting`; free bar
  entry right after such a spell, before your next turn: 1 point, resistance to the type for an hour / until a rest).
  Wild Magic 6: [tested] Bend Luck (reaction from the bar, 2 points: +1d4 for an ally / -1d4 for a foe on its next
  attack, check or save this turn; NPC / AI wild sorcerers turn a foe's hit on a friend into a miss by themselves).
  Limits: Bend Luck is readied before the roll, not after it; Elemental Affinity adds CHA to every ray.
- Levels 13-20 (`tests/classes/sorcerer-20.test.ts`): [tested] slots to 9th, 15 known at 17 - [tested] fourth Metamagic option (`metamagic-17`) - [tested] Sorcerous Restoration (4 points back after a short rest). Draconic: [tested] Dragon Wings (bonus action toggle, not in armor; flying is a speed note only), [tested] Draconic Presence (5 points, awe or fear, concentration; hostile creatures starting their turn within 60 ft save WIS or are charmed / frightened; a success gives a day's immunity). Wild Magic: [tested] Controlled Chaos (two d100 rolls; shortcut: the engine keeps the one that doesn't hurt the sorcerer), [tested] Spell Bombardment (once a turn: a damage die that rolls its maximum adds one more die)

### Warlock
- [tested] Pact Magic (1 / 2 slots, 2nd level at 3, back on a short rest) - [tested] Eldritch Invocations (pick 2 of 15;
  features gated by `when`): Agonizing Blast, Repelling Blast (push), Eldritch Spear (`spellRange`), Armor of Shadows,
  Fiendish Vigor, Beguiling Influence (check bonus), Thief of Five Fates (Bane) automated; Beast Speech, Eldritch Sight,
  Mask of Many Faces, Misty Visions, Gaze of Two Minds narrated; Devil's Sight, Eyes of the Rune Keeper, Book of Ancient
  Secrets (pick 2 rituals) sheet only - [tested] Pact Boon: Chain (familiar form pick; casts Find Familiar as a ritual, a real token, special forms via `familiarSummon`), Blade (pact
  weapon of a picked form), Tome (pick 3 cantrips; the picks still have to reach `Sheet.spells`)
- Archfey: [tested] Fey Presence (10-ft cube, `item` "charm" else frightened). Fiend: [tested] Dark One's Blessing (kills on
  your own turn). Great Old One: [tested] Awakened Mind (free, opens Talk). Expanded spells: data done
- Levels 4-12 (`tests/classes/warlock-12.test.ts`, incl. 1 -> 12 level-ups per patron): [tested] pact slots to 3 x 5th
  level (`slotsFor`) - [tested] one more invocation at 5 / 7 / 9 / 12 (`eldritch-invocations-<L>`, options by level via
  `invocationsAt`, earlier picks not offered again: `pickedBefore`) - [tested] slot invocations once per long rest with a
  pact slot (`SLOT_INVOCATIONS`: Mire the Mind / Slow, Sign of Ill Omen / Bestow Curse, Bewitching Whispers / Compulsion,
  Dreadful Word / Confusion, Sculptor of Flesh / Polymorph, Minions of Chaos / Conjure Elemental) - [tested] at-will spell
  invocations as `innate` (Ascendant Step, Otherworldly Leap, Whispers of the Grave; self-only not enforced) - [tested]
  One with Shadows (invisible; light not checked; ends on attack, spell, or moving/acting on a later turn) - [tested]
  Thirsting Blade (`attacks` = 2, any weapon) - [tested] Lifedrinker (+CHA, in the weapon's damage type) - Voice of the
  Chain Master narrated - [tested] Mystic Arcanum 6th (pick `sp`, once per long rest, no slot, via `innate`)
- Archfey: [tested] Misty Escape (after damage: an online player is asked, NPCs/AI below half HP vanish by themselves;
  teleport to the chosen or farthest free square within 60 ft, invisible until the next turn starts), [tested] Beguiling
  Defenses (`spare`: charm spells fail on the warlock; the reaction, taken by itself, charms the caster for a minute on a
  failed WIS save; non-spell charms not covered). Fiend: [tested] Dark One's Own Luck (primed from the bar: +1d10 on the
  next check or save, not after seeing the roll), [tested] Fiendish Resilience (bar pick outside a fight, kept in
  `Sheet.choices`; halved before stat-block resistances; magic/silver weapons not told apart). Great Old One: [tested]
  Entropic Ward (by itself like Warding Flare; a miss marks `mark:entropic-ward:<token>` for advantage until the end of
  the warlock's next turn), [tested] Thought Shield (psychic halved and dealt back to the creature whose turn it is;
  mind-reading immunity narrated). Expanded spells of levels 3-5 for every patron
- Levels 13-20 (`tests/classes/warlock-20.test.ts`): [tested] pact slots stay 5th level (4 at 17) - [tested] Mystic Arcanum 7th / 8th / 9th (13 / 15 / 17; options from `classSpells` by level; innate once per long rest) - [tested] invocation picks at 15 and 18 - [tested] Master of Myriad Forms / Shroud of Shadow / Visions of Distant Realms (at will) - [tested] Chains of Carceri (Pact of the Chain; Hold Monster on celestials, fiends, elementals, once per creature per long rest) - Witch Sight (sheet, DM-ruled) - [tested] Eldritch Master (once per long rest out of a fight: pact slots back; multiclassed: the pact-level slots only). Archfey: [tested] Dark Delirium (60 ft, WIS save, charmed or frightened 1 minute, damage ends it; the misty realm is narrated). Fiend: [tested] Hurl Through Hell (readied; the next hit banishes the target until the end of your next turn, then 10d10 psychic unless a fiend). Great Old One: [tested] Create Thrall (an incapacitated humanoid next to you is charmed; Remove Curse and telepathy DM-ruled)

### Wizard
- [tested] Cantrips + Spellbook picks (6 at 1, 2 a level; `spellbookOf(sheet)` for the UI) - [tested] prepared
  spells (`Sheet.prepared`: unprepared ones leave the bar) - [tested] Ritual Casting from the book, unprepared -
  [tested] Arcane Recovery (after a short rest; `item` '1,1' picks slots from the bar menu; the AI's wizards recover by
  themselves) - [tested] Prepare spells window (from the book) - [tested] copying spells from scrolls into the book
- Savants: [tested] sheet text (narrated). Abjuration: [tested] Arcane Ward. Conjuration: [tested] Minor
  Conjuration (inventory item, vanishes). Divination: [tested] Portent (button + ask at each turn start, no
  reaction). Enchantment: [tested] Hypnotic Gaze. Evocation: [tested] Sculpt Spells (allies picked by
  themselves). Illusion: [tested] Improved Minor Illusion. Necromancy: [tested] Grim Harvest. Transmutation:
  [tested] Minor Alchemy (narrated)
- Levels 4-12 (`tests/classes/wizard-12.test.ts`, incl. 1 -> 12 level-ups per school): [tested] two book spells a
  level up to 6th-level spells (`spellbook-<L>`), slots / cantrips from the tables. Abjuration: [tested] Projected
  Ward (6; ally within 30 ft, the ward soaks; online: asked after the hit, a yes heals it back), [tested] Improved
  Abjuration (10; the Dispel Magic check now runs the class `roll` hooks; Counterspell itself is narrated).
  Conjuration: [tested] Benign Transposition (6; `at` square, teleport or swap with a Medium ally; back after a
  conjuration spell), [tested] Focused Conjuration (10; `keepFocus` hook). Divination: [tested] Expert Divination
  (6; a ritual spends no slot, gives nothing), [tested] The Third Eye (10; pick: darkvision via a sheet line, see
  invisibility within 10 ft cancels the hidden-target / unseen advantage; ethereal / languages narrated; until a
  rest). Enchantment: [tested] Instinctive Charm (6; on a hit within 30 ft: WIS save, a failure makes it miss and
  the attacker rolls again at the closest other creature; immune after a success), [tested] Split Enchantment (10;
  single-target enchantment save/buff spells take two picks). Evocation: [tested] Potent Cantrip (6), [tested]
  Empowered Evocation (10; `mod` on single-roll damage spells, not per dart/ray). Illusion: [tested] Malleable
  Illusions (6; logged for the DM), [tested] Illusory Self (10; a hit misses, short rest). Necromancy: [tested]
  Undead Thralls (6; Animate Dead always prepared, the bonuses logged for the DM), [tested] Inured to Undeath (10;
  necrotic halved, the max-HP part is text). Transmutation: [tested] Transmuter's Stone (6; out of a fight, self or
  an ally next to you; speed / darkvision change the holder's sheet, CON saves and resistances via hooks; changing
  the benefit with a transmutation spell is text), [tested] Shapechanger (10; the druid's `BEASTS` up to CR 1 via
  `shapeInto` / `revert`, End Shapechange entry; Polymorph always prepared).
  Limits: Projected Ward / Illusory Self / Instinctive Charm are decided after the hit (like Parry); a ranged
  attack's diversion reaches 60 ft; the Shapechanger form has no concentration link; Arcane Recovery stays capped
  at 5th level (PHB)
- Levels 13-20 (`tests/classes/wizard-20.test.ts`): [tested] two book spells a level to 20 (7th-9th level spells), slots to 9th - [tested] Spell Mastery (bar pick out of a fight, a 1st- and a 2nd-level book spell at will; shortcut: no upcast with a slot) - [tested] Signature Spells (bar pick, two 3rd-level book spells, always prepared, once each per short rest without a slot) - [tested] multiclassed: the book holds only wizard-list spells. Abjuration: [tested] Spell Resistance. Conjuration: [tested] Durable Summons (30 temp HP). Divination: [tested] Greater Portent (3 dice). Enchantment: Alter Memories (sheet, DM-ruled). Evocation: [tested] Overchannel (1st-5th level damage spell at maximum; later uses cost (n+1)d12 per level). Illusion: Illusory Reality (sheet, DM-ruled). Necromancy: [tested] Command Undead (CHA save, a failed undead changes side; the hourly save at INT 12+ is DM-ruled). Transmutation: [tested] Master Transmuter (Panacea automated; the other three options DM-ruled)

### Artificer (TCE)
- Core: d8, INT, CON/INT saves, light/medium armor and shields, simple weapons (no firearms in the catalog), thieves'
  and tinker's tools plus one artisan's tools; equipment mapped to the catalog. [tested] Spellcasting: slot kind
  `artificer` (half caster rounded up, slots from level 1), prepared INT + half level, cantrips 2 / 3 at 10, rituals,
  its list as its own table (`shared/spells/artificer.ts`, `classSpells('artificer')`; the spell rows keep the PHB
  letters for the audits). XGE/SCAG/TCE spells of the list aren't in the data yet (Booming Blade, Frostbite,
  Absorb Elements, Catapult, Tasha's Caustic Brew, Pyrotechnics, Flame Arrows, Summon Construct, Warding Wind...).
- [tested] Magical Tinkering (logged) - [tested] Infusions (picks `infusions` / `-6` / `-10`, key `infusion`; known
  4/6/8, infused 2/3/4) and Infuse Item (bar menu infusion x item, out of a fight; the item line is renamed:
  Enhanced Weapon / Defense, Repeating Shot, Returning Weapon, Radiant Weapon, Repulsion Shield give the +1 (+2 at 10)
  through the item rules; Resistant Armor (`damaged`), Mind Sharpener (concentration saves: `roll` + `saved`, 4 charges),
  Enhanced Arcane Focus (spell attacks), Helm of Awareness (initiative advantage) as hooks on the name; Replicate Magic
  Item adds the catalog item; Homunculus Servant is an owned construct; Boots of the Winding Path, Spell-Refueling Ring,
  returning / repeating / radiant / repulsion riders, attunement of infused items are text) - [tested] The Right Tool
  for the Job (adds the tools) - Tool Expertise (text: tool checks aren't in the engine) - [tested] Flash of Genius
  (readied on a creature within 30 ft, or by itself on a failed save it turns into a success) - [tested] Magic Item
  Adept (`attuneMax`; crafting text) - [tested] Spell-Storing Item (a list spell not prepared becomes a class innate
  spell, INT uses per long rest)
- Alchemist: [tested] Experimental Elixir (catalog potions `experimental-elixir-*`, random after a long rest, the old
  ones go; an action + slot for a chosen one; healing counts INT as +3, flight / transformation for the DM),
  [tested] Alchemical Savant (`casting`: `mod` on acid / fire / necrotic / poison spells, +INT healing in `cast`),
  [tested] Restorative Reagents (Lesser Restoration innate; elixir temp HP text).
  Armorer: [tested] Arcane Armor (bar action, `choices['arcane-armor']`; no STR requirement via `speed`, the model's
  weapon as an attack line), [tested] Armor Model pick (switch on the bar), [tested] Thunder Gauntlets (mark:
  disadvantage against others), [tested] Defensive Field, [tested] Lightning Launcher (+1d6 once a turn), [tested]
  Powered Steps, Dampening Field (Stealth advantage), [tested] Extra Attack, Armor Modifications (+2 infused items).
  Artillerist: [tested] Eldritch Cannon (owned token without a turn; free once per long rest, else a slot), [tested]
  Flamethrower (15 ft cone from the cannon), Force Ballista (the cannon's attack, 5 ft push), [tested] Protector,
  [tested] Arcane Firearm (+1d8 on an attack spell's first hit / a leveled save spell; no focus needed), [tested]
  Explosive Cannon (+1d8, Detonate). Battle Smith: [tested] Battle Ready (INT for magic weapons), [tested] Steel
  Defender (owned, acts after the artificer, Repair by name on its sheet, Deflect Attack by itself; a new one after
  it died: free once per long rest, else a slot), [tested] Extra Attack, [tested] Arcane Jolt (readied toggle; the
  heal option is not in).
- Limits: the defender acts fully on its turn (TCE: it Dodges unless commanded); the cannon doesn't move; companions
  have no sprites.
- Levels 13-20 (`tests/classes/artificer-20.test.ts`): [tested] infusions at 14 / 18 (10 / 12 known, 5 / 6 infused) - [tested] Magic Item Savant (attune 5, class / race / spell requirements ignored via `ignoresItemLimits`) - [tested] Magic Item Master (attune 6) - [tested] Soul of Artifice (+1 to saves per attuned item; at 0 HP the oldest infusion ends and you stay at 1 HP, without asking). Alchemist: [tested] Chemical Mastery (acid / poison resistance, immune to poisoned, Greater Restoration and Heal once per long rest). Armorer: [tested] Perfected Armor (Guardian pull + attack; Infiltrator glow: advantage and +1d6 lightning). Artillerist: [tested] Fortified Position (a second cannon, one bonus action fires both, half cover within 10 ft). Battle Smith: [tested] Improved Defender (Arcane Jolt 4d6, defender AC 17, Deflect Attack 1d4 + INT force)
