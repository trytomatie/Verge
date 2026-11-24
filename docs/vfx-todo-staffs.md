# Staffs: effects

Spell looks live in `client/src/map/spellfx.ts` (`SPELL_FX`). Every entry below now has its own animated pixel-art
sheet, made with PixelLab's VFX artist by `tools/pixellab/fx.mjs` (one spec per effect; `make`, `change`, `pack`)
and packed into `assets/sprites/fx-staff-32/48/64/96.png`. Done 2026-11-24.

## Spells cast from staffs (22): wired

| Spell | Cast from | Sheet | How it plays |
|---|---|---|---|
| Cone of cold | Staff of frost, Staff of power | fx_cone_cold | along the cone (5 rows) + frost sparks |
| Ice storm | Staff of frost, Staff of the magi | fx_ice_storm | fills the 20 ft circle, loops 2 s |
| Wall of ice | Staff of frost | fx_wall_ice | a segment per square across the aim |
| Wall of fire | Staff of fire, Staff of the magi | fx_wall_fire | wall segments, loops 2.6 s |
| Wall of force | Staff of power | fx_wall_force | wall segments |
| Wall of thorns | Staff of the woodlands | fx_wall_thorns | wall segments |
| Globe of invulnerability | Staff of power | fx_globe | dome on the caster |
| Hold monster | Staff of power | fx_hold | on the target |
| Levitate | Staff of power | fx_levitate | on the target |
| Ray of enfeeblement | Staff of power | fx_enfeeble + fx_enfeeble_hit | ray flying to the target, then the hit |
| Mass cure wounds | Staff of healing | fx_heal_mass | on each healed creature |
| Giant insect | Staff of swarming insects | fx_summon_insect | summon puff on the target |
| Insect plague | Staff of swarming insects | fx_insect_plague | fills the 20 ft circle, loops 2.6 s |
| Conjure elemental | Staff of the magi | fx_summon_elemental | summon vortex on the target |
| Passwall | Staff of the magi | fx_passwall | at the target |
| Telekinesis | Staff of the magi | fx_telekinesis | on the target |
| Enlarge/reduce | Staff of the magi | fx_enlarge | on the target |
| Awaken | Staff of the woodlands | fx_awaken | on the target |
| Barkskin | Staff of the woodlands | fx_barkskin | on the target |
| Locate animals or plants | Staff of the woodlands | fx_locate | on the caster |
| Speak with plants | Staff of the woodlands | fx_speak_plants | on the caster, on the ground |
| Pass without trace | Staff of the woodlands | fx_pass_trace | on the caster |

## Staff powers that aren't spells

Wired (server/rules/items.ts and item-powers.ts send an `fx` event; the stage plays the sheet on the token, `GROUND_FX`
in stage.ts stands flowers and thunder on the ground): striking and withering on the creature hit when charges are
spent, birdcalls and flowers on the user, birds burst and petals when the staff breaks; thunder on each creature
struck by the staff of thunder and lightning (its Lightning / Thunder hit, Lightning Strike's line, Thunderclap's
60 ft), python on the snake when it appears, adornment once on the user. All seven are wired. (`STAFF_FX` in
spellfx.ts lists them all.)

1. **Staff of striking**: `staff_striking` (force burst on the creature hit).
2. **Staff of withering**: `staff_withering` (necrotic burst on the creature hit).
3. **Staff of birdcalls**: `staff_birdcalls` (notes above the tip, 48 px) and `staff_birds_burst` (bursts into birds).
4. **Staff of flowers**: `staff_flowers` (a flower sprouts, ground-anchored, 48 px) and `staff_petals` (turns to petals).
5. **Staff of thunder and lightning**: `staff_thunder` (a bolt from above with a ring; ground-anchored), on each
   creature struck; Lightning Strike also draws the `lightning bolt` line.
6. **Staff of the python**: `staff_python` (a green transformation puff with a snake forming), on the snake's token.
7. **Staff of adornment**: `staff_adornment` (a small gem bobbing above the tip, 32 px, loops), played once on the user.

Weaker sheets to redo with `fx.mjs change` if they bother anyone: barkskin (reads as a bark ring), staff_withering
(still small), staff_birdcalls (the notes are thin squiggles), ice storm (sparse hail, helped by the seven copies).
