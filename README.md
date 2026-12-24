# Strudel Music Making

Make songs in the browser with [Strudel](https://strudel.cc) and watch them as they play.

The left side is a live-coding editor; the right side draws whatever is playing. Every
layer of your code (each `$:` or `name:` block) gets its own lane and colour, the same one
everywhere, and hits light up as you hear them.

## Using it

- **Ctrl+Enter** (Cmd+Enter on Mac) plays or updates the music. **Ctrl+.** stops it.
- **✦ New song** starts from a genre or a small example, and lists your **Earlier songs**. Whatever replaces the song in the
  editor (a starter, an example, a shared link, a quest, a take), the old one is kept there.
- **Visual** switches how the music is drawn:
  - **Tracks**: one lane per layer, scrolling past a playhead. The drums in a layer get a row and a shade each.
  - **Orbit**: one revolution per cycle, one ring per layer or drum.
  - **Piano roll**: notes by pitch over time, in their layer's colour.
  - **Oscilloscope**: the sound wave itself, with the sounding notes below it.
  - **Off**.
- If your code calls `.pianoroll()`, `.punchcard()`, `.scope()` and similar, the code
  takes over the canvas. Underscore versions such as `._punchcard()` draw inline in the editor.
- **Share** makes a link with the whole song inside it (nothing is uploaded). Opening a link only
  loads the code; it runs when you press Play, and your own song is set aside so you can go back.
- **Record** saves what you hear as a WAV file. If nothing is playing it starts the song, and if
  you stop the music it lets the echoes ring out first. On the stage it makes a video instead.
- Your code is also saved in the browser as you type.
- On a first visit, a window offers the two ways in: the quests, or a song that already plays.
- On a phone, **⋯ More** holds what doesn't fit in the bar (Stage, Record, Share and the rest), the tools
  open from the bottom of the screen with the code still in view above them, and a row of pattern symbols
  (`~ * [] <>`…) appears while you type.

### Making room

The code and the visuals come first; everything else opens when you want it.

- Click a name under the visuals (**Guide**, **Sounds**, **Shape**) to open that tool. Click it again, or ✕, to
  give the space back.
- The other tools, such as **Chords** and **Jam**, get a tab the first time the guide opens them. **All tools** shows
  them right away, and **Fewer** goes back to the first three.
- **Timeline** and **Layers** are one slim line each: jump to a bar, mute (M) or hear one part alone (S) from
  there. Click ▸ Timeline to see every part and switch it on or off by section.
- Drag the line between code and visuals, or the top edge of an open tool. The arrow keys work too, and a
  double-click resets. All of this is remembered.

### Installing it, and working offline

- **iPhone and iPad**: open the browser's Share menu and choose **Add to Home Screen**. **Android**: **⋯ More**, then
  **Install app**. **Computers**: the install button in the address bar of Chrome or Edge.
- After one visit the app opens without a connection, installed or not. Sounds work offline once they have been
  loaded on that device; the ones played longest ago go when they take more than 200 MB.
- If a sound can't be loaded, a line at the bottom names it. The app keeps trying, and it comes in by itself.
- A new version is fetched in the background and used the next time the app opens. If you are in the middle of
  something, a note offers to switch; nothing reloads by itself after you have touched the page.
- On an iPhone the installed app has its own storage, so songs made in Safari have to be copied over.

For developers: `src/offline/worker/sw.ts` is the service worker, and `scripts/offlinePlugin.ts` adds it to the build
(there is none under `npm run dev`). To turn it all off, set `OFFLINE` to `false` in `src/offline/switch.ts` and release.
**Never remove or rename `sw.js`**: browsers that have the worker would be stuck with it.

### When something is wrong

Run code with a mistake in it and a note appears under the line, in plain words, with a wavy line
under the exact place and a button that fixes it when the fix is clear. That covers code that can't
run (a bracket that is never closed, `s(bd)` without quotes, `.volume(.5)`) and code that runs but
isn't what you hear: a misspelt sound or drum machine, lines without `$:`, two layers with one
name, `note("0 2 4")` far below hearing, chords without `.voicing()`, a scale or chord that
doesn't exist, `setcpm(120)` where 120 BPM was meant.

Notes only come after Play or Update, never while you type. They go when you work on the place they
mark, and **✕** hides one for the rest of the visit. Until broken code is repaired, the version
before it keeps playing. The words and checks live in `src/mistakes`, and
`src/mistakes/mistakes.test.ts` lists every mistake it knows with its message and its fix.

### What did my edit change?

Change something while it plays and press Ctrl+Enter. For the next loop the stage shows the
difference, like `git diff`: new notes are outlined in green, removed notes stay as struck-out
ghosts, and notes that only sound different (louder, longer, filtered) get an amber edge. The card
in the corner lists it per sound. If the edit is only heard later, as in `<a b c d>`, the marks wait
for it.

### Stage mode

**⛶ Stage** fills the screen. The code shrinks to a live column on the left and every layer plays
its own visual, so muting a layer (in the code, or with its chip) takes its visual away:

- **Drums** are an eclipse. One lap of the rim is one cycle, and hits sit where they fall in it.
- **Bass** is the floor. It rolls toward you, two cycles deep; each hill is a note, low notes left.
- **Chords** are curtains of light in the sky, one per note, low notes left.
- **Melody** is stars. Higher notes sit higher, and each one ignites when it plays.
- Long unpitched samples drift by as dust.

When a layer enters, its name appears at its instrument (`+ bass`) and a wave in its colour runs
across the floor; when it drops out (`− bass`), it falls apart into embers. That happens for
sections, mutes and edits alike. A named section shows its name as it begins. The night takes on
the colours of the layers that are playing, and `.delay()` echoes light up where you hear them.

Click a chip or press 1 to 9 to mute, Shift+click to hear one part alone, and point at anything
to see the code behind it. Esc leaves.

**● Record video** films the stage with its sound and the live code, without the buttons: 16:9, or 9:16
from an upright phone, up to 5 minutes. Chrome, Edge and Safari make an MP4 that phones and apps open.
Firefox makes a WebM, which plays in browsers and on YouTube but not in every app. A browser that can't
make videos records the sound. Hide the code first if you want only the picture.

### Harmony colors

**Harmony colors** paints every note, on every visual and in the code, by how it sits in the key:

- **Home**: the note the song rests on.
- **Settled**: the rest of the home chord (steps 3 and 5 of the scale).
- **Passing**: other notes of the key.
- **Tense**: a semitone away from a home chord note, or outside the key. It wants to move.

The key comes from the `.scale()` in your code, or is guessed from the notes if there is none.

### The timeline

The strip under the visuals shows the whole song as blocks over time, and is where a loop becomes a song. It is read from
the code and writes to the code, so typing and clicking are the same thing, and undo works on both.

- **Lay it out as…** turns a loop into a common form (club track, pop song, beat tape, slow bloom): each part gets a
  `.mask("<1!16 0!8>")`, 1 for bars it plays and 0 for bars it is silent, and a line like
  `// song: Intro 16, Build 8, Drop 16` names the sections. One cycle counts as one bar.
- Open **Timeline** and click a cell to switch a part on or off in a section. Click a section to go there, and **Halve** or
  **Double** it. Rename sections in the `// song:` line.
- Click the bar numbers to play from there. The beat carries on.
- Point at a block to outline its code, and click a part's name to go to it.
- It also reads `arrange(...)`, `"<verse!8 drop!8>".pick({...})`, `cat(...)` and plain `<a b c d>` steps. Sections take their
  names from the code, or else get letters, and the same letter means the same parts. Lengths written that way are changed
  in the code.
- While stopped it follows your typing. While playing it shows what you hear.

### Which code made that sound?

- While music plays, the exact characters that made each sound glow in its layer's colour,
  the same colour it has on the stage, and pop on every hit.
- Hover a note on the stage (in any view) to outline the code that made it.
  Click it to jump there.
- Click a word inside a string in the code, like `sd` in `s("bd sd")`, to spotlight only the
  notes it makes. Press Esc, type, or click the stage to clear.

### What does that function do?

- Rest the mouse on an underlined function, like `struct` or `off`, or on a symbol inside a
  pattern string, like `<` or `*`, for its concept card: the same idea as code you already know,
  and a before/after picture of the loop. On a phone, tap the function; tap it again to edit.
- Every layer has a **?** after its name: what that part does in a song, a remark or two if it came with a
  starter, edits to try (one click to make, one to take back) and the cards of everything it uses. That keeps
  the starters' code down to one screen.
- The quests and the Shape tab show the same texts, so there is one place to fix a wording: `src/concepts/cards.ts`.
- **▶** on a card plays the before and after versions when your song is stopped.
- **F1** opens the card at the cursor. **All cards** on any card lists every one.

### Drag a number to hear it

- Drag any number in the code left or right, like the 800 in `lpf(800)`, the `.4` in `room(.4)`, the
  tempo or the 4 in `"hh*4"`, and hear it change as you drag. A bubble says what more and less sound like, and
  the layer you are changing lights up. Hold Shift to move faster, Alt to move finer, Esc to cancel.
- With the cursor on a number, Alt+= and Alt+- step it up and down.
- One drag is one undo step and one entry in Takes. Dragging up or down still selects text.

### The workbench (under the visuals)

These follow how producers actually work: build one full loop, then lay it out as a song on the timeline;
noodle over the loop until a melody sticks; keep versions and compare them.

- **Guide** suggests the next step for the song in the editor, from a loop to something finished: fill the loop, make it
  yours, lay it out in sections, add small changes, share it. It reads the code, so each suggestion names what it is about
  ("drums, bass and chords are still exactly as the starter wrote them") and says why in programming terms. It never writes
  music for you: it opens the panel to do it in, or offers one-line changes to your own parts. "Not for this song" waves a
  step off. The quests are in the same tab, and the last one of each set leads here.
- **Quests** go from one kick drum to a full song in twelve short challenges. Each one draws its
  target as a ghost pattern and runs a test per part every time you run your code, so a mistake
  reads like a failed test: `clap: 1 of 2, missing at beat 2`. Any code that makes the right
  events passes. Your own song is put aside and comes back when you leave.
  Twelve more take a stiff beat and make it feel alive: accents, swing, chance, interlocking rhythms, rules that change
  every fourth bar, patterns that drift, delayed copies, call and response, and a build with a drop. Where there is no
  single right answer the test checks a property. Dice are judged over 64 bars, and a fill only has to be different.
- **Chords** sets the song's key and helps you find chords that fit it. A scale is an array, a chord takes every other
  item starting at one index, and a progression is a loop over chords. Click a chord to hear it, see which items it uses
  and whether it feels like home, away, or a pull back home. Start from a common progression or build your own, try it over the
  playing song, then swap it into your chord part (the bass can follow) or add it as a new layer. Picking another key
  offers to move the whole song there: the indexes stay and the array underneath changes.
- **Shape** shows why a layer sounds the way it does. The sound goes through a pipeline (volume shape, filter, grit,
  left/right, echo, reverb), and each step is a picture with handles to drag: the volume as a function of time, the filter as
  a curve over frequencies, the echo as a loop that gets quieter. Or pick a word, like *plucky*, *dark* or *far away*, and see
  which step makes it so. It all reads from and writes to the layer's own calls, `.decay(.15).sustain(0)`, and a pattern of
  values such as `lpf(sine.range(500, 2000))` moves as a whole. **Hear it without this step** plays the difference.
- **Jam** plays notes from the song's scale on the A to ; keys in time with your loop. Nothing is
  recorded until you press **Capture to code**, which turns the last bars you played into an
  `n("...").scale(...)` block.
- **Takes** keeps every version you ran, with a thumbnail and a line diff. Star the keepers,
  and set any take as **B** to flip between it and your current code.
- **Sounds** lists every drum machine, sample, synth and instrument. Click one to hear it (or walk through them with
  the arrow keys), then press the blue button, which says what it will do at your cursor: swap the sound there, swap a
  melody's instrument, put a whole drum machine on your drums with `.bank(...)`, or add a new layer.

## Developing

```sh
npm install
npm run dev       # local dev server
npm run build     # type-check and build to dist/
npm run preview   # serve the built site
npm test          # unit tests
npm run test:e2e  # browser tests of the built site (run the build first)
npm run measure   # load time and work per frame of the built site
npm run loudness  # how loud every song and layer is, also through a phone speaker (needs the internet)
```

The browser tests in `e2e/` open the built site in Chromium, in Safari's engine (WebKit, also at iPhone size) and in Firefox, and check that songs make sound, that a shared
link never runs before Play, that your own song survives quests, starters and links, and that phones can
reach every control. They run on every pull request. Sample sites are replaced by stand-ins, so the tests
work offline (after `npx playwright install chromium webkit firefox` once). They find things by id and `data-test`, not by wording.

Built with Vite + TypeScript and the Strudel packages `@strudel/codemirror`, `@strudel/core`,
`@strudel/draw`, `@strudel/webaudio`, `@strudel/mini`, `@strudel/tonal`, `@strudel/transpiler`
and `@strudel/soundfonts`.

Code layout:

- `src/main.ts` sets up the editor, sounds, controls and canvas. Stage mode, the concept cards, the
  Chords panel and the sound browser are fetched after the app is ready to play, through `loadLater`.
- `vite.config.ts` leaves out parts of Strudel's packages the app never uses (`src/slimEditor.ts` stands in
  for them). To turn on autocomplete or Vim keys, start there.
