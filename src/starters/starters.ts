/**
 * Starter song skeletons: a few genres, each four labelled layers (drums,
 * bass, chords, melody) that play right away. A beginner starts from something
 * that already sounds like music and learns by editing it, the way you learn a
 * codebase.
 *
 * The code itself stays short enough for one laptop screen. What there is to
 * say about a layer is behind the "?" next to its name (src/concepts/layerHelp.ts).
 * It says only what is particular to this song; what a function does is in
 * src/concepts/cards.ts.
 *
 * Each starter is stored as data so the picker can draw a preview of every
 * layer from the layer's own pattern, and so tests can check that every layer
 * of every starter evaluates and makes sound events.
 */

export type StarterRole = 'drums' | 'bass' | 'chords' | 'lead';

/** Why a piece of the code is the way it is. Shown for as long as that piece is still there. */
export interface LayerNote {
  /** Code in the layer, without note or chord names, which change with the key. */
  at: string;
  say: string;
}

/** An edit that sounds good, made with one click and taken back with another. */
export interface Try {
  say: string;
  /** Code in the layer to replace; empty to add `to` at the end. */
  from: string;
  to: string;
}

export interface StarterLayer {
  /** Lowercase on purpose: a label starting with a capital S means solo in Strudel. */
  label: string;
  role: StarterRole;
  notes: LayerNote[];
  tries: Try[];
  /** The pattern expression, without the label. */
  code: string;
}

export interface Starter {
  id: string;
  name: string;
  vibe: string;
  bpm: number;
  key: string;
  /** Id of the Arrange song form that fits this genre. */
  form: string;
  /** Card accent colour. */
  color: string;
  layers: StarterLayer[];
}

