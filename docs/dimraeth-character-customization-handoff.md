# Handoff: how Dimraeth does its customizable characters (and what it could mean for Verge)

Status: decided and prototyped on 2026-11-23. The user chose a Dimraeth-style rig baked in the browser into a
normal sprite sheet, for PCs and NPCs, with authored colour ramps for skin, hair and eyes only. It is built as
"Built looks": see HANDOFF.md (section 2) and `shared/look.ts`. The investigation notes below are kept as they were.

## The question
The user has Dimraeth installed and asked how it does its customizable characters, to get ideas for
Verge's character look (today Verge uses fixed pixel-art sprite sheets per character: `assets/sprites/`
plus `index.json` with anims, made through the ChatGPT pixel-art pipeline).

## Where the game is
- `H:\ProgramFiles\Steam\steamapps\common\Dimraeth` (Steam, 4.3 GB).
- Unity, IL2CPP build (`GameAssembly.dll`, `Dimraeth_Data\il2cpp_data\Metadata\global-metadata.dat`, 22 MB).
- Assets are Addressables bundles in `Dimraeth_Data\StreamingAssets\aa\StandaloneWindows64\`. Only 4 bundles
  sit there (monoscripts, default local group, loading screen, main menu trees). Most art is likely in the
  default group or in `Dimraeth_Data\*.assets` / `resources.assets`, not checked yet.

## How I looked (read-only)
Only scanned identifier strings (class, method and field names) in `global-metadata.dat` with a small Node
regex scan. `strings` isn't installed in Git Bash. `grep -ao` on the 22 MB file takes over 2 minutes, while
Node takes a few seconds:

```
node -e "const s=require('fs').readFileSync('global-metadata.dat').toString('latin1');
const re=/[A-Za-z_][A-Za-z0-9_]{3,60}/g, set=new Set(), f=/YOUR_FILTER/i; let m;
while((m=re.exec(s))) if(f.test(m[0])) set.add(m[0]); console.log([...set].sort().join('\n'))"
```

No assets were extracted, and nothing was decompiled. Keep it that way unless the user asks. It's their own
copy, but use it for understanding, not for copying art.

## What the names show (facts) and what they suggest (inference)

**1. Skeletal 2D sprites, Unity 2D Animation package.** Names: `SpriteSkin`, `AddSpriteSkinBoneTransform`,
`CalculateSpriteSkinBounds`, `CanSpriteSkinUseGpuDeformation`, `DeactivateSkinning`.
- Inference: the character is a rigged set of sprite pieces (head, torso, arms, legs…) on a bone
  skeleton, animated by bones. It is not frame-by-frame sheets.

**2. Part swapping with Sprite Library and Sprite Resolver.** Names: `SpriteLibrary`, `SpriteLibraryAsset`,
`ISpriteLibraryCategory`, `ISpriteLibraryLabel`, `SpriteResolver`, `RefreshSpriteResolvers`,
`RefreshCharacterSlotSprites`, `GetEquipmentSpriteBySlot`, `EquipmentSprites`.
- Inference: each body part slot has a category (e.g. Hair, Head, Eyes, Chest) with labels (variants). The
  resolver picks a label per slot, so swapping hair or armour just switches the sprite on the same bone.
- Equipment uses the same mechanism (slot → sprite).

**3. Colour by tinting greyscale art, with swatches.** Names: `AppearanceColors`, `ApplyAppearanceColors`,
`ApplySwatch`, `_colorSwatch`, `RandomiseFromAuthoredSwatches`, `ReseatColorsForVariant`, `ColorPaletteAttribute`,
`CategoricalColorPalette`, `GreyscaleTintColor`, `GreyscaleBlend`, `GreyscaleLuminosity`, `SetGreyscale`,
`CharacterHeadTint`, `CharacterPreviewTint`, `ColorTint`.
- Inference: parts are drawn in greyscale and tinted in a shader (greyscale × tint, with a
  luminosity/blend control). The player picks from authored swatches (curated palettes per category such as
  skin, hair and eyes), not a free colour wheel. "Randomise" picks from those swatches.
- The user dislikes plain palette swaps. This is a shader tint on greyscale parts, which is similar, so ask
  before copying the approach.

**4. Race and gender drive the base body.** Names: `RaceDefinition`, `RaceAndGenderToSprite`, `GetSpriteForRaceAndGender`,
`GetAnimationControllerForRaceAndGender`, `GetHeadSpriteByRace`, `ResolveRaceHead`, `BuildHeads`, `HeadIndex`,
`RaceHeights`, `SetRaceRelativeScale`, `RaceCameraSizes`, `GenderFemale/Male/Ambiguous/Trans`, `SetBodyType_Binding`.
- Inference: race plus gender select the base rig or animator and default heads. Races have their own
  height, scale and camera size, and race-specific footprints and VFX.

**5. The creation UI is rows of variants with arrows.** Names: `CharacterCreation`, `CharacterCustomizationPanel`,
`CustomizationRowsTopDown`, `FocusedCustomizationRow`, `OnNextVariant` / `OnPreviousVariant`, `CanNextVariant`,
`ApplyVariantArrowLook`, `VariantChangeSFX`, `ApplyCustomizationPose`, `CharacterRacePreviews`, `ConfirmCharacterCreation`.
- Inference: each row is one slot (hair, face…) with ◀ ▶ arrows to cycle variants, a swatch picker for its
  colour, a sound per change, and a live preview in a special pose. It's keyboard/controller friendly
  (focused row).

**6. Portraits and heads come from the same parts.** Names: `GetCharacterHeadSprite`, `InGameHead`, `InGameHeadNoBorder`,
`Headshot`, `AssignHeadshot`, `DrawPartyHeads`, `GetNPCChatHead`.
- Inference: the party UI and chat heads reuse the customised head rather than separate portrait art.

**7. Facing.** `ArtAlwaysFacesSouth`, `GetBestAvailableHeadDirection` suggest limited facings with fallbacks.

## What this could mean for Verge (ideas, nothing decided)
Verge is a browser VTT (PixiJS) with pixel art at integer scale, and art comes from the ChatGPT pipeline. Options:
1. **Layered frame sheets (paper doll):** keep frame-by-frame pixel sprites, but split them into layers (body
   by race/gender, hair, beard, armour, cloak, weapon) drawn on the same frame grid and stacked in PixiJS. It's
   the cheapest fit for the current pipeline. ChatGPT has to keep layers aligned per frame, which is the risky
   part; the art notes say small sprites need per-box sampling (native.py).
2. **Skeletal rig like Dimraeth:** bone-rigged parts with Spine-like animation in PixiJS (pixi-spine, or a
   small own bone system). Swaps are trivial and the animations are shared by every look, but it's a bigger
   art and tooling change, and rotated pixel art breaks the "integer scale, no blur" rule unless the
   rotations are snapped.
3. **Colour:** greyscale parts tinted with authored swatches (as Dimraeth) vs pre-coloured variants. Check with
   the user, given "no palette swaps".
4. **Portraits:** generate the token portrait and HUD head from the same parts so they always match.
5. **Creator UI:** rows with ◀ ▶ variant arrows and a swatch strip per row, a live preview, Randomise. This fits
   the existing CreateWizard (client) as a new "Look" step.

## Next steps for whoever picks this up
1. Ask the user which part interests them: the rig/animation, the part swapping, the colouring, or the
   creator UI. Also ask whether they want it in Verge at all, and for which characters: PCs only, or NPCs too.
2. If needed, look closer, still read-only. Search the metadata for slot/category names (`Hair`, `Beard`, `Chest`,
   `Legs`, `Cape`, `Helmet`…) and look at the game's creator screen in person. Ask the user for screenshots of
   the creator rather than extracting assets.
3. Prototype in Verge only after the user picks an option. Start with option 1 (layered frames) on one
   race with 2-3 hair variants, to test whether the ChatGPT pipeline can keep layers aligned.

Related memory notes: own-vtt-plan, chatgpt-sprite-sampling (small sprites ignore template cells, ~20 images/day
on Plus).
