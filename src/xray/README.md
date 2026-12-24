# Rhythm x-ray

A strip under the code editor that shows how the `"quoted pattern"` at your
cursor (or under the mouse, after a short pause) splits one loop.

- **Header**: the string with each token in the color its sound has on the stage. Before the first run
  the sound is read from the code around the string (`soundColors.ts`); after it, from the real events.
- **Boxes**: one row per nesting level. `[a b]` opens a row below, `x*3`
  draws three copies, `~`/`-` are hatched rests, `<a b>` shows the branch
  playing this loop, `x(3,8)` shows its 8 slots with hits filled, and sounds a
  `?` skipped this loop are struck out. Commas stack lanes.
- **Events row**: what actually plays this loop, from querying the pattern.
- **Cycle clock**: the same events around a circle, with a hand while playing.
- **Notes**: one plain-language line per mini-notation feature used.

`model.ts` is pure (tested in `model.test.ts`): `findMiniStrings`,
`stringAt`, `analyze(content, cycle)` and `timingCallsAfter`. It reads the
krill AST from `@strudel/mini` for structure and queries `m(content)` for
events, which also decides which `<>` branch, Euclid slot or `?` fired.

The x-ray shows the string by itself: calls after it such as `.fast(2)` are
named in a warning rather than applied.

## Wiring

```ts
new RhythmXray(document.querySelector('#xray')!, {
  getView: () => editor.editor,
  now: () => editor.repl.scheduler.now(),
  cps: () => editor.repl.scheduler.cps,
  isPlaying: () => editor.repl.scheduler.started,
  onSelectRange: (from, to) => editor.editor.dispatch({ selection: { anchor: from, head: to } }),
});
```

The `#xray` element goes inside `.editor-pane`, after `#editor`; the module
turns the pane into a column so the editor scrolls above the strip.
State: `localStorage['smm:xray']` (open or collapsed).
