# Map workflow (PixelLab building kits)

**Status (2026-11-24): not the way maps are made.** Verge's maps are painted pictures (ChatGPT) for every scene.
This workflow was tested and set aside: cave kits worked, flat ground (towns, outdoors) did not (repeated tiles read
as a grid, tile edges show seams). The engine parts stay and work with any map: the overlay picture drawn above the
tokens (`Scene.map.over`), fine-grid collision, and the kit editor.

Tiled maps in the look of a PixelLab room: walls, wall tops, floor at any size and shape, characters partly
hidden behind the rock edge, collision traced from the art. Scripts in `tools/pixellab/`; the token is in
`%USERPROFILE%\.pixellab-token` (never in the repo, never printed).

## 1. A kit per look

Make one room in the look you want (`POST /v2/rooms`, `theme`: one line, e.g. "A goblin cave hideout ...";
20 generations, about 4 minutes). Its building kit is free: `GET /v2/rooms/{id}/kit.zip`, unzipped into a folder
(`<name>-tileset15.png` + `.json`: a cliff Wang set of 25 tiles, 32 px: floor, wall face, rock top with its
stone rim). One kit makes any number of maps. A new room with `style_room_id` takes an earlier room's walls, so a
building's kits match.

A cheaper kit: a generated cliff tileset (`POST /v2/create-tileset`, `transition_size: 1.0`, lower / upper /
transition descriptions, optional 16 px reference tiles cut from a kit): `mode: 'standard'` with 16 px tiles costs
1 generation (pro mode at 32 px: 15). Save the answer of `GET /v2/tilesets/{id}` as JSON and import that file the
same way (step 2); build its maps with `--scale 2` for 32 px per square. Tested: the layout and collision work; the
first try's wall face came out floor-brown, a stronger transition description is the next thing to try.

## 2. Import it into the campaign

`node tools/pixellab/kit.mjs <unzipped kit> <saves>/<campaign>/kits [id]` writes `<id>/sheet.png`, `kit.json`
and two traced masks the size of the sheet:

- `collision.png`: solid pixels (walls and sight): the wall face, the dark rock top inside the rim, and the rim
  over a wall face (or sight would slip along the strip between rock top and face). The rim next to floor is
  walkable;
- `over.png`: what is drawn over characters standing there: the rock tops and rims, traced along the black
  outline (dirt and shadow stay out).

Importing again keeps edited masks (`--retrace` traces them anew).

## 3. Edit the masks in Verge

DM screen, **scenes** tab, **Tile kits**: the kit's sheet with its tiles, **Collision** (red) or **Covers
characters** (blue). Left button paints, right button erases, middle button drags the view, Shift-click paints a
straight line from the last stroke (a preview shows while Shift is held); brush 1 / 2 / 4 / 8 px (a reticle shows its size) or
**Fill** (the area of similar colour around the clicked pixel, inside its tile; **Tolerance** 0-100); zoom -/+,
Undo (also Ctrl+Z), Save (closes the window; a toast says how many scenes followed). The tool, brush size, tolerance
and layer are kept for next time. Saving rebuilds every scene built from the kit (`Scene.kit`): its walls from the
collision, its overlay from "covers characters" (hand-made wall changes on those scenes are replaced). Maps built
afterwards use the saved masks too.

On the map: the DM tool **Tile collision** (walls group; only on a scene built from a kit) outlines the 5 ft square
under the pointer; a click opens the same editor on a 5 x 5 piece of the map around that square (the clicked one
in gold). Each stroke or fill lands on the kit tile under it, so every copy of the tile, in every map from the kit,
follows.

## 4. Layout and build

A text file, one character per tile corner: `#` rock, `.` floor. Wall steps must be at least 2 squares (the kit
has no tile for a face that steps every square): sketch it small and pass `--double`, which doubles every
character both ways.

`node tools/pixellab/map.mjs <saves>/<campaign>/kits/<id> <layout.txt> <out prefix> [--double] [--scale N]` writes
`<out>.png` (32 px per 5 ft square), `<out>-over.png` (the kit's overlay pixels, transparent elsewhere) and
`<out>.json` (`{ grid, walls, kit }` for a fine scene: 1 ft cells of 6.4 px; a cell is a wall when half its pixels
are solid; `kit`: the kit id and the kit tile on each square). A raw kit folder works too (its masks are traced on
the fly, no `kit`).

## 5. Into Verge

Upload both pictures (`POST /api/maps?name=...`, DM only) and add the scene with
`sceneAdd { name, map: { url, w, h, over: <overlay url> }, grid, walls, kit, entry }`. The overlay is drawn above the
tokens and hidden under the players' fog and where their vision shows nothing. Single spots on one map: the DM's
wall brushes (1 ft).

Not done yet: building maps inside Verge, floor variety and props.
