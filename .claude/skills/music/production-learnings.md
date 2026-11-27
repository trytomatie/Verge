# Production learnings (Synthet playlist, 90 short videos)

Notes from the transcripts of Synthet's music-production shorts, turned into recipes for our note-based soundfont engine. Items marked (tr.), (inferred) or (fill-in) are the note-taker's conversion into concrete numbers, not stated in the video. GM programs are 0-based. Source videos are named so a claim can be checked.

---


Conventions: GM programs are 0-based (0 = Acoustic Grand). Drum notes are GM keys on the drum channel
(35/36 kick, 37 side stick/rim, 38 snare, 39 clap, 42 closed hat, 44 pedal hat, 46 open hat, 49 crash,
60/61 hi/lo bongo, 62/63/64 mute hi conga/open hi conga/lo conga, 70 maracas; GS kits add 82 shaker,
83 jingle bell, 84 bell tree). Steps are 16ths counted from 0 within the bar (4/4 bar = 16 steps).
"(src)" = said in the video; "(fill-in)" = standard practice added to make the video's point usable.
Videos 03, 11 (mostly), 20, 23, 26 hold almost nothing musical; 02, 21 are trivia only.

## 1. Actionable learnings

### Harmony

- **IV-over-V slash chord as a transition (D/E between D and A).** (13 "the greatest chord to put between chords")
  Sitting on a major chord and wanting to move DOWN a fourth (D -> A, F -> C): keep the upper chord and
  move only the bass up a whole step (2 semitones): D (D F# A, bass D) -> D/E (D F# A, bass E) -> A.
  Voicing in A: bass E2, upper D4 F#4 A4, then resolve to bass A2, upper C#4 E4 A4. It is an E11 without
  3rd/7th: "yearning", wants to resolve. Hold it 1-2 beats (src: "for a second"). Also works when the
  target is minor (D/E -> F#m). General rule (src): "it's often cool to change just the bass note".
  Game use: end of an A section, IV/V on beat 3-4 of the last bar, then I on the downbeat.
- **Sus2 / sus4 colour.** (22 "the sus chord")
  sus2 = root, +2, +7 (C D G); sus4 = root, +5, +7 (C F G). Neither major nor minor. sus2 = open,
  "could lead anywhere"; use as variation inside a normal progression, not a whole progression of them.
  sus4 = stronger pull back to the triad: put Csus4 on the last beat(s) before C (4-3 resolution:
  F moves down to E). Intro trick (src): stay on one root and cycle shapes, e.g. one bar each or one
  beat each: Csus2 -> C -> Csus4 -> C (only the middle voice moves D -> E -> F -> E).
- **Quartal chords** (22): stack perfect fourths: C F Bb (Eb). "Neither major nor minor, makes you
  seasick", don't belong anywhere: use for mystery/dungeon/alien cues, parallel-shifted on pads.
- **Extended chords for lo-fi/chill ("cat beat").** (16 "how to cat beat")
  Major: add the major 9th (D F# A + E) and play it SHORT (stab, ~1/8 note). Minor: add +3 semitones
  above the 5th = m7 (D F A C), then +4 more = 9 (D F A C E) for "even sweeter". Voice the 9th on top.
- **Two-chord call and response = home + tension.** (04 "the rhythm everyone knows")
  "Shave and a haircut" harmonises with only I and V(7): the call sits on I, the pause/tension on V7,
  the "two bits" answer lands on I. Rule: a hook that resolves to I on the final hit feels complete;
  ending it on V (deliberately not resolving) is a known joke/cliffhanger device (src). Works in major
  or minor (src); in minor use V7 (harmonic minor, raised 7th) for the pull.
- **Root + fifth "half chord" bass.** (28 "the sound that changed dance music forever")
  Every bass note doubled 7 semitones up (perfect fifth) at all times. It implies the chord, so kick +
  this bass already sounds complete (src). Neutral to major/minor: easy to put under any progression.

### Melody

- **Motif writing: 2-7 notes, repeated, then bent to the chords.** (29 "you only need 4 notes")
  Don't fill the whole grid. Pick a 2-7 note cell, give it a fixed rhythm, repeat it on every chord.
  Where a note clashes with the new chord, move it to the nearest chord tone but keep the rhythm and
  contour (src: "keep the same essentials"). Then add a harmony line (fill-in: diatonic 3rds/6ths below).
  Example cell: steps 0,2,3,6 (4 notes), pitches 5-3-2-1 of the scale over I; over IV shift to 6-4-3-1.
- **Call and response.** (04) Split a phrase in two halves that "don't work on their own": bar 1 call,
  bar 2 answer. Shave-and-a-haircut as 2 bars of 4/4: call on steps 0,4,6,8,12; rest on bar-2 step 0;
  answer on bar-2 steps 4 and 8. Pitches in C: G, D D E D, (rest), F# G (or C-major classic:
  C G G A G - B C). The rhythm alone is recognisable (src), so it can be a drum fill or door-knock SFX.
- **Leave gaps for ear candy.** (08 "you know the frog but not his story") Crazy-Frog-style: the lead must
  have long holes (src) where vocal-ish shots ("ding ding", "bam bam") go. Our version: lead plays 2
  bars, then 1-2 beats of silence filled by a short Synth Voice (54)/Agogo/Woodblock stab call.
- **Legato monophonic lead with glide (G-funk whistle).** (25 "the hip hop sound you can't name")
  One note at a time, notes touching (legato, each note lasts until the next start), slides between
  notes instead of snapping (src). We have no portamento: fake the glide with 1-2 chromatic 32nd
  grace notes leading into each target (e.g. into E from below: D#, then E). Keep it high (C6-C7 range).
- **Hard-tune "snap" phrasing.** (27 "the history of autotune") Auto-tune snaps sung pitch to the 12
  notes, even mid-slide; slow reaction = natural, fast = robotic. Note-level: our notes are already
  snapped; the T-Pain sound = slides rendered as fast stair-steps (3-4 semitone notes of a 32nd each
  into the target) on a voice-like lead (Lead 6 voice 85 or Synth Voice 54).
- **Long held background vocal lines (DeLay Lama).** (05 "the best synth of all time is a singing monk")
  Monk voice used "singing very long notes in the back of a song", plus vibrato and delay (src). Ours:
  Choir Aahs (52) or Voice Oohs (53) an octave low, whole-note to 2-bar notes, vel 50-65, vibrato on,
  global echo. Throat-singing flavour: hold the root low and put a high-octave fifth/octave voice above.

### Rhythm & groove

- **Swing.** (24 "the bounciest rhythm", 10) Delay every off-beat 8th: long-short. Full triplet swing
  moves the 8th off-beat from step 2 to step 2.67 (2:1); light swing ~2.3-2.4; swing is "fluid", not
  fixed. Apply to the WHOLE song (drums, bass, melody): a straight part on top of a swung part sounds
  off (src). Removing swing kills jazzy/laid-back feel. Implement as a per-song swing amount that shifts
  odd 8th (and/or odd 16th) starts.
- **3/4 vs 6/8.** (17 "your favourite time signature") 3/4 = "oom-pa-pa": bass on beat 1, chord on 2 and 3
  (12-step bar: bass 0, chords 4, 8). At the same tempo 3/4 bars cycle faster and feel quicker than 4/4.
  6/8 = 6 eighths in two groups of 3 (12-step bar, accents on steps 0 and 6): "emotional", ballad.
  Drum for 6/8: kick 0, snare 6, hats every 2 steps. No backbeat on 2/4 exists in 3/4, which is why
  dance genres avoid it; use 3/4 for waltz/tavern/music-box, 6/8 for sad or epic-folk.
- **5/4 = 3+2.** (12 "the time signature that feels wrong") Don't just add a beat to 4/4 (sounds weird).
  Feel it as 3+2 (waltz half + push forward; Take Five). 20-step bar: accents on steps 0 and 12. Less
  common: 2+3 (accents 0, 8). A kick roll on beat 5 (steps 16-19, four 16th kicks rising in velocity
  60->110) makes the next beat 1 heavy (src: Rosalia example). Mission Impossible rhythm (src, the
  famous 5/4): hits at steps 0, 6, 12, 16 (dotted-quarter, dotted-quarter, quarter, quarter). Copying an
  existing 5/4 pattern is a recommended start; build the drum pattern first.
- **7/4 recipes.** (10 "the time signature that sounds off", 12)
  a) Chop: write 2 bars of 4/4 and drop the last beat (28 steps instead of 32) - abrupt but cool.
  b) Roll: put a fill on beat 7 (steps 24-27, snare or tom 16ths) to hide the stumble and carry into the
     next bar (src, Foo Fighters).
  c) Trippier rhythm: put notes between the beats and vary lengths; busier syncopation sells 7 (Balatro).
  d) Super Metroid boss: long-long-long-short = beats of 2+2+2+1: hits on steps 0, 8, 16, 24.
  e) Groupings: 3+4 (accents 0, 12; C418 "Haggstrom"), 4+3 (0, 16), 2+3+2 (0, 8, 20), 3+2+2 (0, 12, 20).
  f) Swing works in 7 (Pink Floyd "Money" is swung 7/4; straight it loses the groove).
  g) 7/4 house: drop the snare, keep only a four-on-the-floor kick every 4 steps; with no backbeat the
     bar line stops mattering and the kick just runs. Add swing.
