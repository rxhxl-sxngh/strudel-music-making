# Architecture

A static page: no server, no accounts, nothing uploaded. TypeScript without a framework, built by Vite.
Strudel (`@strudel/*`) runs the code, schedules the sound and gives us the editor; everything else is in `src/`.

## The three ideas everything rests on

1. **The code is the only state of a song.** Every panel reads the code and writes edits to it: a chord, a dragged
   filter, a section switched off on the timeline are all text. That makes undo, sharing and takes work for free. Never
   keep something about the song outside the code.
2. **Every event knows the code it came from.** Strudel puts source offsets on each event (`hap.context.locations`), and
   `layers/tagging.ts` adds the layer. Lanes, colours, mute, glowing code and "click a note to see its code" all use this.
3. **Reading code is pure.** The modules that parse or edit a song take a string and return data or `Change[]`. They don't
   touch the page, so `node --test` runs them directly.

## What happens when you press Play

`src/main.ts` creates the editor (`StrudelMirror`) and wires the parts together. For each run:

1. `beforeEval`: the layer panel and the timeline parse the code.
2. Strudel transpiles and evaluates the code into one pattern. A transpiler plugin (`layers/tagging.ts`) wraps each expression
   that makes a layer, so its events carry their layer.
3. `editPattern(pattern)`: samples of the first 8 bars are fetched, the layer panel wraps the pattern for mute and solo
   (and gives new layers their colours), **then** the timeline gets the unmuted pattern, which needs those colours. A pattern
   that draws nothing itself gets the app's painter.
4. `afterEval`: code linking gets the new offsets; takes, quests, the edit diff and the mistake checker look at the result.
5. While playing, `onDraw` calls the current view (or stage mode) on every frame with the events around now.

Order matters in two more places: `editDiff.beforeSwap()` comes first in `editPattern`, because it reads the old pattern while
mute and solo still describe it, and `quests.beforeEval()` comes last in `beforeEval`, so quests see what was written.

If step 2 fails, the version before keeps playing and `onUpdateState` hands the error to the mistake checker.

Sound goes through `src/audio/output.ts`: it starts audio on the first tap or key and puts a limiter before the speakers.

## Rules in `main.ts`

- **`openSong(code)` is the only way to replace the whole song.** It keeps the old one on the shelf (New song, Earlier songs)
  and tells every panel. Never call `setCode` for that.
- **`rerun()` is the only way to run code on the user's behalf.** It does nothing while stopped, or while a shared song
  waits for its first Play: somebody else's code must not run before the user says so.
- Panels that insert code use `insertHost.apply(plan)`: one undo step, saved, re-run.
- To quiet a layer for a preview use `layerPanel.hush(keys)`, not mute: a soloed layer ignores mute.
- Parts not needed to start playing load afterwards through `loadLater`, so `stageMode`, `chordPanel`, `shaper` and
  `mistakes` can be `undefined`. Import only their types in `main.ts`.

## Where things are

| Folder | What it does |
| --- | --- |
| `main.ts`, `phone.ts`, `touch.ts`, `layout/`, `style.css` | wiring, tool tabs, dividers, phone layout. Phone rules are at the end of `style.css` |
| `dom.ts` | `el()`, for building elements |
| `codeText.ts` | `Change`, `applyChanges`, and skipping comments and strings. `withoutComments` is in `key/songKey.ts` |
| `audio/` | output and limiter, fetching samples early, playing a snippet outside the song (`playEvents.ts`) |
| `access/` | `announce()` for screen readers, arrow keys on tabs, reduced motion, high contrast |
| `layers/` | finds the layers in the code (`parseLayers.ts`; `structure.ts` for `arrange()`, lists and loops), gives each a lasting colour (`tracks.ts`), mute and solo. [README](../src/layers/README.md) |
| `visuals.ts`, `scope.ts`, `pianoroll/` | the views, each a painter `(ctx, time, haps, drawTime)`. `pianoroll/pitch.ts` turns values into notes |
| `codelink/` | glowing code, and from a note on the canvas back to its code |
| `harmony/`, `key/` | the song's one key, and colours by how a note sits in it |
| `songmap/` | the timeline. `model.ts` reads sections, `edit.ts` writes them, `forms.ts` holds the song forms |
| `stagemode/` | stage mode; `Film.ts` composes a video's picture |
| `guide/`, `quests/` | the Guide tab: next steps for your song, and the challenges |
| `concepts/` | concept cards and the **?** on layers. `cards.ts` is the only text that explains a function |
| `mistakes/` | mistakes in plain words, with fixes |
| `chords/`, `shaper/`, `sounds/`, `jam/`, `takes/` | the other tools. `chords/insert.ts`, `shaper/chain.ts` and `sounds/insert.ts` write the code |
| `scrub/` | dragging numbers; `LiveEdit.ts` makes any drag one undo step |
| `xray/` | the rhythm x-ray under the editor. [README](../src/xray/README.md) |
| `diff/` | what an edit changed, drawn on the canvas |
| `share/`, `record/`, `shelf/` | links, WAV and video, earlier songs |
| `starters/`, `examples.ts` | the songs in New song |
| `offline/` | service worker, new versions, retrying sounds |
| `slimEditor.ts` | stands in for unused parts of `@strudel/codemirror`; see `vite.config.ts` |