- `src/audio/output.ts` starts audio on the first tap or key press and puts a limiter between
  Strudel's mix and the speakers, so loud songs don't clip.
- `src/touch.ts` says whether the device is touch-first. Phone layout rules are at the end of
  `src/style.css`.
- `src/visuals.ts` holds the built-in visuals. Each is a painter `(ctx, time, haps, drawTime)`.
  Take colours from `hapColor` and lanes from `placeOf`, so the view agrees with the others.
  The oscilloscope is in `src/scope.ts`.
- `src/layers/` is the layer panel, and decides which layer an event belongs to. `tracks.ts` gives each layer
  its colour and finds it again after an edit, so changing one layer never repaints the others.
- `src/songmap/` is the timeline. `model.ts` reads the structure from the code without running it, and
  its tests compare that with what Strudel plays. `edit.ts` turns every change into an edit of the code, `forms.ts` holds
  the song forms (add one by adding an entry), and `seek.ts` moves playback. `oldArrange.ts` brings over arrangements that
  earlier versions kept in the browser.
- `src/examples.ts` holds the small examples in New song.
- `src/guide/` is the next-step guide. `read.ts` reads the parts, their roles and what is still stock from the code,
  `steps.ts` holds the suggestions (add one by adding a check), and the tests apply every offered change to every song the
  app ships and run it.
