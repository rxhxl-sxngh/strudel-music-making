# Strudel Music Making

Make songs in the browser with [Strudel](https://strudel.cc) and watch them as they play.

The left side is a live-coding editor; the right side draws whatever is playing. Every
sound in your pattern gets its own lane or ring, and hits light up as you hear them.

## Using it

- **Ctrl+Enter** (Cmd+Enter on Mac) plays or updates the music. **Ctrl+.** stops it.
- **Example** loads a starter song.
- **Visual** switches how the music is drawn:
  - **Tracks**: one lane per sound, scrolling past a playhead.
  - **Orbit**: one revolution per cycle, one ring per sound.
  - **Piano roll**: notes by pitch over time (Strudel's own piano roll).
  - **Off**.
- If your code calls `.pianoroll()`, `.punchcard()`, `.scope()` and similar, the code
  takes over the canvas. Underscore versions such as `._punchcard()` draw inline in the editor.
- **Share** copies a link with your code in it. Your code is also saved in the browser as you type.

### Which code made that sound?

- While music plays, the exact characters that made each sound glow in that sound's colour,
  the same colour it has on the stage, and pop on every hit.
- Hover a note on the stage (Tracks, Orbit or Piano roll) to outline the code that made it.
  Click it to jump there.
- Click a word inside a string in the code, like `sd` in `s("bd sd")`, to spotlight only the
  notes it makes. Press Esc, type, or click the stage to clear.

### Drag a number to hear it

- Drag any number in the code left or right, like the 800 in `lpf(800)`, the `.4` in `room(.4)`, the
  tempo or the 4 in `"hh*4"`, and hear it change as you drag. A bubble says what more and less sound like, and
  the layer you are changing lights up. Hold Shift to move faster, Alt to move finer, Esc to cancel.
- With the cursor on a number, Alt+= and Alt+- step it up and down.
- One drag is one undo step and one entry in Takes. Dragging up or down still selects text.

### The workbench (under the visuals)

These follow how producers actually work: build one full loop, then arrange it into a song;
noodle over the loop until a melody sticks; keep versions and compare them.

- **Arrange** turns a loop into a song. Each `$:` or named block (`drums: ...`) is a row, each
  song section a column. Turn on **Song mode** and parts come and go by section, starting from a
  common form (club track, pop song, beat tape, slow bloom) and its usual energy curve. Click a
  section name to jump there, ⟲ to loop it while you work, and **Write into code** to bake the
  arrangement into `.mask("<1!16 0!8 ...>")` calls. One cycle counts as one bar.
- **Jam** plays notes from a scale on the A to ; keys in time with your loop. Nothing is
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
```

Built with Vite + TypeScript and the Strudel packages `@strudel/codemirror`, `@strudel/core`,
`@strudel/draw`, `@strudel/webaudio`, `@strudel/mini`, `@strudel/tonal`, `@strudel/transpiler`
and `@strudel/soundfonts`.

Code layout:

- `src/main.ts` sets up the editor, sounds, controls and canvas.
- `src/visuals.ts` holds the built-in visuals. Each is a painter `(ctx, time, haps, drawTime)`.
- `src/examples.ts` holds the starter songs.
- `src/arrange/` is the Arrange panel. It wraps Strudel's `.p()` during evaluation so each
  block can be filtered by song section without re-evaluating.
- `src/jam/` is the Jam panel, `src/takes/` the Takes panel.
- `src/codelink/` links sounds to code. It reads the source offsets Strudel puts on every
  event (`hap.context.locations`), keeps them mapped through edits in a CodeMirror field, and
  takes over the editor's highlight hook. Painters report where they drew each event to its
  `HitList` so the stage can find the event under the pointer.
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
