# Piano roll

Draws the "Piano roll" view. `src/visuals.ts` keeps one `PianoRollRenderer` and hands it the events Strudel already
queried for the frame, so there is no second query or animation loop.

- Time scrolls right to left past a fixed playhead.
- Pitched notes (`note`, `n` on synths, `freq`) sit on a keyboard whose range fits the notes in view.
- Unpitched sounds (`s("bd sd hh")`) get one labelled lane each under the keyboard.
- `partOf` groups lanes and the legend by layer, and `colorOf` gives the layer's colour.
- Sounding notes glow, light up their key or lane, and show a progress bar. Upcoming notes are dimmed. `gain` sets opacity.

`pitch.ts` turns an event's value into a MIDI number and back into a name. The rest of the app uses it too.