- **Funk break anatomy (Funky Drummer).** (14 "the best samples in history") Core is a SIMPLE kick/snare
  pattern; what makes it groove is ghost-note grace hits on the snare plus 16th hats, played with touch.
  Template (fill-in, in that style): kick 0, 2, 10, (13); snare 4, 12 at vel 110; ghost snares 7, 9, 15
  at vel 25-40; closed hats on all 16 steps, vel 90 on 8ths / 55 on in-between 16ths; open hat on 14.
- **Loose drummer feel (Impeach the President).** (07 "the most used samples in music") Relaxed, not
  tight; listen for "ch boom ch puff chicky boom". The original drummer sped up over the song.
  Note-level: humanise starts by +-5-15 ms and velocities +-10; never accelerate in a loop.
- **Breakbeat speed-up.** (07, 14) Hot Pants / Think / Funky Drummer breaks sped up become DnB and
  breakbeat (and Rainbow Road, Mario Kart Wii). Same pattern at ~90 bpm = hip hop, at ~165-175 = DnB.
- **Bongo break intro (Apache).** (14) A long solo bongo/conga break that leads into the melody.
  Ours: 2-4 bars of bongos (60/61) and congas (62/63/64) alone, then the theme enters.
- **Cat-beat drum set.** (16) Rim shot (37) carries a busy syncopated rhythm (e.g. steps 0, 3, 6, 10, 12),
  a straightforward kick (0, 8 or 0, 10), mouth-pop-like percussion (e.g. 75 claves / 76 hi woodblock),
  claps (39) on 4 and 12, maracas (70) on 8ths. Bass jumps (octave leaps). Then "slow it down" (src) =
  70-80 bpm lo-fi.
- **Crazy Frog / vintage house kit.** (08) 130 bpm, vintage house drums (kick every 4 steps, clap 4/12,
  open hat on 2/6/10/14), dark simple bassline, chords in a rhythmic pattern, melody with gaps.

### Arrangement & ear candy

- **The filler/atmosphere layer.** (07, ESG "UFO") A sound that is never the lead, sits in the back, fills
  space without getting in the way; mute it and the track "feels undone" (src). Always add one: e.g.
  Pad 8 sweep (95), Pad 3 polysynth (90), FX 4 atmosphere (99), FX 7 echoes (102), or guitar harmonics
  (31), low velocity (35-55), long notes, panned off-centre.
- **One-shot "sprinkle" with echo.** (06, 14 Mohawks "Champ", Kanye's Leslie West shouts) A short shout used
  ONCE at a single spot in a song, blended in with echo (src: "without and with"). Ours: a single
  Orchestra Hit (55), brass stab or Synth Voice (54) note at the end of a section, global echo on.
- **Shots between the beats.** (06, Lil Jon / DJ Mustard "Hey") A short vocal-like hit placed between the
  beats, e.g. on step 6 or 14, repeating every 1-2 bars. Ours: Choir Aahs (52) short stab + clap (39).
- **Hidden, quiet, hard-panned detail.** (03 Feel Good Inc.) A small chopped phrase buried in one ear
  (right) for 21 years. Ours: a 2-4 note motif at vel 25-40, pan hard right, appearing occasionally.
- **Sax entry that travels across the stereo field.** (07, "Darkest Light") Solo sax opens the track moving
  right to left. Ours: two copies of the sax instrument (pan +0.8 and -0.8); hand phrases from one to
  the other (or a third centred copy) since pan is per instrument.
- **Orchestra hit stabs.** (07, 15) Quick tonal blasts; ORCH5 (Stravinsky), Philly hit, jet-set hit, Poison
  hit (a James Brown chop pitched down 8 semitones). Use Orchestra Hit (55) or build one: same-instant
  short chord in Strings (48) + Brass Section (61) + Timpani (47), length 1/16-1/8, vel 110-127.
  The "wonky" James Brown hit has a stranger note mix than a plain triad (src): add a clashing tone,
  e.g. C E G + Db or a b9/tritone. Two hits in a row as an intro (src: "those two hits").
- **Combo/reward sting.** (07 jet set hit in Jet Set Radio: plays on a combo) A short tonal hit cut short
  ("if we shorten the tone, we get the sound"). Use for UI/combat feedback stings.
- **UI/startup jingle rules.** (11 FL Studio startup) Contest criteria: must not scare people, must not
  get annoying after hearing it over and over. For game boot/menu/loop stings: soft attack instruments,
  mid velocity (60-80), no harsh high leads, consonant ending, < 2 s.
- **Sound-effect stingers as music.** (09) Sad trombone, anime "wow", air horn, wrist, Vine boom are reused
  as punctuation. A single stinger per event; they work because everybody already knows the gesture.
- **Copy the structure of a famous loop, not the notes.** (08) "Your best bet is simply take another famous
  song" for the melody; for us: reuse forms (e.g. a public-domain melody like Korobeiniki / Tetris (09),
  "Shave and a haircut" (04), Popcorn-style staccato) rather than recordings.

### Sound choice

- **Organ bass (Show Me Love / Korg M1 "Organ 2").** (28) An organ, not a bass, as the bassline: root +
  perfect fifth (+7), short ("snappier"), on the off-beats ("put it back a bit"). GM: Percussive Organ
  (17) or Drawbar Organ (16), notes 1/16 long on steps 2, 6, 10, 14 (+ syncopations like 3, 11), vel
  100, release short, octave 2-3. Also usable as the chord instrument in 90s house.
- **G-funk whistle lead.** (25) High monophonic sine-ish lead with glide, legato. GM: Ocarina (79),
  Whistle (78), Lead 1 square (80) one octave up, light vibrato; pair with a wah-ish choppy guitar
  (Electric Guitar muted 28, 16ths) and a slow funky bass. Chords: minor 7ths at ~90 bpm (fill-in).
- **Meow/cat lead.** (01, 16) Meow = slow attack + a resonant peak that moves with the note; Miau Synth
  also had extreme vibrato, glide on overlapping notes, poly chords. GM stand-ins: Synth Voice (54),
  Lead 6 voice (85), Voice Oohs (53) with strong vibrato; fake the "mi-aow" with a grace note a 2nd
  below sliding up, then a short drop at the tail.
- **Monk/vowel voice.** (05) Choir Aahs (52) low register, long notes, vibrato, echo (see Melody).
- **Vocoder / talk box / harmonizer.** (30) Vocoder = synth carrier shaped by speech: robot voice in chords,
  often a background layer under the real vocal. Talk box = instrument shaped by the mouth (vowels).
  GM: Synth Voice (54) playing block chords, layered with Pad 5 bowed (92) or Saw lead (81) at low vel;
  for the talk-box line use Lead 6 voice (85) monophonic.
- **Vocaloid-style lead.** (21) A synthetic singer used as an instrument. Our nearest: Synth Voice (54) or
  Voice Oohs (53) lead with quick note changes; don't expect words.
- **Saxophone growl.** (07) Real sax growl = humming into the horn. GM Tenor (66) / Alto (65) Sax with
  vibrato on held notes and a short grace note into accented notes; solo instrument, no accompaniment
  at the start, makes it stand out.
- **Sad trombone.** (09) Needs a plunger mute (wah-wah) and the classic descending figure. Ours: Trombone
  (57) or Muted Trumpet (59): four notes descending by semitone, e.g. Bb3 A3 Ab3 G3, the first three
  dotted-8ths, the last 1-2 beats long with strong vibrato. Peanuts teacher uses the same mute.
- **Air horn.** (09) Dancehall selector sound; signature = slow pitch bend downward. Ours: Brass Section
  (61) + Synth Brass (62) in octaves, a held note then 2-3 stepped notes falling a semitone each, or
  three rapid repeats (bwaa-bwaa-bwaaa).
