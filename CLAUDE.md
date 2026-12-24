# Strudel Music Making

A browser app for making songs with Strudel and seeing them. It is for coders who know little about music.
Read [docs/architecture.md](docs/architecture.md) before changing anything that crosses folders. What the app does is in the [README](README.md).

## Commands

```sh
npm run dev        # dev server (no service worker)
npm run typecheck
npm test           # unit tests; one file: node --test src/songmap/edit.test.ts
npm run build && npm run test:e2e -- --project=desktop --project=phone   # browser tests, on the built site
```

CI also runs WebKit and Firefox. Merging to `main` publishes the site.

## Rules that are easy to break

- The code in the editor is the only state of a song. Panels read it and write edits to it.
- Replace the whole song only through `openSong()`; run code for the user only through `rerun()` (both in `src/main.ts`).
- Code shared by a link never runs before the user presses Play.
- Never remove or rename `sw.js` in the build.
- Songs, takes and quest progress in `localStorage` must keep loading. Keep quest ids.
- Colours come from `hapColor` / `trackColor`, lanes from `placeOf`.
- Nothing is told by colour alone. Announce silent changes with `announce()`; keep the keyboard focus when redrawing.
- Heavy parts that aren't needed to start playing go through `loadLater`.
- Don't read layout (`offsetWidth` and such) on every frame.

## Conventions

- Files imported by unit tests need `.ts` in import paths and no constructor parameter properties (Node runs them as they are).
- Build elements with `el()` from `src/dom.ts`; edit code text with `src/codeText.ts`.
- Each function is explained once, in `src/concepts/cards.ts`. Link to it with `data-card`.
- Wording for users: plain, short, programming terms before music terms. One pass through the code is a "bar", a "loop" is
  anything that repeats, "recording" rather than sample, "piano keys" rather than semitones.
- Browser tests find things by id or `data-test`, never by wording.
- Prefer improving an existing tool to adding a panel.
- When what the app does changes, update the README; when how it fits together changes, docs/architecture.md.
