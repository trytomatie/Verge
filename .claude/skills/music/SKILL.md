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

## The user's song editor (piano roll)

`node tools/music/editor/server.mjs` (run it in the background), page at http://localhost:18300 (not an
artifact: the user doesn't want one). It shows every note of a song, plays it with the soundfont samples, and
saves the user's note edits straight to `tools/music/edits/<id>.json`, which the engine applies on every render
(it says when some no longer match because the song code changed). Verdict and note per song:
`tools/music/editor/reviews.json`. The page reloads a song live when its code or edits change, flashing the
changed notes, so the user watches Claude's edits land.

Live feedback: the user marks a section and sends text; it lands in `tools/music/editor/feedback.json`
(song, from/to in steps, instruments, text). Keep `node tools/music/editor/wait.mjs` running in the background
while the user works: it exits printing open feedback. Then `wait.mjs set <id> working`, change the song code
(or write edits), `wait.mjs set <id> done "what changed"`, and start the watcher again.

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
- Main Theme is the leitmotif. Songs that use it: Final Boss, Distant Home (its sibling, in F# minor) and After
  Hours (the theme as funk). Use it only where the user asks; then use the REAL melody note for note (copy the
  strings from main-theme.mjs), never a near copy: "it seems to use the leit motif but not quite... but like
  actually". When Main Theme changes, change those songs too. Every other song gets its own hook: don't start
  tunes with the theme's low climb (5-1-2-3, a held note, rising) or they all sound alike (user: "we don't
  need the leitmotif everywhere").
- Melodies simple and hummable: one short hook with a fixed rhythm, repeated and moved a step, mostly
  stepwise, long held notes in a chorus. Busy melodies (constant jumps, changing rhythms, arpeggio runs in
  every bar) sound like "trying too hard to be unique" (user, on Rising Storm's first melody).
- **Phrase endings: predictable, never a surprise.** A phrase lands by step on a plain tone of a plain chord
  (root, 3rd or 5th) and holds it. NEVER an extra short note after a phrase's long note (user: "never do that extra short
  note anymore"). No pickup note after the long note that jumps to a tension tone (9th, 7th,
  #11), no borrowed or out-of-key chord (D major in A minor) under a phrase end. The user: an unexpected last
  note makes their brain go "THAT IS AI" (Radiant Edge, 2026-11-27). Colour belongs inside phrases, not at ends.
- **Shapes the user reaches for in the editor (2026-11-29):** room to breathe (one held note, then silence) in
  a piano melody, but strings hold through instead of resting; lines that ladder up to end on a high note;
  stepwise staircases down onto one held low chord tone; a leap and fill (peak, drop, settle back into the
  gap on a tone of the new chord). Lines that keep falling, stacked arpeggio runs as a melody, and a melody
  with no held notes at all ("sounds like shit") all failed in Whiplash's chorus.
- **When the user's note "won't sound right", keep their note and change the chord under it** to one that
  contains it. Main Theme: their held B fought a C minor; G major under it (D leads to G) was "THIS IS IT OMG!",
  where swapping their B for C (fitting the old chord) was "not quite". Their ear picks the melody; fix harmony.
- One steady rhythm, kept: Breakneck's tune is four even notes a bar with a long note every 4th bar, in verse and
  chorus alike. A short "da da daaa" pickup with a gap, or a rhythm that changes every bar (6-2-4-4, then 8-4-4),
  "sounds very AI like". Quick pickups at fast tempos read as triplets. The user wants more chorus than verse.
- Theory is a tool, not a rule: remaking the battle songs (Battle March, Violin Rush, Skirmish, Cathedral Boss)
  "by the book" made them worse and was reverted. Don't rework a song the user likes unless asked; when a
  song sounds wrong, fix the specific spot (a clashing note, a part colliding with the melody) and keep the
  rest. Main Theme and Distant Home were remade with theory and kept.

**Play it like a person.** Lead lines use `melody(..., { expr: true })`: legato, a swell to the long note, a
grace note from below, slight timing and velocity drift (deterministic, loop-safe). Accompaniment gets
humanized starts (+-0.04 step) and velocity contours; flat velocities on a grid sound robotic.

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

## Production toolkit (from 90 Synthet shorts; full notes with sources in production-learnings.md)

Always our own soundfont samples, never recordings ("keep our samples"): rebuild a famous sound's feel
(tempo, rhythm, register, instrument family), not the record.

- **Groove.** Hats drive it: vary velocity (beats 100, 8ths 80, 16ths 50-60), one open hat per bar on step 14
  that the next closed hat cuts; swap hats for a ride to lift a section; shaker/tambourine panned out on top.
  Ghost notes: snare 25-40 vel between backbeats, 0.25-step muted-guitar or chord stabs on 3, 6, 10. Swing the
  whole song or nothing (off 8ths at 2.67 of 4, off 16ths about +0.18 step). Humanize +-0.05 step, vel +-8.
  A drum break alone at the start reads as "the groove" (funk breaks, bongo intros).
- **Bass.** Root on step 0, then octave pops, 5th and 7th, syncopated; a new bass note cuts the last (never let
  low notes overlap). Organ root+5th on the offbeats = 90s house; offbeat octave bass = bounce.
- **Harmony.** Change only the bass (IV/V, D/E before A) for a yearning transition; a dim triad a semitone below
  the target as a passing chord; m7 everywhere softens minor, maj7 loops = lounge/house; sus2/sus4 cycled over
  one root for intros; the target chord a semitone low as a 0.5-step grace = jazzy approach; pedal bass under
  moving chords for a bridge; last chorus +1 semitone. Quartal stacks for alien/dungeon.
- **Melody.** A 2-7 note cell with a fixed rhythm, bent to each chord; leave rests (4+ steps per 2 bars) and
  fill them with a different instrument (call and response, choir or muted-guitar answer, or rhythm only).
  A static motif over moving chords gives free extensions and sticks. Hook peaks above C5. Grace "baby notes"
  (0.5 step, 40-55% vel, a step away) make lines human; an octave-below grace into long notes floats.
  Harmony voice = diatonic thirds (3 or 4 semitones as the key gives, never a fixed +4); fifths sound neutral.
- **Arrangement.** Delete layers rather than add; drop bass and kick for the last bar before a chorus; a short
  silence or extra half-bar before the chorus downbeat; stutter (repeat beat 1 four times) to end a phrase;
  one sparkle (high bell/celesta note) on bar 1 every 8 bars, not every bar; echo one note by hand (+3, +6
  steps at 60%, 35%); narrow pans in the build, wide in the chorus; a quiet filler/atmosphere layer always;
  strum chords (offset notes 10-25 ms); tremolo = re-struck 16ths alternating velocity. Drums sit a few dB
  under "punchy" (they dominate on speakers).
- **Odd meters.** 5/4 as 3+2 (accents 0 and 12 of 20); 7/4 as 2+2+2+1 or 4+3, hide the stumble with a fill on
  beat 7; 6/8 for ballads and sad folk, 3/4 for waltz/tavern; triplet hats over a straight beat feel like a
  tempo change.
- **No tool for:** filters, sidechain, pitch bend, glide, distortion, reverse. Fake glide/bends with 32nd
  chromatic grace notes, sidechain with re-struck pad 8ths ramping up, risers with a fast run into the
  downbeat or a reverse cymbal (GM 119).