- `src/quests/` is the quests half of the Guide tab. `quests.ts` and `aliveQuests.ts` are the two sets, each with a song
  of its own (add a quest by adding an entry, and keep the ids, which progress is saved under;
  its target comes from the `solution` code), `check.ts` compares a pattern's events with the
  target's, and `quests.test.ts` checks that every quest starts out failing and can be solved.
- `src/jam/` is the Jam panel, `src/takes/` the Takes panel.
- `src/key/` holds the song's one key. `songKey.ts` reads it from the code and moves a song to another key; `KeyStore.ts`
  shares it with Chords, Jam, Sounds and the harmony colors.
- `src/chords/` is the Chords panel. `theory.ts` builds chords and holds the progressions (add one by adding an entry),
  `insert.ts` writes the code. The tests ask Strudel for the notes of every chord in every key and compare them with
  what the panel says.
- `src/audio/playEvents.ts` plays a snippet's events outside the song, for concept cards and chord previews.
- `src/concepts/` holds the concept cards. `cards.ts` is the text and the before/after snippets,
  `spots.ts` finds names and symbols in the code, and `picture.ts` draws what the snippets
  actually produce. The tests run every snippet, so a card can't show code that doesn't work.
- `src/codelink/` links sounds to code. It reads the source offsets Strudel puts on every
  event (`hap.context.locations`), keeps them mapped through edits in a CodeMirror field, and
  takes over the editor's highlight hook. Painters report where they drew each event to its
  `HitList` so the stage can find the event under the pointer.
