# Layer panel

Lists the parts of the running Strudel pattern (each `$:` / `name:` block, or
each argument of a top-level `stack(...)`) as chips, with mute and solo toggles.
Songs written the way programs are count too: sections in variables put together
with `arrange()`, `cat()` or `.pick()`, lists, and labels or `push()` in a loop.
When each part plays over the song is on the timeline (`src/songmap/`).

Each chip shows:

- **Name**: the block label, a `// comment` next to the part, or a name guessed
  from the code (shown in *italics*). Click it to run `onSelectLayer`.
- **M / S**: mute and solo. They apply live, without re-evaluating, and survive
  edits as long as the part keeps its label or name.
- **Meter**: flashes on each note onset, scaled by `gain` / `velocity`.

## Wiring it into a StrudelMirror

```ts
import { LayerPanel, TAG, taggingPlugin } from './layers';

let editor: StrudelMirror;
const panel = new LayerPanel(document.querySelector('#layers')!, {
  getTime: () => (editor?.repl.scheduler.started ? editor.repl.scheduler.now() : null),
  onSelectLayer: (l) => editor.editor.dispatch({ selection: { anchor: l.start, head: l.end }, scrollIntoView: true }),
});
editor = new StrudelMirror({
  // ...your existing options
  ...panel.hooks, // { beforeEval, editPattern }
});
globalThis[TAG] = panel.tag;
registerTranspilerPlugin(taggingPlugin(() => panel.running));
```

If you already pass `beforeEval` or `editPattern`, call `panel.prepare(code)`
and `panel.editPattern(pattern)` from yours instead.

## How it works and its limits

- `parseLayers.ts` finds the parts in the code. Plain labels and stacks are found by
  scanning the text, so they show while the code is half typed. The rest is read
  from the syntax tree in `structure.ts`.
- While the code runs, every expression that makes a layer is wrapped in a call that
  tags its events (`tagging.ts`, a plugin for Strudel's transpiler). So events are
  traced whatever is done to them later, also ones without a string, like `note(60)`.
  The offsets of mini-notation strings are the fallback for untagged events.
- What a loop makes is one layer in the code (`copies`). Running it shows how many
  there are, and each gets a row and a key of its own (`copies.ts`), up to 12.
  `codeKeyOf(hap)` gives the key that the code alone would give.
- In an arranged song every variable is one layer, however many sections use it. The
  timeline shows where it plays, but can't switch it: `arrange()` decides that.
- `trackOf(hap)` gives an event's track: the lane and colour every view uses. A track
  outlives edits. It is matched by label or name, else by how alike the code is.
- Mute/solo filters events in `editPattern`, so the editor's highlighting also
  stops for silenced parts.
- Parts muted in code (`_name:`) are shown greyed out; Strudel already drops them.
- Code that plays as one expression shows no layers, and the panel says how to get them.

Tests: `node --test src/layers/*.test.ts` (Node 22.18+).
