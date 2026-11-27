---
name: music
description: Write or change Verge's built-in music (tools/music): soundfont-sampled, seamlessly looping songs the AI DM plays. Use when asked for a new song, a variation, a silly version, or to fix how a song sounds. Holds the music theory to compose with and the user's taste.
---

# Verge music

Songs are code: `tools/music/songs/<id>.mjs` writes notes, `engine.mjs` plays them on GeneralUser GS soundfont
samples (pitch-shifted), renders twice and keeps the second pass so the loop is seamless. Details in HANDOFF.md
("Music generator").

## Adding a song

1. `tools/music/songs/<id>.mjs`, original melody ("X-inspired" = style only, never the tune).
2. `TRACKS` in `shared/audio.ts` with a `use` line (the AI DM reads it to pick music), `track.<id>` in
   `shared/i18n/en.ts` and `de.ts`. A variant of another song (a silly version) = an entry in `SONGS` in
   `build.mjs` plus an `if (process.argv[3] === 'crazy')` instrument block in the song.
3. Balance: `STEMS=1 node tools/music/songs/<id>.mjs` prints each instrument's level. The melody sits about
   3-5 dB over the accompaniment; an instrument that plays only in one section reads lower than it sounds.
4. `node tools/music/build.mjs <id>` (refuses a clicking loop point), `npm run check`, open the .ogg for the
   user, commit only the music files.
5. Name new place or battle songs in the AI rules: `shared/connect.ts` (rule 5) and `.claude/skills/dm/SKILL.md`.

## What the user likes

- Real soundfont instruments, never synthesized tones. Phrases that end HIGH (on a rising note), not dropping
  low. Fast, flowing piano. A violin lead over a beat (Violin Rush). Eerie colours (Funhouse Dungeon: a wobbly
  saw lead like a theremin, calliope, goblins).
- Silly versions really over the top (sound effects: gunshot snare, helicopter, screams, explosions) and each
  with its own name, never "crazy". No animal voices as instruments (meow, dog were rejected). An East Asian
  layer (koto, shakuhachi, erhu) on the main theme was rejected.
- Happy songs relaxed rather than hyper: Sweethearts went from 144 to 108 BPM, without claps or glockenspiel
  (user: "more chill", "keine Glocken").
- "Inspired by X" works when X is a genre or a sound (FFX ballad, To Zanarkand). A song known for one riff
  (Megalovania) doesn't: style-only sounded "nothing like it", closer sounded like "a budget copy"; it was dropped.
  Say so up front and offer a song with the same job (a smug trickster boss) in its own style instead.
- Main Theme is the leitmotif: Final Boss is built on its melody.
- Melodies simple and hummable: one short hook with a fixed rhythm, repeated and moved a step, mostly
  stepwise, long held notes in a chorus. Busy melodies (constant jumps, changing rhythms, arpeggio runs in
  every bar) sound like "trying too hard to be unique" (user, on Rising Storm's first melody).
- Theory is a tool, not a rule: remaking the battle songs (Battle March, Violin Rush, Skirmish, Cathedral Boss)
  "by the book" made them worse and was reverted. Don't rework a song the user likes unless asked; when a
  song sounds wrong, fix the specific spot (a clashing note, a part colliding with the melody) and keep the
  rest. Main Theme and Distant Home were remade with theory and kept.

## Theory to compose with

**Harmony.** `chord()` reads `F#m`, `Dmaj7`, `C#7`, `C#7sus4`, `Bm7b5`, `Esus4`, `Asus2`, `F#madd9` and slash
basses `C#/E#`; it returns `tones` (intervals over the root) and `bass`. Use colour, not only triads:
- add9 and maj7 make a chord warmer without changing what it does; sus4 -> 3rd delays a resolution (V7sus4 - V7).
- Borrowed chords: in major, iv (minor four) or bVI bring sadness; in minor, the raised IV (major four, dorian)
  brings hope; going IV -> iv in a row (B major then B minor in F# minor) is a strong heartbreak move.
- The "royal road" IV - V - iii - vi (anime/JRPG longing) for an emotional lift, usually in the relative major.
- Lament bass: the bass falling by half steps from the tonic (F# E# E D# D C#) under i - V6 - i/b7 - IV6 - iv6 -
  i64 - V: the classic sad descent. Write it with slash chords and keep the bass in one octave.
- Pedal point: hold the tonic or dominant in the bass while chords change above it (tension, dread, dungeons).
- Cadences: end sections on V (half cadence, wants more) and resolve on i only where the music should rest;
  a loop ends on V so it falls back into its start.

**Voice leading.** `voice(r, tones, prev, lo, hi)` places a chord as close as possible to the previous one:
common tones stay, the rest move by step. Use it for pads and left-hand patterns instead of root-position
blocks (those jump and make parallel fifths). Keep pads in one register (strings about 60-77), the left hand
under the melody, the bass alone at the bottom.

**Melody.**
- Build from one short motif (3-4 notes) and develop it: repeat it, move it up by sequence, invert it, stretch it.
- An arc per phrase and per piece: the single highest note once, about two-thirds through (the climax), not
  everywhere.
- Mostly steps, with a leap followed by a step back the other way. Long notes on strong beats are chord tones;
  a non-chord tone on a strong beat that resolves by step (appoggiatura) is the "sigh" that makes music emotional.
- Check notes against the chords: chord tones on strong beats unless the clash is meant.
- 4- or 8-bar phrases; the second phrase answers the first (same start, different ending).

**Form and arrangement.**
- Contrast between sections: register, instruments, density, key area (relative major/minor).
- Build up and fall back: start sparse, add a layer each pass, one big swell, then thin out again; the loop
  end matches the loop start's density so the restart doesn't feel empty or jarring.
- Instrument ranges: keep each in its sweet spot (violin above G3, cello C2-A4, flute C4-C7, piano anywhere);
  `warp` pitches a sample past its range on purpose (demon choir, chipmunks).
- Meter changes feel: 12/8 or 6/8 (triplets) flows and sways; 16ths drive; dotted rhythms gallop.