export const starters: Starter[] = [
  {
    id: 'lofi',
    name: 'Lo-fi',
    vibe: 'Slow, dusty and warm. Jazzy chords over a lazy beat.',
    bpm: 78,
    key: 'D minor',
    form: 'beat',
    color: '#e0a96d',
    layers: [
      {
        label: 'drums',
        role: 'drums',
        notes: [
          { at: 'bd ~ [~ bd] ~', say: 'The second kick comes a little late, in the back half of its step. That stumble is what makes the beat sound lazy.' },
          { at: '[hh hh:1]*4', say: 'Two recordings of a hi-hat take turns, so it doesn\'t tick like a clock.' },
        ],
        tries: [
          { say: 'Make it swing', from: '', to: '.swing(4)' },
          { say: 'Twice as many hats', from: '[hh hh:1]*4', to: '[hh hh:1]*8' },
        ],
        code: `s("bd ~ [~ bd] ~, ~ sn ~ sn, [hh hh:1]*4")
  .lpf(3500).gain(.7)`,
      },
      {
        label: 'bass',
        role: 'bass',
        notes: [
          { at: 'struct("x ~ [~ x] ~")', say: 'The same rhythm as the kick, so the two hit together and sound like one heavier drum.' },
        ],
        tries: [
          { say: 'A plainer rhythm', from: 'x ~ [~ x] ~', to: 'x ~ x ~' },
          { say: 'Darker, rounder', from: 'lpf(500)', to: 'lpf(250)' },
        ],
        code: `note("<d2 g1 c2 a1>").struct("x ~ [~ x] ~")
  .s("sawtooth").lpf(500).decay(.4).sustain(.3).gain(1.3)`,
      },
      {
        label: 'chords',
        role: 'chords',
        notes: [
          { at: 'm9', say: 'The 9 adds two extra notes to a plain chord. Those extra notes are most of the lo-fi mood.' },
        ],
        tries: [
          { say: 'Play each chord twice', from: '', to: '.struct("x ~ ~ x")' },
          { say: 'One note fewer in the first chord', from: 'm9', to: 'm7' },
        ],
        code: `chord("<Dm9 G9 C^7 A7>").voicing()
  .s("gm_epiano1").gain(.55).room(.4)`,
      },
      {
        label: 'melody',
        role: 'lead',
        notes: [
          { at: '[~ ~ ~ ~]', say: 'The fourth bar is empty on purpose. A tune needs room to breathe, like the end of a sentence.' },
        ],
        tries: [
          { say: 'Fill the empty bar', from: '[~ ~ ~ ~]', to: '[~ 0 2 4]' },
          { say: 'End below home', from: '2 ~ 0 ~', to: '2 ~ -1 ~' },
        ],
        code: `n("<[4 ~ 2 ~] [~ 4 5 4] [2 ~ 0 ~] [~ ~ ~ ~]>")
  .scale("D4:minor:pentatonic")
  .s("gm_vibraphone").gain(.6).delay(.3).room(.3)`,
      },
    ],
  },
  {
    id: 'house',
    name: 'House',
    vibe: 'Four-on-the-floor kick, offbeat bass, stabby chords. Made for dancing.',
    bpm: 124,
    key: 'A minor',
    form: 'club',
    color: '#5fb3ff',
    layers: [
      {
        label: 'drums',
        role: 'drums',
        notes: [
          { at: 'bd*4', say: 'A kick on every beat, called four on the floor. House music is built on it.' },
          { at: '[~ hh]*4', say: 'The hats play exactly between the kicks. That is what makes people bounce.' },
        ],
        tries: [
          { say: 'Busier hats', from: '[~ hh]*4', to: 'hh*16' },
          { say: 'Take the claps out', from: 'bd*4, ~ cp ~ cp', to: 'bd*4' },
        ],
        code: `s("bd*4, ~ cp ~ cp, [~ hh]*4")
  .gain(.6)`,
      },
      {
        label: 'bass',
        role: 'bass',
        notes: [
          { at: 'struct("[~ x]*4")', say: 'It plays only between the kicks, so the two take turns and neither covers the other. That bounce is house.' },
        ],
        tries: [
          { say: 'Brighter', from: 'lpf(600)', to: 'lpf(1500)' },
          { say: 'Longer notes', from: 'decay(.15)', to: 'decay(.3)' },
        ],
        code: `note("<a1 a1 f1 g1>").struct("[~ x]*4")
  .s("sawtooth").lpf(600).decay(.15).sustain(0).gain(1.7)`,
      },
      {
        label: 'chords',
        role: 'chords',
        notes: [
          { at: 'decay(.2).sustain(0)', say: 'Each chord is loud for a moment and then gone. Producers call these stabs.' },
        ],
        tries: [
          { say: 'A steady pulse', from: '~ [~ x] ~ [x ~]', to: 'x*8' },
          { say: 'Longer stabs', from: 'decay(.2)', to: 'decay(.6)' },
        ],
        code: `chord("<Am9 Am9 F^7 G7>").voicing()
  .struct("~ [~ x] ~ [x ~]")
  .s("sawtooth").lpf(1800).decay(.2).sustain(0).gain(.4).room(.3)`,
      },
      {
        label: 'melody',
        role: 'lead',
        notes: [
          { at: '[4 ~ ~ ~]', say: 'Each [ ] holds one bar. The first three are busy and the last holds one note, so you hear where the tune ends.' },
        ],
        tries: [
          { say: 'Louder echoes', from: 'delay(.25)', to: 'delay(.5)' },
          { say: 'A busier last bar', from: '[4 ~ ~ ~]', to: '[4 2 1 0]' },
        ],
        code: `n("<[0 ~ 2 4] [~ 4 ~ 2] [5 4 2 ~] [4 ~ ~ ~]>")
  .scale("A4:minor:pentatonic")
  .s("square").lpf(2400).decay(.15).sustain(.2).gain(.4).delay(.25)`,
      },
    ],
  },
  {
    id: 'hiphop',
    name: 'Boom bap',
    vibe: 'Hip-hop with a hard snare on 2 and 4 and a bass that follows the kick.',
    bpm: 90,
    key: 'C minor',
    form: 'beat',
    color: '#ff8a5b',
    layers: [
      {
        label: 'drums',
        role: 'drums',
        notes: [
          { at: '808bd ~ ~ 808bd ~ 808bd ~ ~', say: 'The kick string has 8 steps and the snare string 4. Both fill the same bar, so a snare step lasts as long as two kick steps.' },
          { at: '~ 808sd ~ 808sd', say: 'Snare on beats 2 and 4: the backbeat, where you would nod your head.' },
        ],
        tries: [
          { say: 'Move the second kick', from: '808bd ~ ~ 808bd ~ 808bd ~ ~', to: '808bd ~ 808bd ~ ~ 808bd ~ ~' },
          { say: 'Twice as many hats', from: '808hc*8', to: '808hc*16' },
        ],
        code: `s("808bd ~ ~ 808bd ~ 808bd ~ ~, ~ 808sd ~ 808sd, 808hc*8")
  .gain(.9)`,
      },
      {
        label: 'bass',
        role: 'bass',
        notes: [
          { at: 'struct("x ~ ~ x ~ x ~ ~")', say: 'The same 8 steps as the kick, so every kick lands with a bass note. If you move a kick, move the x with it.' },
        ],
        tries: [
          { say: 'Follow the moved kick', from: 'x ~ ~ x ~ x ~ ~', to: 'x ~ x ~ ~ x ~ ~' },
          { say: 'Shorter notes', from: 'decay(.5)', to: 'decay(.2)' },
        ],
        code: `note("<c2 c2 ab1 g1>").struct("x ~ ~ x ~ x ~ ~")
  .s("sawtooth").lpf(600).decay(.5).sustain(.2).gain(1)`,
      },
      {
        label: 'chords',
        role: 'chords',
        notes: [
          { at: 'gm_piano', say: 'One piano chord held for the whole bar, like the old records this style borrows from.' },
        ],
        tries: [
          { say: 'Muffled, like an old record', from: '', to: '.lpf(1200)' },
          { say: 'Play each chord twice', from: '', to: '.struct("x ~ ~ x")' },
        ],
        code: `chord("<Cm9 Cm9 Ab^7 G7>").voicing()
  .s("gm_piano").gain(.5).room(.3)`,
      },
      {
        label: 'melody',
        role: 'lead',
        notes: [
          { at: '[0 ~ ~ ~]', say: 'More gaps than notes. In this style the gaps are where the rapper goes.' },
        ],
        tries: [
          { say: 'Every bar backwards', from: '', to: '.rev()' },
          { say: 'Only the five safest notes', from: ':minor")', to: ':minor:pentatonic")' },
        ],
        code: `n("<[~ 4 3 2] [0 ~ ~ ~] [~ 2 3 4] [5 ~ 4 ~]>")
  .scale("C5:minor")
  .s("gm_flute").gain(.5).room(.4)`,
      },
    ],
  },
  {
    id: 'synthpop',
    name: 'Synthpop',
    vibe: 'Driving eighth-note bass and the four chords behind a thousand pop songs.',
    bpm: 104,
    key: 'A minor',
    form: 'pop',
    color: '#ff6fb5',
    layers: [
      {
        label: 'drums',
        role: 'drums',
        notes: [
          { at: 'bd sd [bd bd] sd', say: 'Kick on beats 1 and 3, snare on 2 and 4: the backbeat of most pop songs. The brackets squeeze two kicks into beat 3.' },
        ],
        tries: [
          { say: 'Twice as many hats', from: 'hh*8', to: 'hh*16' },
          { say: 'One kick on beat 3', from: 'bd sd [bd bd] sd', to: 'bd sd bd sd' },
        ],
        code: `s("bd sd [bd bd] sd, hh*8")
  .gain(.7)`,
      },
      {
        label: 'bass',
        role: 'bass',
        notes: [
          { at: 'struct("x*8")', say: 'Every bar plays one note, eight times. That steady pulse is what drives the song forward.' },
        ],
        tries: [
          { say: 'Twice as fast', from: 'x*8', to: 'x*16' },
          { say: 'Darker', from: 'lpf(800)', to: 'lpf(300)' },
        ],
        code: `note("<a1 f1 c2 g1>").struct("x*8")
  .s("sawtooth").lpf(800).decay(.12).sustain(.3).gain(1.4)`,
      },
      {
        label: 'chords',
        role: 'chords',
        notes: [
          { at: 'chord(', say: 'One of the most used chord loops in pop. The bass plays the note each chord is built on, so the two agree.' },
        ],
        tries: [
          { say: 'Give the chords a rhythm', from: '', to: '.struct("x(3,8)")' },
          { say: 'Fade in slowly', from: 'attack(.05)', to: 'attack(.4)' },
        ],
        code: `chord("<Am F C G>").voicing()
  .s("sawtooth").lpf(1400).attack(.05).release(.3).gain(.2).room(.5)`,
      },
      {
        label: 'melody',
        role: 'lead',
        notes: [
          { at: '[4 ~ 4 5] [4 ~ 2 ~]', say: 'Repeated notes and small jumps make a tune easy to remember.' },
        ],
        tries: [
          { say: 'Backwards in the right ear', from: '', to: '.jux(rev)' },
          { say: 'Darker', from: 'lpf(1800)', to: 'lpf(700)' },
        ],
        code: `n("<[4 ~ 4 5] [4 ~ 2 ~] [2 ~ 2 4] [5 4 2 ~]>")
  .scale("A4:minor:pentatonic")
  .s("square").lpf(1800).decay(.2).sustain(.3).gain(.5).delay(.25)`,
      },
    ],
  },
  {
    id: 'ambient',
    name: 'Ambient',
    vibe: 'Slow pads, long echoes, barely any drums. Good for hearing each layer clearly.',
    bpm: 70,
    key: 'E minor',
    form: 'ambient',
    color: '#5fe0b0',
    layers: [
      {
        label: 'drums',
        role: 'drums',
        notes: [
          { at: 'bd ~ ~ ~', say: 'One soft kick per bar, like a heartbeat.' },
          { at: 'room(.8)', say: 'Most of what you hear is the room, not the drum, so it sounds far away.' },
        ],
        tries: [
          { say: 'Hear it up close', from: 'room(.8)', to: 'room(.1)' },
          { say: 'A double heartbeat', from: 'bd ~ ~ ~', to: 'bd ~ ~ [~ bd]' },
        ],
        code: `s("bd ~ ~ ~, ~ hh:3 ~ hh:3")
  .gain(.6).room(.8)`,
      },
      {
        label: 'bass',
        role: 'bass',
        notes: [
          { at: 'attack(.5)', say: 'Each note takes half a second to fade in, so you never hear it start.' },
        ],
        tries: [
          { say: 'Start at once', from: 'attack(.5)', to: 'attack(0)' },
          { say: 'Two notes per bar', from: '', to: '.struct("x x")' },
        ],
        code: `note("<e2 c2 g1 d2>")
  .s("triangle").attack(.5).release(1).gain(.6)`,
      },
      {
        label: 'chords',
        role: 'chords',
        notes: [
          { at: 'gm_pad_warm', say: 'A pad is a soft sound that is held under everything else, like a background colour.' },
        ],
        tries: [
          { say: 'A choir instead', from: 'gm_pad_warm', to: 'gm_pad_choir' },
          { say: 'Bring it closer', from: 'room(.7)', to: 'room(.1)' },
        ],
        code: `chord("<Em9 C^7 G^7 D>").voicing()
  .s("gm_pad_warm").gain(.45).room(.7)`,
      },
      {
        label: 'melody',
        role: 'lead',
        notes: [
          { at: 'delayfeedback(.6)', say: 'Every echo is 60% as loud as the one before, so a few notes fill the whole bar.' },
        ],
        tries: [
          { say: 'Echoes that last longer', from: 'delayfeedback(.6)', to: 'delayfeedback(.8)' },
          { say: 'A thumb piano instead', from: 's("sine")', to: 's("gm_kalimba")' },
        ],
        code: `n("<[0 ~ ~ ~] [~ ~ 4 ~] [7 ~ ~ ~] [~ 5 ~ ~]>")
  .scale("E4:minor:pentatonic")
  .s("sine").attack(.05).release(1.5).gain(.35)
  .delay(.5).delayfeedback(.6).room(.9)`,
      },
    ],
  },
];

/** The editor code for a starter. */
export function starterCode(s: Starter): string {
  const head = [
    `// ${s.name} starter · ${s.bpm} BPM · ${s.key}`,
    '// The ? explains a layer. Drag any number.',
    `setcpm(${s.bpm}/4) // beats per minute / beats per bar`,
  ];
  return [...head, ...s.layers.map((l) => `\n${l.label}: ${l.code}`)].join('\n') + '\n';
}

/** True when this exact code is one of the starters, unedited. */
export const isStarterCode = (code: string) => starters.some((s) => starterCode(s) === code);

/** The starter a song began as, going by its first line, which survives edits, a new key and a shared link. */
export function starterOf(code: string): Starter | undefined {
  const name = /^\s*\/\/ (.+?) starter\b/.exec(code)?.[1];
  return starters.find((s) => s.name === name);
}
