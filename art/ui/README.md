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

`slices.json` holds the 9-slice borders (left, top, right, bottom in art px). No text is baked into any element.
