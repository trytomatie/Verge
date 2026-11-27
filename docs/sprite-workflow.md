# Sprite workflow (standard)

Every character sprite is made this way: a still base drawing per facing, animated by PixelLab, packed into one
Verge sheet. Scripts in `tools/pixellab/`; the PixelLab API token is in `%USERPROFILE%\.pixellab-token` (never in
the repo, never printed).

## 1. Base frames (front, side, back)

- **Existing sprite:** `node tools/pixellab/from-sheet.mjs <id> <work>` cuts its first idle_down / idle_right /
  idle_up cells into `<work>/<id>/{south,east,north}.png` and writes a `spec.json` to fill in.
- **New character:** draw the base in ChatGPT with the pixel-grid pipeline
  (`ClaudeVsDemonKing/share/pixel-art-pipeline`): a 52x60-cell template at 8 px per cell, one box per view
  (front, right side, back; two characters fit one 3x2 sheet), an existing Verge sprite sheet attached as the style
  reference, "fill the box, the top of the head 3 cells below the top edge". Read the cells back with
  `node tools/pixellab/grid-extract.mjs <raw.png> <template.json> <outdir> south,east,north`. About 53 px tall like
  the rest of the cast.

## 2. Spec

`<work>/<id>/spec.json`: `id`, `name`, `kind` (player / npc), `subj` (what it looks like, one noun phrase:
clothes, colours, the weapon and which hand), `base` (the three PNGs), `actions` (`atk`, `cast`, and optionally
`wave`, `laugh`, `angry`, `cheer` as short motion descriptions; defaults exist), `emotes: false` for monsters
(no wave / laugh / angry / cheer, cast stays).

## 3. Animate

`node tools/pixellab/char.mjs <work> <spec.json> [more specs]` imports the base frames as a PixelLab character
(0.25 generations, the drawings stay exactly as they are) and makes the standard set with PixMiniMax, 8 frames
each, about 1 generation per animation and facing (about 21 per character):

- walk, run, atk (melee) and shoot (ranged) facing down, right and up (left = right mirrored). Atk and shoot
  facing up use `skeleton-v3` (about 3 generations): PixMiniMax kept turning the character toward the camera
  there, the skeleton mode keeps the back view;