- **Wrist sound.** (09) A long kick + an A minor chord + fast wah. Ours: kick (36) + Am triad on Rock Organ
  (18) or Lead 2 saw (81) with tremolo-like re-triggered 32nds alternating vel 60/110 (approximates the
  wobble; true wah needs a filter).
- **Vine boom.** (09) Layered metal/door hits with close + room mics, compressed. Ours: same-instant low
  hits: Taiko (116) + Timpani (47) + kick (35) + Synth Drum (118), low pitch, global echo.
- **Anime "wow" with sparkle.** (09) A voice "wow" layered with bubbles and sparkles sped up. Ours: a quick
  upward Celesta (8) / Glockenspiel (9) arpeggio + GS bell tree (84) and wind chimes over a Choir Aahs
  swell.
- **Funk breaks need clean, isolated drums.** (14) Breaks became popular because the drums were clean
  and alone. Give drum intros/breakdowns with nothing else playing; they read as "the groove".

## 2. Famous samples and sounds, and how to evoke them with GM

| Sound (video) | Why it works | GM evocation (no copying) |
|---|---|---|
| Funky Drummer break (14) | Simple kick/snare, ghost snares, 16th hats, great touch; ~100 bpm | Template in Rhythm section, ghost vel 25-40, humanise 5-10 ms |
| Think break, Hot Pants break (07, 14) | Funk breaks that become DnB/breakbeat when sped up | Same funk template at 165-175 bpm, snare rolls, crash 49 every 8 bars |
| Impeach the President (07) | Loose, relaxed, slightly sloppy kit: "ch boom ch puff chicky boom" | Kick 0, 7, 10; snare 4, 12; open hat 2; loose timing |
| Apache bongo intro (14) | Long solo bongo break before the melody | 2-4 bars bongos 60/61 + congas 62-64 alone, then theme on Electric Guitar clean (27) |
| Chic "Good Times" bass (14) | Disco bass reused for Rapper's Delight and "Another One Bites the Dust" | Fingered Bass (33), octave jumps, 16th syncopations, ~110 bpm, own notes |
| Show Me Love organ bass (28) | Root+5th organ, short, off-beat, ~120-125 bpm house | Percussive Organ (17) root+fifth on off-beats, kick every 4 steps |
| G-funk whistle (25) | High, glided, legato mono lead, laid-back ~90 bpm | Ocarina (79) / Square lead (80), grace-note glides, muted guitar 16ths |
| ORCH5 / Philly / jet-set / Poison hits (07, 15) | Short orchestral blast, punctuation; "wonky" note combos | Orchestra Hit (55) or Strings+Brass+Timpani stab with a clashing note |
| Darkest Light sax (07) | Solo growling sax riff, travels R->L, easy to loop | Tenor Sax (66) solo riff, vibrato, alternating panned copies |
| ESG "UFO" haunting guitar (07) | Not a lead: atmosphere that fills space | FX 4 atmosphere (99) / guitar harmonics (31) at low vel |
| Mohawks "Champ" shout (06, 14) | One unintelligible word, short, fits anywhere, with echo | One Orchestra Hit / Synth Voice stab per section + global echo |
| 169 "ah" / Pharrell "ah"/ "uh" (06, 07, 18) | Short pitched vocal one-shot played as an instrument in chords | Choir Aahs (52) / Voice Oohs (53) short notes, playing chord tones |
| Loleatta "what", "wow", "oh yeah", Lil Jon "hey" (06) | Vocal shots on or between beats in house/hip hop | Short Synth Voice (54) stabs on step 6 / 14, layered with clap 39 |
| C.R.E.A.M. piano (14) | Looped soul piano phrase | Acoustic Grand (0) 2-bar minor loop, own chords (e.g. im7-bVImaj7) |
| Crazy Frog / Axel F (08) | 130 bpm house, simple synth hook with gaps for vocal ad-libs | Square lead (80) staccato hook, 2-bar call + 1-beat gap fills |
| Korobeiniki / Tetris (09) | 1800s folk song (public domain), driving minor 4/4 | Usable melody directly; Square lead (80) / Music Box (10) |
| Shave and a haircut (04) | Call/response, I -> V -> I, recognisable as rhythm only | Bar 1 steps 0,4,6,8,12; bar 2 steps 4,8; use as fill or door knock |
| Sad trombone, air horn, Vine boom, anime wow, wrist (09) | Universal stingers with fixed gestures | Recipes in Sound choice |
| Mission Impossible (12) | 5/4 makes it tense; in 4/4 it sounds ordinary | 20-step bar, hits 0, 6, 12, 16 on low strings (48) + timpani |
| Super Metroid boss / Balatro / Money (10) | 7/4 made to groove (long-long-long-short, busy syncopation, swing) | Recipes in Rhythm 7/4 |
| Villain/Wilhelm scream (02) | In-joke reused across films | Trivia only; nothing note-level |

## 3. Needs tools we don't have

- **Portamento/glide** (01, 25): approximation = 1-2 chromatic 32nd grace notes into the target; legato
  note lengths touching.
- **Pitch bend (air horn, autotune slides, horse-squeal screeches 19)**: approximation = stepped
  semitone notes in 32nds; vibrato for wobble.
- **Resonant filter sweep (meow 16, "chop it and add a filter" 03/14, wah 09)**: no real approximation;
  closest is choosing a vowel-like patch (Synth Voice 54, Lead 6 voice 85) and velocity swells.
- **Wah effect (wrist sound 09, plunger mute 09)**: rough approx = Muted Trumpet (59) and re-triggered
  32nds with alternating velocity; not a real wah.
- **Attack/envelope control (meow attack 16, Miau envelope 01)**: we only have release. Approx = pick
  slow-attack patches (Strings 49 slow, pads 88-95) or a quiet first note re-struck louder.
- **Vocoder / talk box / harmonizer (30), Vocaloid (21), autotune (27)**: no voice processing; approx =
  Synth Voice (54) chords for vocoder pads, Lead 6 voice (85) for talk box lines.
- **Sampling/chopping/pitching recordings (03, 06, 07, 14, 18, 19)**: not allowed or possible; approx =
  play an original phrase with a similar rhythm, tempo and register.
- **Distortion / bitcrush / "reduce the quality" lo-fi (06, 16, 19)**: none; approx = slower tempo
  (70-80 bpm), Electric Piano 1 (4) and muted, swung, low-velocity parts; octave warp down for murk.
- **Compression / layered recorded impacts (Vine boom 09)**: approx = stack several low GM hits on the
  same start with the global echo.
- **Reverb as a separate effect (fa sound 09, Leslie West shouts 06)**: we only have one global echo;
  use the echo on one-shots, keep dry parts short.
- **Swing quantize (24)**: not a tool gap if starts can be fractional steps; otherwise needs a 32nd or
  triplet grid (swung off-beat at 2.67 of 4 steps).
- **Auto-pan / stereo movement (07 sax R->L)**: pan is per instrument; approx = duplicate instrument at
  different pans and hand phrases between them.
- **Sidechain** (not covered in these videos): roughly short pad notes re-triggered on the off-beat with
  a velocity ramp up from step 0 to step 3 of each beat.

---


Steps are 16ths in a 4/4 bar (0-15; beats on 0,4,8,12) unless a bar length is given. GM program numbers are
0-based (0 = Acoustic Grand). Drum notes are GM/GS kit keys (36 kick, 37 side stick, 38 snare, 39 clap,
42 closed hat, 46 open hat, 49 crash, 54 tambourine, 56 cowbell, 69 cabasa, 70 maracas, 81 open triangle,
82 shaker, 83 jingle bell in GS kits). "(inferred)" means the video showed it by ear and the exact numbers are mine.
Videos with nothing usable: 35 (a beet salad joke), 39 (music only), 45 (FL shortcut).

## 1. Learnings

### Harmony

