export interface Example {
  name: string;
  code: string;
}

export const examples: Example[] = [
  {
    name: 'First beat',
    code: `// Press Play, or Ctrl+Enter (Cmd+Enter on Mac). Ctrl+. stops.
// Edit anything and play again to update it live.
setcpm(120/4)

$: s("bd*4, [- sd]*2, hh*8").gain(.7)

$: note("<c2 eb2 f2 g2>*2")
  .s("sawtooth").lpf(700)
  .decay(.15).sustain(0).gain(2)
`,
  },
  {
    name: 'Song sketch (try Arrange)',
    code: `// A full loop with every part playing. Producers build this first,
// then open Arrange, turn on Song mode and take parts away per section.
// Naming each block (drums:, bass:, ...) names its row in Arrange.
setcpm(122/4)

drums: s("bd*4, [- cp]*2").gain(.7)

hats: s("[- hh]*4, - - - 808oh").gain(.5)

bass: note("<c2 c2 ab1 bb1>").struct("x*8")
  .s("sawtooth").lpf(600).decay(.12).sustain(0).gain(1.6)

chords: chord("<Cm7 Cm7 Ab^7 Bb7>")
  .voicing().s("triangle").gain(.15).room(.6)
  .attack(.05).release(.4)

lead: n("<[0 ~ 2 4] [~ 4 2 ~] [5 4 2 0] [~ 2 ~ ~]>")
  .scale("C4:minor:pentatonic")
  .s("square").lpf(2400).decay(.15).sustain(.2).gain(.5).delay(.25)
`,
  },
  {
    name: 'Night chords',
    code: `setcpm(84/4)

$: chord("<Cm9 Fm9 Ab^7 G7>")
  .voicing()
  .s("gm_epiano1")
  .gain(.6).room(.5)

$: n("<0 2 4 [3 5]>*4")
  .scale("C4:minor:pentatonic")
  .s("triangle").gain(.5).delay(.3)
  .color("orange")

$: s("bd - [- bd] -, - sd, hh*8").gain(.8)
`,
  },
  {
    name: 'Polyrhythm',
    code: `// Three loops of different lengths drifting against each other
setcpm(100/4)

$: s("bd(3,8), cp(2,8,2)")
$: s("hh*<8 12>").gain(".9 1.5").pan(sine)
$: note("{c4 eb4 g4 bb4 d5}%8")
  .s("square").lpf(sine.range(500, 3000).slow(4))
  .decay(.1).sustain(0).gain(.7)
`,
  },
  {
    name: 'Visuals from code',
    code: `// Patterns can draw their own visuals. When any pattern
// calls .pianoroll() or .punchcard(), it takes over the canvas.
// ._pianoroll() (with an underscore) draws inline, under the line.
setcpm(110/4)

$: note("c3 [e3 g3] <a3 b3> c4")
  .s("sawtooth").lpf(1200).decay(.2).sustain(.2)
  .pianoroll({ labels: 1, fold: 0 })

$: s("bd*2, - cp, hh*4")._punchcard()
`,
  },
];