- cast, wave, laugh, angry, cheer facing down (monsters: cast only);
- sit facing down and right (4 frames; a still: pack.mjs keeps the last frame, left = right mirrored): every new
  character gets it (the user's rule, 2026-11-26), about 2 generations; "sit": false in the spec skips it. An older sheet
  gets it without a repack: a spec with "only": ["sit"], then tools/pixellab/add-rows.mjs <work> <id> <sprites dir> sit;
- idle = the still base frame per facing (no idle animation, the user's rule). Exception: a spec with
  `actions.idle` (Pink Doll and Tiny Doll: hair flowing) gets an idle animation per facing that starts on the base frame.

Extra animations: a spec's `extra` list, e.g. `{ "n": "sit", "dirs": ["south", "east"], "action": "sits down on a
low wooden bench behind them and stays seated, hands on the knees", "frames": 4 }` (about 1 generation per facing).
A per-facing `actions` object beats one `action`; for sitting spell the pose out ("sits on a seat that is not drawn: hips at knee
height, thighs level and pointing to the right, knees bent at a right angle, lower legs hanging straight down, back
upright, hands on the knees"), or PixelLab draws a squat.
`sit` is a still: pack.mjs keeps only the last frame (the settled pose); facing left mirrors right. Rerunning
char.mjs on an existing character's work folder only makes what's missing.

One shared queue, 3 jobs at a time (`CONC`), resumable: `<work>/<id>/state.json` keeps the character id and every
finished animation. To redo one facing, delete its key from `state.done` (e.g. `"atk_north"`), set
`state.groups["atk_north"] = "redo"` and run again: it is drawn in a fresh group that replaces that facing.
Then it downloads the frames and runs `pack.mjs`: one sheet, one row per Verge anim, cells sized to the largest
frame, each set on its own ground line, walk / run facing down and up steadied on the head (actions keep
PixelLab's placement, or a leaning cast slides the feet), `fps` per anim in the entry.

## 4. Check

Look at `<work>/<id>/<id>-preview/*.gif` (each anim at its own speed), or build one overview of all of them with
`node tools/pixellab/overview.mjs <sheet.png> <entry.json> <out prefix>` (an animated `-all.gif` and a still `-all.png`). Known failures to look for: stubby or
cut-off feet in a walk, a character turning around mid-attack, a hair style collapsing in one frame. Redo those
(step 3). Small details drifting between frames (a pouch, a buckle) are accepted.

## 5. Install

`node tools/pixellab/install.mjs <work> <id> [...]` copies the sheet into `assets/sprites/` and puts the entry
into `index.json` (an existing id keeps its name and kind). The index gives every PNG a version (`v`), so
players never see a stale cached sheet. Then `npm test`, `npm run typecheck`, the table / create e2e specs, and
commit the sprite files.

Other one-off steps (`tools/pixellab/pl.mjs`): `balance`, `redo <character_id> <direction> <outdir> <json>`,
`style` (a new base in the style of existing sprites, 10 generations; the ChatGPT base is preferred).

## Small creatures (simple)

Familiars and other tiny beasts (the `fam-*` sprites) skip the full set: three stills and a 1 px bob.

1. `node tools/pixellab/critter.mjs gen <work> <id> "<description>" [seed]`: one PixelLab Pro Flash image (144x48,
   about 6 generations) with the front, right side and back view side by side; the archer's idle views (top 48 rows)
   are the style image. Look at `<work>/<id>/raw-s<seed>.png` enlarged; redo with another seed if a view is wrong or
   cut off. Pro Flash tends to fill the 48 px height; "Small: about 30 pixels tall, the upper third of each box stays
   empty" helped for the raven, not for the hawk. Upright figures (quasit, sprite) cut their feet off at the
   box bottom; "Small: about 36 pixels tall, whole body with both feet visible, empty space above the head and below
   the feet" fixed both. Check the raw image's bottom row for opaque pixels.
2. `node tools/pixellab/critter.mjs pack <work> <id> "<Name>" [raw.png]`: splits the views on the empty columns
   between them (a wing may reach past its third), trims each, makes idle = the still and walk = still + 1 px up (6 fps),
   and packs with `pack.mjs` (left = right mirrored), kind `npc`.
3. `node tools/pixellab/install.mjs <work> <id>`, then give the creature its sprite (`Summonable.sprite` in
   shared/summons.ts for summons).

A size 0.5 token draws a sprite px at half a humanoid's size, so the 20-48 px familiars stand a fifth to two
fifths as tall as the ~53 px people.

## Map markers (static objects)

The 64 markers in the object catalog's `marker-*` sets (loot, dropped weapons, hazards, items, map signs; 64x64,
`px` 64 like the other catalog objects) come from PixelLab's **create-1-direction-object** endpoint: one call with
64x64 style images draws a "consistent-style pack" of 16 objects of 64x64 with a transparent background for
10 generations (0.6 per picture; Pro Flash is about 5 per picture, generate-with-style-v2 10).

1. A batch file per group: `{ "id": "weapons", "description": "<the shared look: what lies there, low top-down,
   detailed pixel art, dark outline, light from the top left, centred, no ground>", "items": [{ "id": "spear",
   "d": "a wooden spear ... lying diagonally" }, ... 16] }`. Slots past the listed items come back as extras drawn
   from the description.
2. `node tools/pixellab/markers.mjs gen <work> <batch.json> [more batches]` (batches run in parallel): the style
   images are grain sack, barrel, bed and a 64x64 crop of the junk pile from `assets/objects`; the pictures land in
   `<work>/<batch>/<item id>.png`. A done batch is skipped; delete its folder to redo it.
3. `node tools/pixellab/markers.mjs sheet <dir> <sheet.png>` for a contact sheet; look at every picture. Known
   misses: flat patches drawn as blocks (the first ice patch was a cube of ice: "a thin flat sheet... no thickness",
   "a flat frozen puddle with a frosty rim" fixed it), stairwells with a ragged broken-floor frame (ask for "a clean
   stone rim"). Symbols (question mark, star, pin) come with a small dirt patch under them; that is fine.
4. Copy the chosen pictures to `assets/objects/<id>.png` (plain names: shared/markers.ts points at them) and add
   catalog entries with `kind: marker-<id>` (never the kind of a furniture object) and a `marker-*` set; names for
   the Objects tab go into `shared/i18n/markers.{en,de}.ts`. `tests/markers.test.ts` checks the files, sizes and
   names.
