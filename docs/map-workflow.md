# Map workflow

How every Verge map is made (decided 2026-11-26). A map picture is always **empty**: walls, houses, floor,
doorways, ground. Doors, furniture and clutter are never painted in; they are **map objects** from the shared
object catalog, placed on the map afterwards, one square each, with collision, HP and so on. The walls and houses
get an exact **overlay** (a creature behind a wall is hidden by it) and exact **collision**, both from the layout.

The old PixelLab tile-kit route is in `map-workflow-pixellab.md` (set aside).

**From inside Verge (paint packs):** the AI DM does steps 1, 2 and 6 itself. It writes the layout and calls
`map_blockout`; the server draws the empty blockout and keeps it with a style sample (a 512 px crop of a scene's
map) and the step 3 prompt (`server/mappack.ts`). The DM's **Scenes** tab lists it in its **Maps to paint** sub-tab: copy
the blockout, the style sample and the prompt into a fresh ChatGPT chat, then paste or pick the painting. Verge
fits it to the blockout's frame, cuts the overlay (step 4) and builds the scene: walls, doors and every object from
the catalog (step 5 only when a kind is missing: the result names it). The command line steps below stay for
campaign seeds and new catalog objects.

## 1. Layout

A text file, one character per 5 ft square (24 x 16 at 64 px per square = 1536 x 1024, ChatGPT's landscape size,
so its picture needs no rescaling):

| char | what | char | what |
|---|---|---|---|
| `#` | stone wall (0.6 squares thick) | `.` | floor |
| `H` | house (roof + front, one square tall) | `=` | mud street |
| `B` | timber house | `,` | grass |
| `d` | house front with an entrance | `~` | water |
| `D` | door (an object) | `s` | stairs down |

Objects (each becomes a catalog object): `b` bed, `c` crate, `t` table, `o` barrel, `m` market stall, `w` well,
`k` cart, `n` notice board, `p` guard post, `a` sack, `j` jars, `u` bush, `f` flower box, `y` hay bale, `e` bench,
`l` lantern post, `g` woodpile.

More (the full list is at the top of `tools/blockout.mjs`): `C` rock / cliff, `G` furnace; ground `r` rubble,
`x` darkness, `_` rails, `-` planks, `i` sand; low structures painted into the map `F` fountain, `R` counter (they
block movement and give half cover, not sight); turned objects `E` bench, `T` table, `K` cart; ruins, mine and
keep objects (`q v h z`, `M U O S P Q`, `A L`). `--outside <char>` says what lies past the map's edge (`x` for
interiors and caves, so no grass strips show).

Keep objects out of the square right in front of (north of) a house or the lodging house: the roof overhang hides
it there.

## 2. Blockout

    node tools/blockout.mjs layout.txt out/map           # full blockout (with objects): for object templates
    node tools/blockout.mjs layout.txt out/map-empty --empty

Writes `<out>.png` (simple 3D boxes in the maps' tilted top-down view: a box's top is raised by its height, its
front face shows below), `<out>-mask.png` (walls and houses as seen, white) and `<out>.json` (`walls`: every square
a wall or house stands on = collision; `doors`; `objects` with their boxes). Walls are drawn 0.6 squares thick on
the south side of their square: ChatGPT's own proportions, it keeps them; full-square walls it repaints thinner.

## 3. Paint the empty map (ChatGPT, one image)

