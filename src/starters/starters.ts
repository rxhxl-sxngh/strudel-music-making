/**
 * Starter song skeletons: a few genres, each four labelled layers (drums,
 * bass, chords, melody) that play right away and say what to change first.
 * A beginner starts from something that already sounds like music and learns
 * by editing it, the way you learn a codebase.
 *
 * Each starter is stored as data so the picker can draw a preview of every
 * layer from the layer's own pattern, and so tests can check that every layer
 * of every starter evaluates and makes sound events.
 */

export type StarterRole = 'drums' | 'bass' | 'chords' | 'lead';

export interface StarterLayer {
  /** Lowercase on purpose: a label starting with a capital S means solo in Strudel. */
  label: string;
  role: StarterRole;
  /** What this layer does, explained in code terms. */
  what: string;
  /** One concrete edit that sounds good. */
  tryThis: string;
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
        what: 'Three rhythms stacked with commas: kick, snare, hats. Each string is one bar cut into equal slots; ~ is a rest.',
        tryThis: 'add .swing(4) at the end for a lazy shuffle, or change "[hh hh:1]*4" to "[hh hh:1]*8".',
        code: `s("bd ~ [~ bd] ~, ~ sn ~ sn, [hh hh:1]*4")
  .lpf(3500).gain(.7)`,
      },
      {
        label: 'bass',
        role: 'bass',
        what: '<a b c d> picks one note per bar, like an iterator. struct() sets the rhythm: x plays, ~ rests.',
        tryThis: 'change the struct to "x ~ x ~" or lower lpf(500) to make it rounder.',
        code: `note("<d2 g1 c2 a1>").struct("x ~ [~ x] ~")
  .s("sawtooth").lpf(500).decay(.4).sustain(.3).gain(1.3)`,
      },
      {
        label: 'chords',
        role: 'chords',
        what: 'One chord per bar. A chord is several notes at once; voicing() spreads them out nicely.',
        tryThis: 'swap Dm9 for Dm7, or add .struct("x ~ ~ x") to play each chord twice.',
        code: `chord("<Dm9 G9 C^7 A7>").voicing()
  .s("gm_epiano1").gain(.55).room(.4)`,
      },
      {
        label: 'melody',
        role: 'lead',
        what: 'n() numbers are indexes into the scale array, so any number fits the key. 0 is the home note.',
        tryThis: 'change any number between 0 and 7, or try a negative one to go below home.',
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
        what: 'bd*4 is a kick on every beat (the "four on the floor"). Claps land on beats 2 and 4, open hats between kicks.',
        tryThis: 'change "[~ hh]*4" to "hh*16" for a busier groove, or remove the claps.',
        code: `s("bd*4, ~ cp ~ cp, [~ hh]*4")
  .gain(.6)`,
      },
      {
        label: 'bass',
        role: 'bass',
        what: 'struct("[~ x]*4") plays only between the kicks, so bass and kick take turns. That bounce is house.',
        tryThis: 'change lpf(600) to lpf(1500) to open the filter and hear it get brighter.',
        code: `note("<a1 a1 f1 g1>").struct("[~ x]*4")
  .s("sawtooth").lpf(600).decay(.15).sustain(0).gain(1.7)`,
      },
      {
        label: 'chords',
        role: 'chords',
        what: 'Short chord stabs. decay(.2) with sustain(0) cuts each chord off quickly so it punches.',
        tryThis: 'change the struct to "x*8", or decay(.2) to decay(.6) for longer stabs.',
        code: `chord("<Am9 Am9 F^7 G7>").voicing()
  .struct("~ [~ x] ~ [x ~]")
  .s("sawtooth").lpf(1800).decay(.2).sustain(0).gain(.4).room(.3)`,
      },
      {
        label: 'melody',
        role: 'lead',
        what: 'A four-bar hook. Each [...] is one bar split into four; the numbers index the A minor pentatonic scale.',
        tryThis: 'change .delay(.25) to .delay(.5), or swap two of the bars around.',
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
        what: 'A drum machine kit (808). The kick string has 8 slots, the snare string 4, the hats 8. Commas run them together.',
        tryThis: 'move a kick: "808bd ~ ~ 808bd ~ 808bd ~ ~" to "808bd ~ 808bd ~ ~ 808bd ~ ~".',
        code: `s("808bd ~ ~ 808bd ~ 808bd ~ ~, ~ 808sd ~ 808sd, 808hc*8")
  .gain(.9)`,
      },
      {
        label: 'bass',
        role: 'bass',
        what: 'The struct is the same 8-slot shape as the kick, so the bass hits with every kick. Locking them is a producer trick.',
        tryThis: 'copy your new kick rhythm into this struct, using x for each kick.',
        code: `note("<c2 c2 ab1 g1>").struct("x ~ ~ x ~ x ~ ~")
  .s("sawtooth").lpf(600).decay(.5).sustain(.2).gain(1)`,
      },
      {
        label: 'chords',
        role: 'chords',
        what: 'A sampled piano playing one chord per bar. ^7 means a major seventh chord.',
        tryThis: 'change Ab^7 to Fm9, or add .lpf(1200) for a muffled, sampled-from-vinyl sound.',
        code: `chord("<Cm9 Cm9 Ab^7 G7>").voicing()
  .s("gm_piano").gain(.5).room(.3)`,
      },
      {
        label: 'melody',
        role: 'lead',
        what: 'A sparse flute line. Leaving space (~) matters as much as the notes; the rapper would sit in the gaps.',
        tryThis: 'add .rev() to play each bar backwards, or change "C5:minor" to "C5:minor:pentatonic".',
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
        what: 'Kick on 1 and 3, snare on 2 and 4: the backbeat. [bd bd] squeezes two kicks into one slot.',
        tryThis: 'change "hh*8" to "hh*16", or replace "[bd bd]" with just "bd".',
        code: `s("bd sd [bd bd] sd, hh*8")
  .gain(.7)`,
      },
      {
        label: 'bass',
        role: 'bass',
        what: 'struct("x*8") plays each bar\'s note eight times. That steady pulse is what makes synthpop drive forward.',
        tryThis: 'change "x*8" to "x*16", or to "x*4" to calm it down.',
        code: `note("<a1 f1 c2 g1>").struct("x*8")
  .s("sawtooth").lpf(800).decay(.12).sustain(.3).gain(1.4)`,
      },
      {
        label: 'chords',
        role: 'chords',
        what: 'Am, F, C, G: the most reused chord loop in pop. Same chords as the bass notes, so they agree.',
        tryThis: 'reorder them to "<F G Am C>" and change the bass to "<f1 g1 a1 c2>" to match.',
        code: `chord("<Am F C G>").voicing()
  .s("sawtooth").lpf(1400).attack(.05).release(.3).gain(.2).room(.5)`,
      },
      {
        label: 'melody',
        role: 'lead',
        what: 'A singable hook in A minor pentatonic. Repeated notes and small steps make a melody easy to remember.',
        tryThis: 'add .jux(rev) at the end: the left ear plays it forwards, the right ear backwards.',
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
        what: 'Just a soft heartbeat: one kick per bar and two quiet hats, drowned in reverb by room(.8).',
        tryThis: 'change "bd ~ ~ ~" to "bd ~ ~ [~ bd]", or room(.8) to room(.2) to hear it dry.',
        code: `s("bd ~ ~ ~, ~ hh:3 ~ hh:3")
  .gain(.6).room(.8)`,
      },
      {
        label: 'bass',
        role: 'bass',
        what: 'One long, soft note per bar. attack(.5) fades each note in over half a second.',
        tryThis: 'change attack(.5) to attack(0) to hear the difference attack makes.',
        code: `note("<e2 c2 g1 d2>")
  .s("triangle").attack(.5).release(1).gain(.6)`,
      },
      {
        label: 'chords',
        role: 'chords',
        what: 'A warm pad that swells in and out. Each chord lasts the whole bar.',
        tryThis: 'change gm_pad_warm to gm_pad_choir or gm_pad_halo.',
        code: `chord("<Em9 C^7 G^7 D>").voicing()
  .s("gm_pad_warm").gain(.45).room(.7)`,
      },
      {
        label: 'melody',
        role: 'lead',
        what: 'A few sparse notes with a long echo: delayfeedback(.6) keeps each echo repeating.',
        tryThis: 'add more numbers in the empty bars, or change sine to gm_kalimba.',
        code: `n("<[0 ~ ~ ~] [~ ~ 4 ~] [7 ~ ~ ~] [~ 5 ~ ~]>")
  .scale("E4:minor:pentatonic")
  .s("sine").attack(.05).release(1.5).gain(.35)
  .delay(.5).delayfeedback(.6).room(.9)`,
      },
    ],
  },
];