- `src/access/` is for people who don't use a mouse, can't see the page or asked for less motion. `announce()` says a
  change out loud that everybody else sees happen. Nothing may be told by colour alone, layer colours must pass the
  colour-blindness test in `tracks.test.ts`, and `e2e/access.spec.ts` checks each part of the page for known barriers.
- `src/harmony/` finds the key and sorts notes into home, settled, passing and tense (`tones.ts`
  is the pure rule). It recolours pitched notes through `hapColor` in `src/visuals.ts`.
- `src/stagemode/` is Stage mode: `roles.ts` picks an instrument for each layer, `Scene.ts` draws
  one frame from the events around now, `StageMode.ts` handles the chips, controls and fullscreen.
  `cues.ts` notices layers entering and leaving. `Film.ts` composes the picture of a video.

- `src/diff/` is the edit diff. `model.ts` compares the events of two versions; `EditDiff.ts`
  feeds removed notes to the current view as ghosts and draws marks over the `HitList` shapes,
  so it works with any view that reports its shapes.
- `src/share/` makes and opens links (`link.ts` documents the format). `src/record/` copies the
  final mix in an AudioWorklet and writes the WAV. `VideoTake.ts` records the stage with MediaRecorder,
  and `tidy.ts` turns its stream into an ordinary file with a length ([Mediabunny](https://mediabunny.dev), MPL-2.0).
- `src/shelf/` keeps the earlier songs. Code that swaps the whole song goes through `openSong` in `main.ts`,
  and re-runs made on the user's behalf go through `rerun`, which never runs an unplayed shared song.
- `src/scrub/` is number dragging. `numbers.ts` finds the numbers and decides range and step from the call around
  them; add an entry to its table to teach it a new function.
- `src/sounds/` is the Sounds panel. `catalog.ts` holds names and descriptions, `insert.ts` decides what inserting
  does. Drum machines load from [dough-samples](https://github.com/felixroos/dough-samples) and
  [tidal-drum-machines](https://github.com/ritchse/tidal-drum-machines).

## Deploying

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
Enable it once under **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## License

[AGPL-3.0-or-later](LICENSE), the same license as Strudel. Because this app bundles Strudel
and is served over a network, its source must stay available to users; the footer links here.