A **fresh chat**, the empty blockout plus a **small style sample** (a crop of an existing map, never a whole map:
ChatGPT copies a whole map's layout). The prompt, in short:

> Use image generation. Image 1 is a blockout of an empty battle map in a top-down 3/4 view, 1536x1024, on a 64 px
> grid. [what each colour is: light grey = top of stone walls, striped grey = front face, red = tiled roofs, ...]
> Image 2 is only a small style sample: copy its pixel-art style, palette and detail, not its layout. Strict rule:
> do not change any silhouette: every wall, roof and house front covers exactly the pixels of its block in image 1,
> at the same position, depth and height; do not add, move or resize anything. Same framing and size. The rooms /
> streets stay empty: no furniture, doors, objects, people or plants; only flat ground detail.

Check: draw the mask's outline over the picture (see `tools/map-over.mjs`); it should sit on the painted walls.
If ChatGPT returned another size or drifted: `node tools/map-over.mjs align <blockout.png> <painting.png> <out.png>`.

## 4. Overlay

    node tools/map-over.mjs cut painting.png out/map-empty-mask.png over.png

The map's own pixels where the mask is white. The stage draws it in square-wide pieces sorted with the tokens by
the wall's base line (`client/src/map/overpieces.ts`): behind a wall = hidden, in front = drawn over it.

## 5. Objects: the catalog

`assets/objects/catalog.json` + one picture per object, shared by every campaign. Each entry: `id`, `name`, `kind`
(the layout's name for it), `set` (a look: `keep`, `town`), `file`, `px`, and its rules: `block` (`full`: blocks
movement and sight; `low`: blocks movement, half cover, no sight block; none: walk past), `movable`, `hp` + `ac`
(breakable), `door`.

    node tools/object-catalog.mjs list
    node tools/object-catalog.mjs add <picture.png> --id crate --kind crate --set town --block low --movable --hp 10 --ac 15

New objects: a template of the kinds a map needs, painted by ChatGPT in the map's style (one image):

    node tools/sprite-sheet.mjs template out/map.png out/map.json out/tpl [--only kind,kind]

Fresh chat, the template + the painted map: "Image 1 is a sprite template on flat magenta: [the objects, row by
row]. Paint each object as a pixel-art sprite in the exact style of image 2, about as big as its block. Keep
everything else flat pure magenta #FF00FF: no ground, no shadows. Same 1536x1024 frame."

    node tools/sprite-sheet.mjs cut painted.png out/tpl.json out/sprites name

keeps each painted shape (doors stretch to fill their wall slot), then `object-catalog.mjs add` each picture.

## 6. The scene

Upload the map and the overlay (`/c/maps/...`), then:

    node tools/object-catalog.mjs scene out/map.json --name "Alterna" --map /c/maps/alterna.png --over /c/maps/alterna-over.png --set town > cmds.txt
    node tools/bot.ts --dm < cmds.txt

`sceneAdd` with the map, overlay, grid and walls (collision), the doors (`Scene.doors`), and every object as a
`placeToken { prop }` from the catalog. In Git Bash put `MSYS_NO_PATHCONV=1` in front of a command that has a
`/c/...` argument, or it becomes a Windows path.

## On the table

A map object is a marker token with `Token.prop` (picture, catalog id, rules), exactly one square. Full and low
objects join the walls in `blockingWalls()` (movement, sight) and low ones `lowCells()` (half cover, no sight
block) in `shared/collision.ts`, so moving or removing one changes collision at once. A door object shows only
while its `Scene.doors` door is closed. The DM drags objects like tokens, or places them from the **Objects** tab
(drag onto the map); the AI DM has `list_objects` and `place_object`. Players click through objects; a right-click
on one opens its menu: **Push** / **Pull** for `movable` ones (the `shove` action: next to it, the squares free; in
a fight 5 ft of movement) and the weapon attacks for ones with `hp` (d20 + the weapon's bonus against its AC; at 0
HP it breaks and leaves the map, a broken door stays open).

Objects need no AC: a weapon always hits one. An object with HP shows an HP bar (in a fight or once damaged). A
catalog object can have a `side` picture (turned 90 degrees, blockout `E`/`T`/`K`); the DM turns a placed one with
**Turn** in its menu. A `container` (crate, barrel) holds loot: players next to it open it like a loot pile, it
stays when emptied, and `loot_pile` / lootPile on its square fills it. An object with `use` is an event marker (a
ladder, a hatch): the player's **Use** goes to the DM as a gambit. Catalog flags: `--container`, `--use "..."`,
`object-catalog.mjs side <id> <picture>`.

shortcut: objects take plain weapon attacks only (no spells, throws or area damage yet); monsters don't push or
break objects.
