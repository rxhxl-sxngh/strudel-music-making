# Layer panel

Lists the parts of the running Strudel pattern (each `$:` / `name:` block, or
each argument of a top-level `stack(...)`) as chips, with mute and solo toggles.
When each part plays over the song is on the timeline (`src/songmap/`).

Each chip shows:

- **Name**: the block label, a `// comment` next to the part, or a name guessed
  from the code (shown in *italics*). Click it to select its code.
- **M / S**: mute and solo. They apply live, without re-evaluating, and survive
  edits as long as the part keeps its label or name.
- **Meter**: flashes on each note onset, scaled by `gain` / `velocity`.

## How the app uses it

`src/main.ts` calls `prepare(code)` and `tagLabels(Pattern.prototype)` in `beforeEval`, and `editPattern(pattern, preview)` in
`editPattern`, where `preview` is the pattern's first events. The views ask `trackOf(hap)` for an event's lane and colour.

## How it works and its limits

- Strudel tags every event with the source offsets of the mini-notation strings
  that made it. The panel maps those offsets to the part they fall in.
- Labelled blocks are also tagged directly by `tagLabels`, so `$: riff.fast(2)` is traced
  even though its string is somewhere else. Without that, and for parts of a `stack(...)`, events with
  no string in their part (e.g. `note(60)`) are grouped under an **other** row.
- `trackOf(hap)` gives an event's track: the lane and colour every view uses. A track
  outlives edits. It is matched by label or name, else by how alike the code is.
- Mute/solo filters events in `editPattern`, so the editor's highlighting also
  stops for silenced parts.
- Parts muted in code (`_name:`) are shown greyed out; Strudel already drops them.
- Code that is neither `$:` blocks nor a top-level `stack(...)` shows no layers.

Tests: `node --test src/layers/*.test.ts` (Node 22.18+).
