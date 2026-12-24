# Piano roll

A self-contained, dependency-free canvas piano roll for Strudel patterns.

- Time scrolls right to left past a fixed playhead (3 cycles of history, 1 cycle of lookahead by default).
- Pitched notes (`note`, `n` on synths, `freq`) sit on a keyboard whose range auto-fits the notes in view.
- Unpitched sounds (`s("bd sd hh")`) get one labelled lane each under the keyboard.
- One colour per sound (`s`), assigned in order of first appearance. A hap's own `color` value wins.
  With `partOf`, lanes and the legend follow parts of the song instead; the app passes its layers.
- Sounding notes glow, light up their key or lane, and show a progress bar. Upcoming notes are dimmed. `gain` sets opacity.

## Usage

```ts
import { initStrudel } from '@strudel/web';
import { PianoRoll, strudelSource } from './pianoroll';

const repl = await initStrudel();
const roll = new PianoRoll(canvas, strudelSource(repl));
roll.start();
await repl.evaluate('note("c3 e3 g3").s("sawtooth")');
```

The canvas is sized by CSS; the roll follows it with a `ResizeObserver`.
Any source works if it provides `now()` (in cycles) and `pattern()` (anything with `queryArc(begin, end)`).

Options (`new PianoRoll(canvas, source, { ... })`, or `roll.setOptions`):
`cyclesBefore`, `cyclesAfter`, `minSemitones`, `keyboardWidth`, `drumLaneHeight`, `maxDrumFraction`, `palette`, `background`.

## Inside the editor app

`src/visuals.ts` uses `PianoRollRenderer` directly as the "Piano roll" visual: the app's painter hands it the haps
Strudel already queried for `drawTime`, so no second query or animation loop is needed.
