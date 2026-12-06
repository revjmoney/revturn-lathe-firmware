# REVTURN lathe screen: feature log

## 2026-12-06
- **Donate link in the header** (0.1.1): a yellow "☕ Help support the development! Donate to the project!" link in
  the top bar, next to BACKPLOT and ABOUT, opens https://buymeacoffee.com/revjmoney in a new tab. Rev asked for it. Under 1280 px wide
  (the 800x480 panel, phones) it reads "☕ DONATE" so the top bar keeps its height; the full sentence shows on hover.
- **AUTO ARRANGE for MIDI songs** (MUSIC > SONG, on by default; MANUAL PICKS still there and starts from the auto
  plan). Rev: "auto find all the notes and put them on the right motor and not leave anything out". Every track is
  classified (drums, bass, lead, vocals, other parts). X = the lead plus every other melodic part filling in wherever
  X is free, one note at a time, kept in its written octave unless the solos pass the X max (then whole octaves
  down, no folding). With drums: Z = kick + snare (toms as snare) as out-and-back thumps, the CHUCK = the bass line
  (+3 octaves, repeated notes tied so C never reverses). No drums: Z = the bass moved into the smooth 12..20 ipm band,
  repeated notes tied, centred on work Z0 with a ±2.4 in box (the program first moves Z to the centre), and the CHUCK
  = vocals / backing vocals (+2 octaves) or the part that would lose most notes under the lead. A **USED** column and
  a total show, per track, how many notes play on X / Z / C, how many are folded and how many are DROPPED. Logic in
  `src/music/autoarrange.js`, tests in `test/auto-arrange.test.js`. Same rules as `tools/resonance/gen-gp-trio.mjs`.

## 2026-12-05
- **MIDI songs in three voices** (MUSIC > SONG): every MIDI track can now play on X MELODY, Z BASS, the CHUCK, or OFF.
  A chuck track makes a three-voice program (`buildTrio`): C moves as an axis inside the same G1 lines as X and Z,
  so chuck notes never pause the slides (no M3/M4 S per note; every spindle command flushes the planner). New
  **OCTAVE** pick per track: AUTO (the voice shifts by whole octaves to fit its motor, as before) or -3..+3, which
  the voice keeps (notes past the motor fold in by octaves and are counted). A **range preview** under the track list
  shows each voice's lowest..highest note in ipm (X, Z) or chuck rpm against what the motor can play, with
  folded / OUTSIDE counts. **DOWNLOAD .nc** in the preview saves the built program (named after the MIDI file).
  Without a chuck track the program is byte for byte the same as before. The three-voice kind has no dolphin intro.
  Logic in `src/music/midisong.js`, tests in `test/midi-trio.test.js`.
- **Music tuning follows the microstep DIPs:** microsteps worked out from steps/unit (X/Z/C MICROSTEP 0 = AUTO).

## 2026-11-24
- **Gang plate** (SET UP screen, for lathes with every tool on one plate): with "Gang plate ON", a tool change in
  a cycle or program no longer stops (no `M5`, no `M0`). It emits `G0 X<clearance dia>` (T1 frame) so the slide backs
  out and the other tools clear the part, then `(MSG, GANG TOOL Tn desc)`; the new tool's offsets do the rest and
  the DRO follows the message. Clearance X defaults to 3 in, and stroke limits check it like any other move. Off by
  default, saved in `/setup.json` (`gang {enabled, clearX}`); old files load with it off. Asked for by the first
  outside REVTURN builder (servo spindle, gang tooling). Also fixed `tools/build.mjs` (duplicate import broke builds).

## 2026-11-15
- **Taper correction** (SET UP screen): if a straight cut comes out tapered, enter the diameter change per inch of Z
  (plus = fatter toward the tailstock) and the Z where it is zero. Every cycle and program then shifts X slightly as
  Z moves so the cut comes out straight. Off by default, saved in `/setup.json`. Rev's lathe measured 0.030 in
  over 2.25 in (0.0133 per inch). Arcs are shifted as a whole; G91, G8 and G21 are handled. MDI lines are corrected too
  (from where the DRO says the tool is; the console shows the corrected line). Z jogs are corrected too (step and CONT:
  each Z jog carries the matching small X move, so the X DRO creeps a little as Z moves). X and C jogs are plain.
  `.nc` files run straight from the file list are not corrected.
- **Insert key** starts the spindle at the spindle slider speed, and stops it if it is turning. Works on every
  screen, same safety checks as the SPINDLE ON / STOP buttons.
- **Fractional jog feeds:** the X/Z jog slider goes down to 0.1 in/min in 0.1 steps (cycle feed boxes already
  took fractions like 0.5).
- **Tap the DRO to set it:** tap the big X or Z number, type the measured diameter (X) or Z, and it is set with
  the same G10 L20 line as ABS SET (active tool offset included). Only when Idle and in control.