## Adding things

- **A view**: a painter in `visuals.ts` and an entry in `visualModes`. Colours from `hapColor`, lanes from `placeOf`, and
  report each shape to `stageHits`, or hovering and the edit diff won't work in it.
- **A tool tab**: a button in `index.html` (`data-extra` hides it from newcomers) and an entry in `panels`. First ask
  whether an existing tool could do it.
- **A quest, starter, chord progression, song form, draggable function**: an entry in the table of its folder. The tests go
  through every entry. Quest ids are saved in people's progress, so keep them. A starter is recognised by its first line.
- **An explanation**: a card in `concepts/cards.ts`, and a button with `data-card="lpf"` wherever it should be linked.
- **Anything that writes code**: add its output to `mistakes/appOutput.test.ts` (the app must not complain about its own
  code), and keep a section's `.mask("<1!8 0!8>")` as the layer's last call, where the timeline and the guide look for it.

## Keyboard, screen readers and colour

- What changes without a screen reader noticing goes through `announce(about, text)` in `access/`. Don't add live regions.
- A button whose words change while it can be pressed uses `relabel()` from `dom.ts`: Safari drops the click otherwise.
- What redraws itself hands the focus on, and what opens gives it back to its opener.
- Nothing may be told by colour alone. Layer colours differ in lightness too, and `layers/tracks.test.ts` measures them as
  colour-blind eyes see them.
- `e2e/access.spec.ts` checks each part of the page for known barriers.

## What is saved in the browser

All in `localStorage`. People's songs are in there, so a change of format has to read the old one.

| Key | Holds |
| --- | --- |
| `smm:code` | the song in the editor. Its absence means a first visit |
| `smm:shelf`, `smm:takes` | earlier songs; versions played |
| `smm:shared`, `smm:quests` | your own song while a shared one or a quest is open, and quest progress |
| `smm:guide`, `smm:key`, `smm:chords`, `smm:jam`, `smm:sounds` | choices made in the tools |
| `smm:tool`, `smm:tools`, `smm:visual`, `smm:harmony`, `smm:songmap`, `smm:xray`, `smm:stage-code`, `smm:code-width`, `smm:tool-height` | what is open and how large |
| `smm:arrange` | only from before December 2026, when arrangements lived outside the code. `songmap/oldArrange.ts` moves one into its song |

`smm:switched-to` is in session storage and stops a new version from reloading the page twice.

## Offline and releases

`scripts/offlinePlugin.ts` names each build after its contents and writes `sw.js` with the list of its files. The worker
keeps the app and played sounds on the device.

- **Never remove or rename `sw.js`.** Browsers that have it would be stuck with the version they stored. To turn offline use
  off, set `OFFLINE` to `false` in `src/offline/switch.ts` and release.
- After a release, returning visitors see their stored version first, then switch. Compare `<meta name="build">` when checking.
- Unsaved work that lives only in memory must block the switch: see `mayReload` and `blocked` in `main.ts`.

## Tests

- **Unit** (`src/**/*.test.ts`, `npm test`): plain Node with type stripping. So files they import use `.ts` in import paths,
  no constructor parameter properties, and no CSS or DOM at load time.
- **Browser** (`e2e/`, `npm run test:e2e`): the built site, so build first. `e2e/app.ts` holds what tests know about the page.
  They go by ids and `data-test`, never wording. Sample sites are stand-ins.
- `npm run measure` (speed) and `npm run loudness` (balance of songs) print numbers to compare; they don't pass or fail.
