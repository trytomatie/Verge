# Map workflow (PixelLab building kits)

Tiled maps in the look of a PixelLab room: walls, wall tops, floor at any size and shape, characters partly
hidden behind the rock edge, collision traced from the art. Scripts in `tools/pixellab/`; the token is in
`%USERPROFILE%\.pixellab-token` (never in the repo, never printed).

## 1. A kit per look

Make one room in the look you want (`POST /v2/rooms`, `theme`: one line, e.g. "A goblin cave hideout ...";
20 generations, about 4 minutes). Its building kit is free: `GET /v2/rooms/{id}/kit.zip`, unzipped into a folder
(`<name>-tileset15.png` + `.json`: a cliff Wang set of 25 tiles, 32 px: floor, wall face, rock top with its
stone rim). One kit makes any number of maps. A new room with `style_room_id` takes an earlier room's walls, so a
building's kits match.

## 2. Layout

A text file, one character per tile corner: `#` rock, `.` floor. Wall steps must be at least 2 squares (the kit
has no tile for a face that steps every square): sketch it small and pass `--double`, which doubles every
character both ways.

## 3. Build

`node tools/pixellab/map.mjs <kit dir> <layout.txt> <out prefix> [--double]` writes:

- `<out>.png`: the map, 32 px per 5 ft square;
- `<out>-over.png`: the rock tops and rims only (traced along the black outline; dirt and shadow stay out),
  transparent elsewhere. Verge draws it above the tokens (`Scene.map.over`), so a character standing on the
  rim is partly behind the rock;
- `<out>.json`: `{ grid, walls }` for a fine scene (1 ft cells, `size` 6.4 px): the wall face and the dark rock
  top block; the stone rim is walkable where it borders floor (it blocks over a wall face, or sight would slip
  along the strip between rock top and face).

The collision is per kit tile. The first run writes `<name>-collision.png` next to the kit: the size of the kit
sheet, red where a tile is solid. Edit it in any pixel editor (paint on a layer over the sheet, any
non-transparent pixel is solid) and every later map from that kit uses it. Single spots on one map: the DM's
wall brushes in Verge (1 ft).

## 4. Into Verge

Upload both pictures (`POST /api/maps?name=...`, DM only) and add the scene with
`sceneAdd { name, map: { url, w, h, over: <overlay url> }, grid, walls, entry }`. The overlay is hidden under the
players' fog and where their vision shows nothing. The DM can still adjust walls with the wall brushes.

Not done yet: floor variety and props (clutter) on top.
