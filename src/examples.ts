/** Small songs that show one idea each. New song lists them under the genres. */
export interface Example {
  name: string;
  about: string;
  code: string;
}

export const examples: Example[] = [
  {
    name: 'First beat',
    about: 'Drums and a bass in two lines',
    code: `// Press Play, or Ctrl+Enter (Cmd+Enter on Mac).
// Ctrl+. stops.
// Edit anything and play again to update it live.
setcpm(120/4)

$: s("bd*4, [- sd]*2, hh*8").gain(.7)

$: note("<c2 eb2 f2 g2>*2")
  .s("sawtooth").lpf(700)
  .decay(.15).sustain(0).gain(2)
`,
  },
  {
    name: 'Polyrhythm',
    about: 'Loops of different lengths drifting apart',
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
    about: 'Patterns that draw their own picture',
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
