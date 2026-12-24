# Layer panel

Lists the parts of the running Strudel pattern (each `$:` / `name:` block, or
each argument of a top-level `stack(...)`), with mute and solo toggles and an
activity display, so you can watch a song build up.

Each row shows:

- **Name**: the block label, a `// comment` next to the part, or a name guessed
  from the code (shown in *italics*). Click it to run `onSelectLayer`.
- **M / S**: mute and solo. They apply live, without re-evaluating, and survive
  edits as long as the part keeps its label or name.
- **Meter**: flashes on each note onset, scaled by `gain` / `velocity`.
- **Strip**: on the left, how many events each of the last 16 cycles had (so
  you see parts enter and drop out); on the right, the current cycle's events
  with a playhead.
- **n/cyc**: events in the current cycle.

## Wiring it into a StrudelMirror

```ts
import { LayerPanel } from './layers';

let editor: StrudelMirror;
const panel = new LayerPanel(document.querySelector('#layers')!, {
  getTime: () => (editor?.repl.scheduler.started ? editor.repl.scheduler.now() : null),
  onSelectLayer: (l) => editor.editor.dispatch({ selection: { anchor: l.start, head: l.end }, scrollIntoView: true }),
});
editor = new StrudelMirror({
  // ...your existing options
  ...panel.hooks, // { beforeEval, editPattern }
});
```

If you already pass `beforeEval` or `editPattern`, call `panel.prepare(code)`
and `panel.editPattern(pattern)` from yours instead.

## How it works and its limits

- Strudel tags every event with the source offsets of the mini-notation strings
  that made it. The panel maps those offsets to the part they fall in.
- Labelled blocks are also tagged directly: call `panel.tagLabels(Pattern.prototype)`
  in `beforeEval` after `prepare`. Then `$: riff.fast(2)` is traced even though its
  string is somewhere else. Without that, and for parts of a `stack(...)`, events with
  no string in their part (e.g. `note(60)`) are grouped under an **other** row.
- `trackOf(hap)` gives an event's track: the lane and colour every view uses. A track
  outlives edits. It is matched by label or name, else by how alike the code is.
- Mute/solo filters events in `editPattern`, so the editor's highlighting also
  stops for silenced parts.
- Parts muted in code (`_name:`) are shown greyed out; Strudel already drops them.
- Code that is neither `$:` blocks nor a top-level `stack(...)` shows no layers.

Tests: `node --test src/layers/*.test.ts` (Node 22.18+).