/** Wraps a comment to `width` columns, each line starting with "// ". */
function comment(text: string, width: number): string {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && (line + ' ' + w).length > width) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.map((l) => `// ${l}`).join('\n');
}

/** Fits the editor pane on a laptop. */
const WIDE = 54;

/**
 * The editor code for a starter. The music comes first and each layer's notes
 * sit under it, so the first thing on screen, even on a phone, is code that
 * plays. With `softWrap`, comments stay on one line for an editor that wraps
 * long lines itself; hard-wrapped ones would break twice on a narrow screen.
 */
export function starterCode(s: Starter, softWrap = false): string {
  const width = softWrap ? Infinity : WIDE;
  const head = [
    `// ${s.name} starter · ${s.bpm} BPM · ${s.key}`,
    '// Change one thing, press Play, listen.',
    `setcpm(${s.bpm}/4) // one loop = one bar`,
  ];
  const body = s.layers.map((l) =>
    [`${l.label}: ${l.code}`, comment(l.what, width), comment(`Try: ${l.tryThis}`, width)].join('\n'),
  );
  return [...head, ...body.map((b) => `\n${b}`)].join('\n') + '\n';
}

/** True when this exact code is one of the starters, unedited. */
export function isStarterCode(code: string): boolean {
  return starters.some((s) => starterCode(s) === code || starterCode(s, true) === code);
}
