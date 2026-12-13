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

## Deploying

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
Enable it once under **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## License

[AGPL-3.0-or-later](LICENSE), the same license as Strudel. Because this app bundles Strudel
and is served over a network, its source must stay available to users; the footer links here.