- **Passing diminished chord between I and ii** (53 "the crunchiest chord"): C -> C#dim -> Dm. Raise the root of
  C by a semitone (C#-E-G) and hold it about 1 beat before Dm. In general, a dim triad a semitone below any target
  chord's root leads strongly into it (C#dim->Dm, F#dim->G, G#dim->Am).
- **Only three dim7 chords exist** (53): Cdim7 = C-Eb-Gb-A, C#dim7 = C#-E-G-Bb, Ddim7 = D-F-Ab-B. Every other dim7
  is an inversion of one of these. Recipe: between two chords of a plain progression, put each of the three dim7s
  in turn for the last beat (steps 12-15) and keep the one that sounds best. That gives a jazzy feel with no theory work.
- **Falling minor-third arpeggio = "cartoon character in trouble"** (53): run down a dim7 in 16ths or triplets,
  e.g. A5-F#5-Eb5-C5-A4-F#4..., on strings tremolo or piano. Good game cue for danger or a pratfall.
- **Minor 7 everywhere** (58 "the objectively best chord"): m7 = root, +3, +7, +10. Example loop: Cm7 - Gm7 - Fm7
  (one bar each). The 7th softens the minor ("less minor, easier to accept"), and almost any melody note in
  the minor pentatonic fits over it. Inversions are fine.
- **Major 7 for the "house" sound** (58): maj7 = root, +4, +7, +11. An all-maj7 loop (e.g. Cmaj7 - Fmaj7 - Ebmaj7 - Abmaj7)
  is the classic deep-house/lounge colour. An all-plain-major version sounds "stupidly positive"; adding 7ths removes that.
  In mixed progressions, add the diatonic 7th to every chord (I maj7, ii m7, IV maj7, vi m7) as a default upgrade.
- **Static melody over moving chords = free extensions** (54 "you heard this in Billie Eilish music"): with chords
  D then Bm, a repeated A-C#-D(-A) motif gives Dmaj7 colour on D and Bm9 on Bm. Rule: pick 2-3 notes that are
  chord tones of chord 1 and the 3rd/7th/9th of chord 2, and repeat the motif unchanged across the change.
  This is more memorable than a melody that chases each chord.
- **Single-note cling for the last chorus** (54): lead holds or repeats one pitch over 4+ changing chords, which
  gives a "desperate" or "pleading" feel. Use it for the climax of a sad theme.
- **Bass pedal for bridges** (54, Wings "Let 'Em In" cited): keep the bass on one note (usually the tonic or the
  5th) while the chords above change for 4-8 bars. Tension builds and is released when the moving bass returns in the
  next section.
- **Chromatic approach chord ("+1 trick")** (44 "the +1 pitch trick"): play the target chord one semitone LOWER
  for a short moment, then the real chord, which sounds jazzy. We have no glide, so: the -1 chord as a 1/32-1/16 grace
  (0.5-1 step) at velocity ~70% of the main chord, right before it. Use it on the last chord of a 4-bar loop for variation.
- **Final chorus key change +1 semitone** (44): transpose the whole last chorus up 1. Insert one bar of the new key's
  V (or just drop the drums for 2 beats) if it feels abrupt.
- **Avoid overlapping long chord tails** (59 "you can chop it up"): long reverb-like chord tails clash when
  they overlap. With long release on pads/strings, end each chord exactly when the next starts (or shorten
  release) so tails don't smear; sound "big" with octave doubling instead.

### Melody

- **Diatonic thirds harmony** (43 "harmonies, easy!"): second voice 3 scale steps (a diatonic third: 3 or 4
  semitones as the scale gives) above or below the lead. A sixth (third inverted, 8 or 9 semitones) works too and sounds more open.
- **Fix clashes by switching interval** (43): parallel thirds sometimes hit a note outside the chord; on that note
  move the harmony to a 4th or 5th (similar motion), then go back to thirds.
- **Oblique motion** (43): one voice holds or repeats one note while the other moves. Easy counter-line: hold the
  5th of the key on strings while the lead moves.
- **Contrary motion** (43): the second line moves opposite to the lead (lead up a step, harmony down a step).
  Works for instruments too, e.g. bass walking down while melody climbs. A "response" phrase works too:
  harmony answers in the gap after the lead phrase (call and response).
- **High notes are memorable** (38 "every trick to EAR CANDY"): same motif sung an octave down is less catchy.
  Put the hook's peak note in the upper register (above C5) and keep low passages for verses.
- **Triplets in a straight beat feel like "reaching"** (31 "music's most addictive rhythm"): over an 8th/16th
  beat, give one melody figure a triplet (3 notes in the space of 2 8ths = notes at steps 0, 1.333, 2.667 of the beat).
  Use them sparsely (one per 4 bars) so they hit harder.
- **Triplet rap flow** (31): 3 syllables per beat, 12 per bar ("Liber-ty grav-i-ty on-ly on Sat-ur-day").
  For instruments: a 12-pulse riff on a muted/plucked sound over a straight kit.
- **Two lovers, two melodies** (42 "how to make love music"): two contrasting instruments (e.g. flute 73 and
  clarinet 71, or accordion 21 and violin 40) each play their own melody at the same time, interleaving so one
  moves while the other holds (oblique) and meeting in thirds at phrase ends.
- **Word painting** (32 "one detail made Despacito huge"): make the music do what the title or scene says
  ("slowly" sung slowly). Game version: a "falling" cue descends, a "rising" cue climbs, a "pause" theme holds still.
- **Use public-domain melodies** (38): classical melodies (Chopin etc.) are free to quote; folk/old carols (48) too.
  Useful for quotes and nods.
- **Lead can double as bass** (57 "how to BASS"): try the lead melody 2 octaves down as the bass line (simplify
  to roots on the beats if it gets busy).
- **Semitone trills and ornaments** (44): small trills between the note and a semitone neighbour (32nds,
  4-6 notes) bring a static line to life. Sax/brass/vocal lines should approach notes from a semitone below
  rather than land dead on (grace note, 1/32, lower velocity).

### Rhythm and groove

- **Triplet groove** (31): bar = 12 steps (3 per beat). Shuffle feel = hits on triplet positions 0 and 2 of each beat
  (skip the middle). Switching the hats from 8ths to triplets at the same BPM sounds like a tempo change: use it
  to change section energy without changing tempo.
- **Offbeat drive** (34 "the undeniably best rhythm"): put hats/bass/chords on the "and"s: steps 2, 6, 10, 14.
  Offbeat bass (octave-jumping on 2,6,10,14) is the "goofy/dance" bounce.
- **Reggae skank** (34): guitar (or organ) chord stabs on 2, 6, 10, 14, short (1 step). Optional muted downstroke
  on 0, 4, 8, 12 using Muted Guitar (28) at velocity ~40 and open stab (Clean Guitar 27 / Jazz 26) at ~90 on the upbeat.
- **Downbeat illusion intro** (34, Miike Snow "Animal" cover): open with offbeat chords alone (steps 2,6,10,14)
  so listeners hear them as downbeats; when drums enter on 0/4/8/12 the beat "flips". Strong 2-4 bar intro trick.
- **Syncopation by nudging** (55 "when the beat hits.. wrong?"): move a melody note or chord one 16th early or
  late off the beat. Whole-pattern trick: shift an entire pattern one 16th left (every hit at step n-1) and
  keep what sounds good.
- **Bar anticipation** (55, a Beatles/Black Eyed Peas example): start every bar's chord or riff on step 15 of the
  previous bar instead of step 0. It pulls the song forward. Keep the kick on 0 so the pulse is clear.
- **Techno syncopated pluck** (55): four-on-floor kick (0,4,8,12) plus a short pluck NOT on the beats, e.g.
  steps 3, 6, 11 (or 2, 7, 10, 13) (inferred). Putting the pluck on the kick steps "adds nothing".
- **Emphasise rather than move** (55): keep a straight 16th line but accent velocity on syncopated steps
  (e.g. vel 110 on 3, 6, 10, 13; vel 60 elsewhere).
- **Rhythms from delay times** (55): a dotted-8th echo (every 3 steps) or triplet echo against the grid gives
  cross-rhythms. Write them as notes: 3-step pattern 0,3,6,9,12 (then 15 or restart) at decreasing velocity.
- **Reggaeton / dembow** (32): kick 0,4,8,12; snare on 3, 6, 11, 14 (inferred standard). Despacito is ~89 BPM.
- **Amen-style break** (33): see section 2. Base = kick on the beat area, snare fills the gaps, ride/hat 8ths.
- **Split long bass notes** (57): a whole-note root becomes 8ths or 0,3,6,8,11,14 pattern on the same root. Shorter
  note lengths (staccato, ~60% of step gap) groove more.
- **Root on 1, then play** (57): bass lands on the chord root at step 0 of every bar; after that use chord tones,
  octave jumps (root, root+12 on offbeats) and steal the piano's rhythm.
- **Humanize** (57): random velocity +-8 and timing +-5-10 ms (or +-0.05 step) on bass and keys. Subtle but grooves.
- **Muted guitar plucks** (49 "how to GUITAR"): four short notes at the start of a bar (steps 0,1,2,3, length
  0.5 step) on Muted Guitar (28), velocities varying e.g. 100, 70, 85, 60.
- **Strum** (49): don't start chord notes together; offset each string by 10-25 ms low to high (downstroke) or
  high to low (upstroke); bigger offset for a slow, lazy strum. Same trick for electric piano (4/5).
- **"Chicka-chicka"** (49): very short muted ghost notes (Muted Guitar 28, vel 35-50, length 0.25 step) between
  the main strokes, e.g. main chords 0, 6, 8, 14 with ghosts on 2, 3, 10, 11. Muted ghosts fit any key.
- **Swing for Christmas/oldies** (48 "how to make every christmas song ever"): delay every off-8th to 2/3 of the
  beat (step 2 -> 2.67). Bouncing guitar/piano shuffle in swing gives the Mariah Carey "All I Want..." pocket.
- **6/8 slow ballad** (42): for the slow-dance love genre, drop BPM (~60-70 dotted-quarter) and use 6/8:
  piano triplet chords on every 8th, bass on 1 and 4, snare on 4 (inferred doo-wop/50s ballad).

### Arrangement and ear candy

- **The pre-chorus gap** (32): after the build, go silent and push the chorus downbeat later: insert an extra
  1-2 beats (e.g. a 2/4 or 3/4 bar) of near-silence; tempo stays the same. Optionally sing/play the first chorus
  phrase at half speed. Silence + a pushed downbeat makes the chorus feel new.
- **Transitions from your own parts** (36 "make the smoothest song jumps"): instead of a generic riser, use
  existing elements: a drum fill (snare 16ths with velocity ramp 50->120 over the last bar), a bass run into the
  next root, or a lead pickup.
- **Breaks** (36): remove some elements (often drums + bass) for 1-4 bars, then bring them back. Breaks can be 1 beat.
- **Stutter repeat** (36): in the 4th bar of a phrase, cut it and repeat its first beat 4 times (or first half
  twice) before the next section. In code: copy notes of steps 0-3 to 4-7, 8-11, 12-15.
- **Fade-in swell** (36): bring a section in with rising velocity across 2-4 bars (vel 30 -> 100) plus the
  global echo; this stands in for the "reverb + low-cut filter sweep" EDM build.
- **High "sparkle" on bar 1** (38): one short high note (glockenspiel 9, celesta 8, music box 10, or a crash +
  a high piano note) on step 0 of the first bar of a section, with echo. Use it sparingly (every 8 bars, not every
  bar), "so we long for it more".
- **High string drone in the bridge** (38): a sustained high note (strings 48/49 at C6 range, vel ~60) or a
  repeating high note binds a section together.
- **Arp sparkle at bar end** (38): take the chord, transpose +24, play it as a fast 16th/32nd arpeggio only in
  the last beat of the bar (steps 12-15), led in by a tiny 32nd repeat "drill" on one note. Blend at low velocity
  with echo.
- **Arp "opening door"** (38): lengthen the arp notes gradually while it plays (note length 0.5 -> 2 steps over
  2-4 bars). The same effect as raising decay.
- **Pitch-up from an octave below** (38): start a note or chord 12 semitones low as a fast grace (1/32) and land
  on the real pitch. Without glide, use a 3-4 note rapid run (root-12, +5, +7, root) in 32nds.
- **Genre stock licks** (38): borrow established instrument clichés: bass slide (fretless 35), trombone
  (57) slides and blats, the cowbell rhythm (56) e.g. steps 0,3,6,8,10,12,14 (inferred). Don't over-complicate.
- **Echo throws on single notes** (38): echo only one word or note. With one global echo, write the echoes as
  notes: copy the note at +3 steps (dotted 8th) and +6 steps with velocity x0.6, x0.35, panned alternately L/R.
- **Real-life atmosphere** (38): GM SFX as a bed: Seashore 122, Bird Tweet 123, Telephone 124, Helicopter 125,
  Applause 126, Breath 121; GS variation banks add rain, wind, footsteps, dogs, thunder etc. Low gain, background.
- **Christmas kit** (48): sleigh bells as constant percussion (jingle bell 83, or tambourine 54 + shaker 82
  on 8ths or 16ths; on "every Christmas song ever, even ones not about Christmas"); glockenspiel 9 doubling the
  vocal melody; a glock gliss (fast 32nd run up the scale over 1 beat) at phrase end; church bells (Tubular Bells
  14) for simple melodies (rich overtones = keep the line simple, mark the beat); Voice Oohs 53 for cozy background,
  Choir Aahs 52 for majestic moments.
- **Love-song kit** (42): tiny piano arpeggio (Grand 0) for the classic ballad, Electric Piano 4/5 for R&B,
  accordion 21 for "dripping with desire" continental romance, legato strings 48/49 for the heartfelt bridge
  (overlapping note ends by ~10 ms, melody on top), tenor sax 66 for a passionate solo.
- **Vocal pads in beats** (47 "your beats NEED vocals"): weave voices as an instrument: Voice Oohs 53 / Synth
  Voice 54 / Choir Aahs 52 low in the mix behind the beat. Widen with a "really short delay" = duplicate the part
  panned hard L and R with one copy 10-20 ms late (Haas). Chop: short 1-2 step syllable notes in a rhythm.
- **Vocal-chop synth** (56 "make the synth from the moo"): melody played on Voice Oohs 53 / Synth Voice 54 with
  short notes, plus "vocal chords" (3-note voicings on Choir Aahs 52 in a rhythm such as 0, 3, 6, 10, 12).
- **Stacks** (60 "the vocal trick to like yourself"): a doubled line sounds more pro than one. Stack the same
  melody on 2-3 instruments (e.g. flute 73 + violin 40 + oohs 53) with timing tightly aligned (syllables in sync:
  no copy more than ~10 ms off) and pan them apart; add a third-above harmony as a 4th layer.
- **Kick balance** (41 "My Song Got Exposed by a Playlist"): a kick far louder than everything sounds fine in
  headphones but takes over on big speakers. Keep kick gain within a few dB of the bass/lead peaks.

### Sound choice

- **Orchestra hit** (40): GM has it: Orchestra Hit 55. Or build one: Brass Section 61 + Alto Sax 65 + Strings 48
  + crash 49, same chord in 2-3 octaves, all staccato (length ~1 step, vel 110-127). Use as stabs on 0 and 3 or as
  the melody of a dramatic 80s cue.
- **Slap bass only on the slaps** (57): fingered bass 33 for the main notes; the octave-up "slap" notes on
  Slap Bass 36/37 as a separate instrument (a slapped note sounds different, not just higher).
- **Muted guitar as rhythm glue** (49): Muted Guitar 28 for plucks and ghost strums; Fret Noise 120 at very low
  gain occasionally between chords for realism. Double-track: two guitar instruments panned L/R, second one 5-15 ms
  late and with slightly different velocities.
- **Brass that "tries its best to be a trumpet"** (37): Synth Brass 62/63 or Brass Section 61 for the "rat"-style
  beat lead: lots of semitone grace notes into notes (no real bends, see section 3).
- **Rat-beat recipe** (37 "how to RAT beat"): synth brass lead with constant semitone approaches; chords on EP 4
  or synth brass in a short rhythm, e.g. 0, 3, 6, 10, 12 (inferred); bass = root on beats, jump to another chord
  tone in between (root on 0/8, 5th or 10th on 4/12); four-on-floor kick, rimshot/side stick 37 pattern or kick-clap,
  shaker 82 on 16ths; then lower the tempo of the whole thing (e.g. 128 -> 100 BPM, the "slowed" pass) and add echo.
- **Sax growl** (42): no growl in GM; Tenor Sax 66 at max velocity (brighter sample layer) with vibrato on, or
  layer it with a quiet Overdriven Guitar 29 an octave down.
- **Bells for simple melodies** (48): bells with many overtones (tubular 14, church bells in GS variations) only
  suit uncomplicated melodies (mostly quarter notes, few chords).
- **Velocity as tone** (49): many soundfont presets switch to a brighter/harder sample at high velocity; use
  vel 120+ for "attack" notes and 60-80 for soft ones instead of a filter.
- **High melody, thin low end** (54): when a high melody plays over everything, keep its instrument out of the
  bass range (no octave-below doubling under C4) so it doesn't muddy the chords.

## 2. Famous samples and sounds discussed

- **Amen break** (33): The Winstons "Amen, Brother" (1969), drummer G. C. Coleman, about 6 seconds, ~136 BPM
  originally; slowed in hip-hop (N.W.A "Straight Outta Compton"), sped up to 160-175 BPM in jungle/drum and bass.
  It works because it is only drums (great kick, snare, crash), the base is simple (kick on the beat area, snare
  filling gaps) and the 16th ghost snares give it swing. Evoke (inferred approximate pattern, write it fresh):
  ride/closed hat on 8ths; bars 1-2 kick 0,2,10,11 snare 4,7,9,12,15; bar 3 kick 0,2,10 snare 4,7,9,14;
  bar 4 kick 2,3,10 snare 1,4,7,9,14 with crash 49 on 10. Ghost snares (7, 9, 15) at vel 50-60, main snares 110.
  At 170 BPM with a dark low bass (Synth Bass 38/39, whole notes) it is jungle. Chop variations: reorder the
  four beats of a bar (e.g. beat order 1,1,3,2).
- **Despacito pre-chorus gap** (32): ~89 BPM reggaeton, dembow kick/snare, Puerto Rican cuatro guitar. The famous
  bit is silence before the chorus with the chorus shifted late so "des-pa-ci-to" is sung slowly at the same tempo.
  Evoke: dembow (kick 0,4,8,12, snare 3,6,11,14) + Nylon Guitar 24 or Mandolin-like plucks (GS variation of 25/24)
  in 16ths; at the drop insert an extra 2 beats of rest and play the first chorus motif in 8ths instead of 16ths.
- **Orchestra hit / Fairlight ORCH5** (40): from Stravinsky's Firebird (1910), sampled into the Fairlight CMI as
  preset "ORCH5"; 80s pop staple. A full orchestra smashing one chord, staccato. Evoke: GM 55, or the layered
  recipe in section 1 (brass + sax + strings + crash, several octaves, ~1 step long).
- **Sleigh bells / church bells / glockenspiel / swung guitar** (48): the four Christmas markers. Sleigh bells
  as constant 8th/16th percussion, bells marking a simple tune, glock doubling the melody with a gliss at the
  end, swung guitar shuffle (Mariah Carey "All I Want for Christmas Is You" pocket). All available in GM/GS.
- **Reggae skank** (34, Bob Marley and the Wailers): muted downstroke, open upstroke on the off-8ths. Evoke with
  Muted Guitar 28 on 0,4,8,12 (vel 40) + Clean Guitar 27 chord stabs on 2,6,10,14 (vel 90, 1 step long),
  organ 16/17 doubling the stabs.
- **Disney "character in trouble"** (53): falling arpeggio of minor thirds (dim7). Pizzicato strings 45 or
  xylophone 13 in fast 16ths/triplets, descending 1-2 octaves.
- **Billie Eilish "Birds of a Feather"** (54): D - Bm with an unchanging A/C#/D motif, giving Dmaj7 then Bm9.
  Evoke with our own motif (different rhythm and contour) on the same harmonic principle.
- **Wings "Let 'Em In"** (54): bass pedal under moving chords. Evoke: bass repeats the tonic in quarters for a
  whole bridge.
- **Childish Gambino "Redbone"** (57): slow funk bass with a slight slide into notes. Evoke: Fretless 35 or
  Fingered 33 with semitone-below grace notes at 1/32, slow 6/8-ish groove (~80 BPM).
- **Miike Snow "Animal"** (34): offbeat chords that fool you about where 1 is. Evoke with the downbeat illusion intro.
- **Stevie Wonder / triplet hits** (31): triplet-based grooves; evoke with 12/8 or triplet hats under a 4/4 melody.

## 3. Needs tools we don't have

- **Sidechain pumping**: approximate with pad/chord notes re-triggered on the off-beats (steps 2,6,10,14) or
  starting each beat at vel 40 ramping to 90 via short repeated notes (0: 40, 1: 65, 2: 85, 3: 95).
- **Low-pass / high-pass filter and sweeps** (50, 36): no real approximation of the timbre; stand-ins:
  velocity ramp (brighter sample layers), adding instruments/octaves over 4-8 bars ("opening"), or thinning to one
  high instrument for an "outside the club" break (muffled feel = only low instruments, soft velocity).
- **Filter modulation / resonance / LFO wobble** (50): rough stand-in with rhythmic re-triggered short notes with
  pattern velocities (e.g. 16ths at 100,50,80,50) and vibrato for wobble.
- **Pitch glide, slides, bends** (44, 37, 57): no glide; approximate with 1/32 grace notes a semitone (or octave)
  below, or a fast chromatic run. Engine vibrato covers sustained wobble only.
- **Tape stop** (38): rough approximation: a quick descending run (e.g. -1, -3, -6, -12 semitones in shortening,
  slowing steps with falling velocity) and then silence; won't sound like a real slow-down.
- **Reverse sounds / reverse reverb** (51): GM Reverse Cymbal 119 is a real built-in reverse swell: start it so
  it ends exactly on the next downbeat (~1-2 beats before). Reverse chord swell: velocity crescendo of repeated
  32nds into the downbeat. Reversing a MIDI melody (retrograde) is fully possible, as an idea generator.
- **Bitcrusher / lo-fi** (52): none; stand-ins are Square Lead 80 / chiptune-style arps, or GS 8-bit-like
  variation presets if present.
- **OTT / compression / saturation / distortion** (37, 47): none; Overdriven 29 / Distortion Guitar 30 for grit,
  flatter velocities (90-110) for a "compressed" feel.
- **Formant shift / autotune / voice converter** (47, 60): none; use Voice Oohs 53 / Synth Voice 54 / Choir 52
  in different octaves for "different voices" (up an octave = children's choir feel, down = big EDM voice).
- **Chopping a reverb/vocal/audio sample** (56, 59): no external audio; re-create by writing short notes on voice
  or pad presets (vocal chop = 1-2 step notes on oohs).
- **Delay on a send with its own effects/automation** (38): one global echo only; write manual echo notes
  (copies at +3 steps, velocity x0.6, alternating pan) for per-note throws; "morphing" delays are not possible.
- **Stereo short-delay widening** (47): possible: duplicate part, pan L/R, offset one copy 10-20 ms.
- **Off-grid timing for the Despacito gap** (32): possible in code: just shift later notes by the gap length or
  add an odd-length bar.
- **Mixing levels / loudness balance** (41): per-instrument gain exists; render and compare peak levels of kick
  vs the rest rather than trusting headphones.

---


Source: 31 auto-caption transcripts in scratchpad/g3. They are short (most under 60 s), and a lot of
it is FL Studio UI, sponsor reads (ACON noise reducer, the voice-AI tool, sample packs) or
mixing-plugin talk. Videos 63, 71, 75, 85 and 69 have no music content (sample-pack ad, a "tutorial
beat" plug, FL theme colours, shortcut lists). The rules below keep what the videos say and turn it
into note-level numbers. Where a number (step position, velocity) is my translation and not said in
the video, the line is marked (tr.).

Grid: 16 steps per 4/4 bar, step 0 = downbeat, beats on 0/4/8/12, offbeat 8ths on 2/6/10/14.
Velocity 0-127. GM program numbers are 0-based (0 = Acoustic Grand); drum numbers are GM drum-map keys (36 = kick).

## 1. Learnings

### Harmony

- Harmony line = a copy of the melody shifted by a third, and the size of the third changes from note
  to note: major third = +4 semitones, minor third = +3. Never shift the whole line by a fixed +4 (the
  video plays that: "sounds awful"). Rule: for every melody note, take the note two scale degrees up
  in the song's key. That gives the right mix of 3 and 4 semitones by itself. (70 harmony tricks for ALL producers)
- Use the interval to set the mood: a third above sounds "emotional", a fifth (+7, or two scale steps
  below the 3rd-above voice) sounds "neutral" and open. A fifth-only harmony works well under a
  heroic or empty theme; thirds work for warm or sad ones. (70)
- Beginner-safe harmony: harmony notes only from the chord tones of the chord under them (root, 3rd,
  5th), not passing tones. Building up: root voice -> add a fifth voice -> add the third voice ->
  "build the entire chord chunks" (block chords that move in the melody's rhythm). (70)
- Choir stack from one line: put the 5th voice on a different timbre/register from the root voice (the
  video turns a male root into a female 5th). GM: root on 53 Voice Oohs, 5th an octave up on 54
  Synth Voice or 52 Choir Aahs, pan them apart (tr. -25/+25). (70)
- Major-to-minor colour change by moving ONE note: hold a major triad, slide only the third down a
  semitone (C-E-G -> C-Eb-G). No glide in our engine, so: end the E early and start the Eb right
  after (legato, overlapping 1 step) while root and 5th keep ringing. Good for "the moment it turns
  sad". (84 how to ACTUALLY pitch bend)
- Try the whole tune in another key: "pitch everything down but the drums" gives a fresh feel when you
  are tired of a song. In code: transpose all melodic tracks -2 to -5 semitones (or +2) and audition;
  drums untouched. (90 Do this when you're stuck..)

### Melody

- Call and response: split a melody into A (call) and B (answer), each typically 2 bars (tr.), and
  give B either (a) the same line, (b) a slight variation (same rhythm, last 1-2 notes changed, e.g.
  call ends on scale degree 2 or 5 = open, answer ends on 1 = closed), or (c) a purely rhythmic
  answer (same rhythm on a drum or a muted stab). (78 the melody trick to make it catchy)
- Make the answer a different instrument: call on lead, answer on choir. GM: call on 73 Flute or
  81 Saw Lead, answer on 53 Voice Oohs / 52 Choir Aahs at an octave or a third above. The video's
  example is a solo male line answered by a female choir. (78)
- Duet/ad-lib thinking: two voices taking turns, or a short ad-lib filling the gap at the end of each
  phrase (steps 12-15 of the phrase's last bar). (78)
- "Baby notes": add 1-3 very short, quiet notes before or after main melody notes. Rule (tr.): a grace
  note 1/32-1/16 long (0.5-1 step), velocity 40-55% of the main note, a scale step above or below,
  placed just before the main note or in the gap right after it. "The difference between robot and
  natural." (73 use BABY notes)
- Melodies need gaps: "giving breathing space is especially important when forming melodies". Rule
  (tr.): in every 2-bar phrase leave at least 4 steps of rest; a phrase that fills all 32 steps is
  too much. (81 the DELETE trick)
- Octave swoop at the start of a long note: the pitch starts 12 semitones low and curves up to the
  target ("cool floating thing"); an octave up also works, also on melodies. No pitch bend here, so
  approximate (tr.): a 1-step note an octave below at velocity ~50 right before the long note, or two
  quick notes at -12 and -5 leading into it. (62 the TWELVE tone pitch)
- Random-scale idea mining: generate random notes in a scale (the video uses Dorian), keep only the
  best first second or two, loop it. In code: seeded random over D Dorian (D E F G A B C), 8 notes of
  1-2 steps, keep the best 4-note cell and repeat it. Dorian's raised 6th (B in D Dorian) is what
  makes it sound "cool" and not plain minor. (86 how to randomize a song..)
- Reuse old material: take fragments (1-4 notes) from an older song of ours, re-pitch them (octave up
  and down, other degrees) and rearrange them as a new riff over new drums. (61 you should sample your old songs)

### Rhythm & groove

- Hi-hats are the groove engine: no hats = dull. Start from 8ths (steps 0,2,4,...,14), then try
  hats only on offbeats (2,6,10,14) for a house push. The video's "every fourth" vs "moved back"
  comparison: hats on 0/4/8/12 feel static; moving the same hats off the beat moves it forward.
  (64 the inarguably best drum sound..)
- Hat velocity must vary; flat velocity is "too harsh, a real drummer wouldn't play it like this".
  Recipe (tr.) for 8ths: on-beat 100, offbeat 70; 16ths: 0/4/8/12 = 100, 2/6/10/14 = 80,
  odd steps = 50-60, plus +-6 random. (64)
- Open hat for life: one open hat per bar or per 2 bars, e.g. on step 14 (just before the next
  downbeat) or on the offbeat 6. GM drums: 42 closed, 46 open, 44 pedal. (64)
- Open hat must be choked by the next closed hat (real kit behaviour; "cut itself"). In code: end the
  open-hat note where the next closed hat starts (length 1-2 steps), never let it ring under the
  closed hat. Same for bass: a new bass note must cut the previous one, overlapping low notes are
  "especially ugly". (79 it hits hard on the feel of your music)
- New section feel in one move: swap the hat for a ride (GM 51 Ride Cymbal 1, 59 Ride 2, 53 Ride
  Bell for accents) with the same pattern. Good verse -> chorus change. (64)
- Layer shakers (GM 82 Shaker, 70 Maracas, 69 Cabasa) and tambourine (54) on top of the hats, panned
  out (tr. shaker -40, tambourine +35). Several small loops together "create sweet movement";
  the video says to almost excessively add groove loops. (64)
- Hat fills by note repeat: 8th repeats, triplet repeats (6 per beat = 1/24 notes) or fast trap
  rolls (1/32 = half-step). Trap roll recipe (tr.): on beat 4, steps 12-15 as 8 notes of half a
  step, velocity ramping 50 -> 100. (64)
- Tail length is feel: short ("chugga chugga", tight) vs long releases. A matter of milliseconds.
  For chugging rhythm parts use short notes (0.5-1 step) and a short release on the instrument; for
  backbeat hats/clap use "a bit of a tail, semi-open"; for rolls use the shortest hat. (79, 64)
- Ghost notes = notes so short and quiet you barely hear them; they act as percussion.
  Recipes (tr.):
  - Chord stab: shorten a chord from 2 steps to ~0.25-0.5 step so "it barely sounds like a chord";
    place stabs on 3, 6, 10 between the main hits, velocity 45-60.
  - Bass: ghost octave notes (root +12) at 0.5 step, velocity 50, on the 16th before a main hit.
  - Guitar (GM 28 Electric Guitar muted, or 27 clean with very short length): muted ghosts filling
    the 16ths between chord hits, velocity 35-50.
  - Drum fill: the "runner-up" notes before the final hit at lower velocity (e.g. snare 16ths on
    12,13,14,15 at 60,70,80,110). Same-velocity fills sound robotic. (73)
- Humanize: shift notes off grid slightly and vary velocity. Claps/drums that are not exactly on the
  beat groove more. Recipe (tr.): timing offset random +-5-15 ms (or +-0.05 step), clap/snare up to
  +10-20 ms late (laid back), velocity +-8. "Within limits". (82 make it instantly groove)
- Rhythmic answer: a call can be answered by a rhythm alone (e.g. a melody bar answered by 3 tom hits
  on steps 10, 12, 14). (78)
- Re-chop a sustained part into straight 8ths and duck them (see section 3): turning a pad into 8th
  notes (steps 0,2,4,...,14) "gets flowy" over a 4-on-the-floor kit. (80 All producers should learn this sidechain)

### Arrangement & ear candy

- The delete trick: once a groove works, mute layers instead of adding more. Use silence before the
  main part to build suspense: e.g. drop drums and bass for the last 1-2 bars before a chorus, keep
  only the pad or melody. Fewer elements = the best parts get noticed. (81)
- Drop the bass before the chorus: remove all bass (bass instrument + kick) for the last bar (or last
  2 beats) before the chorus, so the chorus downbeat hits harder. (68 one click creative automations!)
- Make a gap feel bigger with a long echo/reverb tail: the last note before the silence rings out
  into the gap. With our global echo: let one note (or the last chord) sound alone with echo, then
  silence until the downbeat. (81)
- Narrow-then-wide before a chorus: pan everything gradually toward centre during the last 2-4 bars
  of the build, then at the chorus pan layers wide again (doubles L/R). In code: pan per note,
  pre-chorus shrinks pans to 0, chorus restores e.g. -60/+60. (76 crucial mixing trick)
- Pan for space, not only volume: spread layers slightly left/right so they stop fighting the centre
  (lead/vocal). Doubles and backing voices panned out "subtle but nice" (tr. -30/+30). Keep kick
  and low bass at pan 0. (76)
- Tremolo = fast volume change, best on chords; sync to tempo. Note-level version: re-trigger the
  chord as 16ths (or 8th-triplets) with velocity alternating high/low (e.g. 90,55,90,55). GM 11 Vibraphone
  and 4 Electric Piano 1 (Rhodes) suit this. (74 everyone should learn this effect..)
- Vibrato = pitch wobble, gentle = emotional. Use the engine's vibrato lightly on sustained leads and
  strings; strong vibrato sounds "wonky". (74)
- Lo-fi detune: a slow pitch drift (tape wobble). Approximation: slow, shallow vibrato on keys/pads,
  plus a second copy of the part slightly detuned if the engine allows, or one copy an octave apart
  at low gain. (74)
- Panning motion: auto-pan "fan" effect, a part sweeping L-R. Note-level: per-note pan that
  alternates or sweeps (e.g. an arpeggio with pans -50, -15, +15, +50 repeating). (74)
- Delay on one word only: echo just the last note of a phrase, not the whole line ("tell the delay
  exactly which word"). If echo is global: imitate it by hand with 2-3 copies of the last note at
  1/8 or dotted-1/8 spacing (3 steps), velocity 60%, 35%, 20%, optionally panned L/R alternating.
  (87 this delay trick is essential..)
- One-dimension variation: a later section can repeat a known part with just ONE thing changed (the
  "sped-up/slowed songs" idea: we like recognising things, one change feels fresh). Options for us:
  same melody an octave up, a different instrument, half-time drums, or transposed +-2. (72 why TikTok sped up songs are actually good)
- Noise/ambience bed for atmosphere: a quiet background layer (rain, wind, room) under the music,
  "not exaggerated". GM: 122 Seashore, 123 Bird Tweet, 126 Applause (as rain/crowd), 121 Breath Noise,
  set gain low (tr. 15-25%) and long notes. (67 noise is ACTUALLY useful)
- Scene noise as storytelling: "sitting in a car, lost in a jungle, haunted house" from noise layers.
  GM 122 Seashore (surf/wind), 123 Bird Tweet (jungle), 119 Reverse Cymbal / 98 FX Crystal / 102
  FX Echo drops (haunted). (67)
- Riser/build from noise: white-noise sweep before a drop. Approximation: GM 119 Reverse Cymbal ending
  on the downbeat, or 122 Seashore with velocity ramp up over 2 bars. (67)
- "Rewind" riser (reversed tape stop): a short pitch-up into the section start. Approximation: a quick
  chromatic or scale run upward over the last 4 steps (steps 12-15, 2 notes per step), velocity
  ramping up, on a synth lead or strings. (88 crucial tip for SOME music producers)
- Voice adds a lot even in instrumental music: even a few breaths or "ooh" notes. GM 53 Voice Oohs,
  52 Choir Aahs, 91 Pad 4 (choir), 121 Breath Noise for a breath before a phrase. (83 get into vocals EVEN if you're shy)
- Backdrop vocal pad: long, flat, "inhuman" sustained vowel tones stacked in harmony (root, 3rd, 5th,
  plus octave doubles), no expression. GM 53 Voice Oohs / 52 Choir Aahs / 91 Choir pad,
  whole-bar notes, constant velocity ~70. (89 All producers should do this)

### Sound choice

- Ride vs hat sets the section's feel; shakers and tambourine complement hats. (64)
- Short vs long tail is a sound choice: choose release per instrument to taste; for punchy riffs
  short; set release long only when the part should blur on purpose. (79)
- Don't let the drums dominate (EDM/house habit): drums were 3-4 dB too loud in his old songs.
  For game music: drum gain about 0.7x of what feels "punchy" on first listen (-3 dB = x0.71). (91 all edm people make this mistake)
- Layer a part with noise for richness: synth + quiet noise layer. Approximation: double a lead with
  GM 121 Breath Noise or 122 Seashore at very low gain, same rhythm. (67)
- Sub bass doubling: double the bass line one octave down on a soft sub. GM has no pure sine; use
  38 Synth Bass 1 or 33 Electric Bass (finger) one octave lower at low gain, notes legato
  and overlapping slightly for the "slight portamento" feel. (86)
- Lo-fi keys: Rhodes (GM 4 Electric Piano 1) or 0 Acoustic Grand with gentle vibrato and a bit of
  ambience. (74, 80)
- House kit: house kick = GM 36 Bass Drum 1 on 0/4/8/12, clap 39 on 4/12, open hat 46 on offbeats
  2/6/10/14. (61, 80)

## 2. Famous samples / sounds discussed

- "Happy Birthday" (opening interval): used as the ear reference for a major third (the leap
  in the first phrase). Use it only as an ear check; nothing to copy. (70)
- Rick Astley-style line "never let you down" (78): his example is a sung line answered by a choir
  repeating it. What works: a short 4-6 syllable phrase, same rhythm repeated, answered in a higher
  register by a group. Evoke with GM: lead 53 Voice Oohs or 73 Flute states a 1-bar phrase, 52 Choir
  Aahs answers the same rhythm a third higher with a changed last note. Don't use the actual melody.
- The Wikipedia call-and-response "classic" (78, not named in the captions): the general pattern =
  short call, short answer of the same length. Evoke with a 2-beat call on trumpet (GM 56) answered
  by 2 beats on trombone (57) or alto sax (65).
- Paul McCartney's "Blackbird", recorded outside (67): the point is real ambience (birds, air) under a
  bare acoustic guitar. Evoke: fingerpicked GM 25 Acoustic Guitar (steel) or 24 (nylon) + very quiet
  123 Bird Tweet notes scattered every few bars at low gain. No recording used.
- Vibraslap with reverse reverb (66): a rattle hit preceded by a swelling reversed tail. Evoke: GM drum
  58 Vibraslap, preceded by GM 119 Reverse Cymbal timed to end on the hit.
- House kick + sidechained pad / "lo-fi synth" pumping (80, 61): 4-on-the-floor kick, ~120-126 BPM,
  pads ducking on every beat so they breathe on the offbeat. Evoke: see section 3, pump recipe.
- Lo-fi detune/tape wobble (74): slow pitch drift on keys, 70-90 BPM, swung. Evoke: GM 4 Rhodes with
  slow shallow vibrato, humanized timing, quiet noise bed (122 at low gain), drums laid back.
- Sped-up / slowed + reverb TikTok edits (72): same song with one dimension changed (pitch+tempo up
  ~15-30%, or down with big reverb). Evoke: our own theme re-used at +2..+4 semitones and faster tempo
  for a cheerful variant, or -3 semitones, slower, more echo for a sad variant.
- Synthet's own "Cut Itself" tutorial beat (71) and his chopped old 2022 song part (61): no musical
  detail in the captions beyond chopped re-pitched fragments + house kick + phaser + sidechain.

## 3. Needs tools we don't have

- Sidechain ducking (80): approximation exists. Re-trigger pad/chord notes per 8th or per beat and
  shape velocity so the note right after the kick is quiet and rises toward the next kick (per beat:
  step 0 v40, step 1 v60, step 2 v85, step 3 v100; or start chords on the offbeats 2/6/10/14 only).
  Release short so each note decays before the kick.
- Volume automation / fades (68, 80): approximation exists. Velocity ramps across repeated notes;
  for a fade, re-trigger long notes with falling velocity. No smooth fade inside one note.
- Pitch bend / slide / portamento (62, 65, 84, 86): partial. Fake with grace notes, fast chromatic or
  scale runs (1/32 notes) into the target, or overlapping legato notes. A true glide is not possible.
- Filter sweeps / EQ automation / removing bass with EQ (67, 68): partial. Simulate a "filter
  opening" by adding layers (start with a soft instrument, add a brighter one an octave up), raising
  velocity, or swapping a muted instrument (GM 28) for an open one. Bass removal = just stop the bass
  notes.
- Reverse reverb / reverse audio / bounced reverb tails (66, 77): partial. GM 119 Reverse Cymbal gives
  a swell; a crescendo of repeated quiet notes (v20 -> v90 over 4 steps) into the hit fakes a
  reversed tail. Pre-delay (77) cannot be set on a global echo.
- Tape stop / rewind (88): partial. A descending chromatic run that slows down (lengths 1,1,2,3
  steps) on the same instrument approximates a tape stop; the reversed version is the rising run.
- Tremolo (74): yes, via 16th re-triggered notes with alternating velocity (see section 1).
- Auto-pan / stereo-width automation (74, 76): yes per note (pan per note), no smooth pan sweep
  inside one note.
- Per-word send delay (87): yes by hand (copies of the note), since our only echo is global.
- Noise generators, white-noise sweeps, vinyl crackle (67): partial. GM 122 Seashore, 121 Breath
  Noise, 119 Reverse Cymbal are the only noise-like programs; no crackle.
- Chopping/slicing audio, sampling old songs, bouncing in place (61, 66, 85): partial. We can only
  re-use our own NOTE data (copy, re-pitch, rearrange fragments), not audio.
- Voice AI / autotune / vocoder / vocal recording (70, 78, 83, 89): no. Closest: GM 52/53/54/91
  choir and voice programs in harmony.
- Phaser, chorus, bitcrusher, distortion, "overtone boost", phone-EQ (61, 72, 90): no. Variation
  must come from instrument swap (e.g. 29 Overdriven/30 Distortion Guitar for grit, 81 Saw Lead
  for brightness).
- Noise reduction, mixer stereo-separation knob, mono-ing a bus (67, 76): not needed / no; only pan
  per instrument.
- Humanize (82): yes, apply random timing (+-5-15 ms) and velocity (+-8) when placing notes.
