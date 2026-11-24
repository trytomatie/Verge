# UI art (pixel art, made with the ChatGPT grid pipeline)

Style: the layout and mood of ChatGPT mockup A, as true pixel art (`concept.png` is the approved reference).

| Sheet | Template | Elements |
|---|---|---|
| `raw/U1.png` | `templates/t48` (48x48 cells, 8 px) | panel_main, panel_inset, panel_tooltip, tooltip_pointer, tab_log, divider |
| `raw/U2.png` | `templates/tbtn` (64x32, 7 px) | button, button_hover, button_pressed, button_gold, plaque_status, bar_frame |
| `raw/U3.png` | `templates/ticon` (24x24, 12 px) | slot, slot_hover, slot_selected, slot_disabled, portrait_frame(_active), pip_action/bonus/reaction(_off) |

Rebuild (pipeline scripts in `ClaudeVsDemonKing\share\pixel-art-pipeline\scripts`, align.py in `backpack-ui\source\scripts`):

```
python align.py raw/U2.png templates/tbtn.json raw/U2-aligned.png        # when ChatGPT shifted the boxes
python grid-extract.py raw/U2-aligned.png templates/tbtn.json modules/U2.js <names...> "verge ui 2" --flood --foot 0
python art/ui/export.py                                                   # -> assets/ui/1x/*.png + elements.json
```

Icons (40x40, `templates/ticon40.json`, 12 per sheet): SP* spells, F* class features, FT* feats, C* conditions,
D*/DI*/DR* DM, dice and draw tools, I*/IT* items, M* magic items (shared/magic/data.ts), L* the general icon library.
Ids: spells `icon_<snake name>`, features `icon_<snake name>` or the
part after the colon (client/src/icons.ts), feats `icon_feat_<id>`, conditions `icon_cond_<id>` (hyphens as `_`),
items `icon_item_<ico>` (magic items too: the key with `_`), library `icon_lib_<family>_<name>` (weapon, armor,
clothing, jewelry, treasure, container, food, drink, herb, ...). Library icons have no item; the DM picks them in the
icon picker (client/src/IconPicker.tsx, which lists every `icon_*`). Magic item glows follow rarity: uncommon green,
rare blue, very rare deep blue (purple glows are pulled to blue-violet after extraction), legendary orange, artifacts
gold or dark red. Pink fringe from the magenta background is cleared where it touches transparency. A frame named `-` is skipped; when an icon is redrawn on a later sheet, skip it on the old
one, because export.py runs the modules alphabetically and the last one wins.

PixelLab icons (`modules/P1.js`, sources in `raw/pixellab/`): `node tools/pixellab/icon.mjs <outdir> <style icon id> "<description>" [count]`
makes candidates (env PRO=1: Pro Flash, ~5 generations each, the one that draws a scene of two things well; the
style icon lends palette, outline and shading). Pick one, then `node tools/pixellab/icon-module.mjs <png> <icon id>` and
`python art/ui/export.py` (it also writes an unused `assets/ui/4x/`: delete it). First: `icon_dm_collision` (Show collision).

`slices.json` holds the 9-slice borders (left, top, right, bottom in art px). No text is baked into any element.
