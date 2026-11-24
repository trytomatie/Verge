# Staffs: effects still missing

Spell looks live in `client/src/map/spellfx.ts` (`SPELL_FX`). A spell without its own entry gets a generic look
from its damage type and shape (`derivedFx`), so nothing is blank, but these don't have a look of their own yet.
Checked 2026-11-24.

## Spells cast from staffs without their own look (22)

| Spell | Cast from |
|---|---|
| Cone of cold | Staff of frost, Staff of power |
| Ice storm | Staff of frost, Staff of the magi |
| Wall of ice | Staff of frost |
| Wall of fire | Staff of fire, Staff of the magi |
| Wall of force | Staff of power |
| Wall of thorns | Staff of the woodlands |
| Globe of invulnerability | Staff of power |
| Hold monster | Staff of power |
| Levitate | Staff of power |
| Ray of enfeeblement | Staff of power |
| Mass cure wounds | Staff of healing |
| Giant insect | Staff of swarming insects |
| Insect plague | Staff of swarming insects |
| Conjure elemental | Staff of the magi |
| Passwall | Staff of the magi |
| Telekinesis | Staff of the magi |
| Enlarge/reduce | Staff of the magi |
| Awaken | Staff of the woodlands |
| Barkskin | Staff of the woodlands |
| Locate animals or plants | Staff of the woodlands |
| Speak with plants | Staff of the woodlands |
| Pass without trace | Staff of the woodlands |

## Staff powers that aren't spells (no effect at all)

1. **Staff of striking**: the extra force damage when charges are spent on a hit.
2. **Staff of withering**: the extra necrotic damage on a hit.
3. **Staff of birdcalls**: the birdsong; on a 1 after the last charge it bursts into birds.
4. **Staff of flowers**: the flower sprouting; on a 1 after the last charge it turns into petals.
5. **Staff of thunder and lightning**: lightning, thunder, thunderclap, thunderbolt (none of these work as rules yet either).
6. **Staff of the python**: turning into a giant snake (text only so far).
7. **Staff of adornment**: the small object floating above its tip (text only so far).

Items 1 to 4 get a Use action in the item-charges work (branch feature/item-charges); their effects come after.
