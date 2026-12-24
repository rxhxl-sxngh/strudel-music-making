/**
 * The second set of quests: what makes a loop feel alive. The first set ends
 * with a song that plays the same few bars; this one starts from a new, stiff
 * beat and uses what code is good at, small rules that keep changing the
 * output, to loosen it up.
 *
 * Some of these have no single right answer (a fill, an amount of swing, dice),
 * so their tests check a property of the events instead of a list of them.
 */
import type { Lane, Quest } from './quests';

const kick: Lane = { kind: 'hits', name: 'kick', layer: 'beat', sound: /bd$/ };
const clap: Lane = { kind: 'hits', name: 'clap', layer: 'beat', sound: /(cp|sd|sn)$/ };
const rim: Lane = { kind: 'hits', name: 'rim', layer: 'beat', sound: /(rim|rm|rs)$/ };
const HATS = /(hh|hc|oh|ho)$/;

const HATS_SOUND = '\n  .decay(.08)';
const BASS_SOUND = '\n  .s("sawtooth").lpf(450).decay(.2).sustain(.4)';
const MELODY_SOUND = '\n  .s("triangle").decay(.2).sustain(.2)\n  .gain(.6).room(.3)';
const ANSWER_SOUND = '\n  .s("square").lpf(1500).decay(.15).sustain(.2)\n  .gain(.45).delay(.3)';
const CHORD_SOUND = '\n  .s("sawtooth").decay(.2).sustain(.2)\n  .gain(.4).room(.3)';

const KICK_CLAP = 's("bd(3,8), ~ cp ~ cp")';
const BEAT = 's("bd(3,8), ~ cp ~ cp, rm(3,8,1)")';
const BEAT_FILL = `${BEAT}\n  .lastOf(4, x => x.ply(2))`;
const ACCENTS = `s("hh*16")${HATS_SOUND}\n  .gain("[.7 .3]*8")`;
const SWING = `${ACCENTS}\n  .swing(8)`;
const HATS_LOOSE = `${SWING}\n  .degradeBy(.25)`;
const BASS = `note("<d2 bb1 g1 a1>")\n  .struct("x(<3 5>,8)")${BASS_SOUND}`;
const DRIFT = `n("{0 2 3}%4")\n  .scale("D4:minor:pentatonic")${MELODY_SOUND}`;
const ECHO = `${DRIFT}\n  .off(1/8, add(note(12)))`;
const ANSWER = `n("[4 3] [~ 2] 1 0")\n  .scale("D3:minor:pentatonic")${ANSWER_SOUND}`;
const CHORDS = `chord("<Dm Bb Gm A>").voicing()\n  .struct("[~ x]*4")${CHORD_SOUND}`;
const RISE = '\n  .lpf(saw.range(300, 4000).slow(8))';

/** What is already playing when the first of these opens. */
export const aliveBase = { beat: KICK_CLAP };

export const aliveQuests: Quest[] = [
  {
    id: 'accents',
    chapter: 'Groove',
    title: 'Loud, soft, loud, soft',
    goal: 'Sixteen hats at one volume sound like a sewing machine. Make the first hat of every pair clearly louder than the second.',
    cards: ['gain', '*'],
    hints: [
      'Volume is .gain(), and it takes a pattern just as s() does.',
      'There are 16 hats, so 8 pairs. Write one pair of volumes in [ ] and repeat it.',
      '.gain("[.7 .3]*8")',
    ],
    bars: 1,
    layer: 'hats',
    todo: 'loud, soft, 8 times',
    start: `s("hh*16")${HATS_SOUND}`,
    solution: { hats: ACCENTS },
    lanes: [{ kind: 'accent', name: 'hats', layer: 'hats', sound: HATS, slots: 16, ratio: 1.3 }],
    won: 'Louder hits are called accents. The timing did not change at all, yet the hats now have a direction. Drummers do this without thinking, because one hand stroke comes naturally heavier than the next.',
  },
  {
    id: 'swing',
    chapter: 'Groove',
    title: 'A little late on purpose',
    goal: 'Keep all 16 hats, but let the second one of every pair arrive a little late. The first ones stay exactly on the grid.',
    cards: ['swing'],
    hints: [
      'There is a function with this name. It needs to know how many pairs there are in a bar.',
      '16 hats make 8 pairs.',
      'Add .swing(8) to the hats. For more or less of it, try .swingBy(1/2, 8) or .swingBy(1/6, 8).',
    ],
    bars: 1,
    layer: 'hats',
    todo: 'delay the second hat of each pair',
    solution: { hats: SWING },
    lanes: [{ kind: 'swing', name: 'hats', layer: 'hats', sound: HATS, slots: 16, late: [0.1, 0.7] }],
    won: 'Straight became long-short, long-short. Hip-hop, house and jazz all live on some amount of this, and nobody agrees on the right number. Use your ears.',
  },
  {
    id: 'chance',
    chapter: 'Groove',
    title: 'Roll dice for the hats',
    goal: 'Let about a quarter of the hats drop out at random, so no two bars are alike. Anything from a tenth to half of them is fine.',
    cards: ['?', 'degradeBy'],
    hints: [
      'You can do it inside the string with a question mark, or with a function after it.',
      'hh*16? drops half of them. A number after the ? sets how many.',
      's("hh*16?0.25"), or add .degradeBy(.25) at the end.',
    ],
    bars: 1,
    layer: 'hats',
    todo: 'drop a quarter of them at random',
    solution: { hats: HATS_LOOSE },
    lanes: [{ kind: 'chance', name: 'hats', layer: 'hats', sound: HATS, slots: 16, over: 64, keep: [0.4, 0.93], different: 8 }],
    won: 'You cannot test dice with one throw, so the test played 64 bars and checked the average, like a property-based test. The volume and the swing hold the hats together while the details keep changing.',
  },
  {
    id: 'interlock',
    chapter: 'Rhythm',
    title: 'Fit into the gaps',
    goal: 'The kick plays 3 hits over 8 slots. Add a rimshot (rm) with the same 3 over 8, started one slot later, so the two never hit together.',
    cards: ['()', ','],
    hints: [
      'Add a comma after the claps, then write the rimshot like the kick: rm(3,8).',
      'Now they land on top of each other. A third number in the brackets moves the start.',
      'rm(3,8,1)',
    ],
    bars: 1,
    layer: 'beat',
    todo: 'add rm, one slot after the kick',
    solution: { beat: BEAT },
    lanes: [kick, clap, rim],
    won: 'Two copies of one simple rhythm, one of them shifted, and you hear a conversation. This is called interlocking, and a lot of West African and Cuban music is built from it.',
  },
  {
    id: 'pattern-numbers',
    chapter: 'Rhythm',
    title: 'Numbers that take turns',
    goal: 'The bass plays 3 hits over 8 in every bar. Make it 5 hits in bars 2 and 4, and keep the 3 in bars 1 and 3.',
    cards: ['<>', '()'],
    hints: [
      'Only the 3 has to change. Everything else in the line can stay.',
      'What takes turns, one per bar? You used it for the bass notes themselves.',
      '.struct("x(<3 5>,8)")',
    ],
    bars: 4,
    layer: 'bass',
    todo: '3 hits, then 5 hits, taking turns',
    start: `note("<d2 bb1 g1 a1>")\n  .struct("x(3,8)")${BASS_SOUND}`,
    solution: { bass: BASS },
    lanes: [{ kind: 'notes', name: 'bass', layer: 'bass' }],
    won: 'An argument can be a pattern too, almost everywhere in Strudel. One bar leaves space, the next one fills it, and you did not have to write either of them out.',
  },
  {
    id: 'every-fourth',
    chapter: 'Rhythm',
    title: 'A rule for the fourth bar',
    goal: 'Leave the beat alone for three bars and change bar 4 with a function. How it changes is up to you.',
    cards: ['lastOf'],
    hints: [
      'You wrote a fill by hand in quest 11. This time, pass a function that makes one out of the bar you have.',
      '.lastOf(4, x => ...) runs your function on the last of every 4 bars. x is the beat.',
      '.lastOf(4, x => x.ply(2)) plays every hit twice. Also try x.fast(2), x.rev() or x.mask("1 1 1 0").',
    ],
    bars: 4,
    layer: 'beat',
    todo: 'change bar 4 with .lastOf()',
    solution: { beat: BEAT_FILL },
    lanes: [
      { kind: 'differs', name: 'bar 4', layer: 'beat', bar: 3, from: 2 },
      { ...kick, free: 3 } as Lane,
      { ...clap, free: 3 } as Lane,
      { ...rim, free: 3 } as Lane,
    ],
    won: 'The fill is computed from the beat, so if you change the beat, the fill changes with it. That is what a function gives you over a copy.',
  },
  {
    id: 'drift',
    chapter: 'Copies',
    title: 'Three notes, four beats',
    goal: 'Play one note on every beat, going round the same three notes. Because 4 is not a multiple of 3, each bar starts on a different one.',
    cards: ['{}'],
    hints: [
      'Right now the three notes share the bar. They should come at four per bar and wrap around.',
      'Curly brackets do that, with the number of steps per bar after a %.',
      'n("{0 2 3}%4")',
    ],
    bars: 3,
    layer: 'melody',
    todo: 'the same 3 notes, but 4 per bar',
    start: `n("0 2 3")\n  .scale("D4:minor:pentatonic")${MELODY_SOUND}`,
    solution: { melody: DRIFT },
    lanes: [{ kind: 'notes', name: 'melody', layer: 'melody', index: { 62: '0', 67: '2', 69: '3' } }],
    won: 'Three numbers became a tune three bars long. The bass takes four bars, so together they repeat only every twelve. Minimal music and a lot of techno get their hypnotic feel this way.',
  },
  {
    id: 'echo-copy',
    chapter: 'Copies',
    title: 'A melody with a shadow',
    goal: 'Add a copy of the melody that plays an octave higher (12 piano keys) and half a beat later. Half a beat is 1/8 of a bar.',
    cards: ['off', 'add'],
    hints: [
      'One function does all of it: it copies, delays the copy and changes it.',
      '.off(1/8, ...) is the delay. The second argument says what happens to the copy.',
      'Add .off(1/8, add(note(12))) at the end of the melody.',
    ],
    bars: 3,
    layer: 'melody',
    todo: 'add a copy, later and higher',
    solution: { melody: ECHO },
    lanes: [{ kind: 'notes', name: 'melody', layer: 'melody' }],
    won: 'The copy lands in the gaps, so two slow lines sound like one fast one. Classical composers call it a canon, and live coders reach for it all the time because it is one line of code.',
  },
  {
    id: 'turns',
    chapter: 'Copies',
    title: 'Your turn, my turn',
    goal: 'The melody and the new answer talk over each other. Let the melody play in bars 1 and 3, and the answer in bars 2 and 4. You may change the notes of the answer.',
    cards: ['mask', '<>'],
    hints: [
      'This is the on/off switch from quest 12, and both parts need one.',
      'It has to flip every bar: on, off, on, off for the melody, and the opposite for the answer.',
      'Melody .mask("<1 0>"), answer .mask("<0 1>").',
    ],
    bars: 4,
    layer: 'answer',
    todo: 'take turns: .mask() here and on the melody',
    start: ANSWER,
    solution: {
      melody: `${ECHO}\n  .mask("<1 0>")`,
      answer: `${ANSWER}\n  .mask("<0 1>")`,
    },
    lanes: [
      { kind: 'bars', name: 'melody', layer: 'melody' },
      { kind: 'bars', name: 'answer', layer: 'answer' },
    ],
    won: 'This is call and response. You hear it in blues, in gospel, in work songs and between a DJ and a crowd. Leaving room for the other part is what makes it sound like somebody is listening.',
  },
  {
    id: 'home',
    chapter: 'Tension',
    title: 'A chord that wants to go home',
    goal: 'Turn the last chord from Am into A. Listen to how bar 4 now leans into bar 1.',
    cards: ['chord'],
    hints: [
      'Only one letter has to go.',
      'The m stands for minor. Without it, the chord is major.',
      'chord("<Dm Bb Gm A>")',
    ],
    bars: 4,
    layer: 'chords',
    todo: 'make the last chord A',
    start: `chord("<Dm Bb Gm Am>").voicing()\n  .struct("[~ x]*4")${CHORD_SOUND}`,
    solution: { chords: CHORDS },
    lanes: [{ kind: 'notes', name: 'chords', layer: 'chords', anyOctave: true }],
    won: 'One note moved by one piano key, from C to C#. That note sits right below D, the home of this song, and the ear wants it to finish the step. Musicians call this tension, and bar 1 is the release.',
  },
  {
    id: 'rise',
    chapter: 'Tension',
    title: 'Open the filter slowly',
    goal: 'Let the .lpf() of the chords climb from below 800 to above 2000 over 8 bars, then fall back at once and start again.',
    cards: ['lpf', 'saw', 'range'],
    hints: [
      'A number in the code can be a function of time. saw climbs from 0 to 1 and drops back, once per bar.',
      '.range(300, 4000) turns 0 to 1 into frequencies, and .slow(8) makes the climb take 8 bars.',
      '.lpf(saw.range(300, 4000).slow(8))',
    ],
    bars: 8,
    layer: 'chords',
    todo: 'add an .lpf() that climbs for 8 bars',
    solution: { chords: `${CHORDS}${RISE}` },
    lanes: [
      { kind: 'ramp', name: 'lpf', layer: 'chords', key: 'cutoff', fn: 'lpf', unit: 'Hz', from: 800, to: 2000 },
      { kind: 'notes', name: 'chords', layer: 'chords', anyOctave: true },
    ],
    won: 'The notes repeat every four bars, yet it feels as if something is coming. That is a build. Dance tracks often stretch one over a minute or more.',
  },
  {
    id: 'drop',
    chapter: 'Tension',
    title: 'Take it away, then give it back',
    goal: 'Silence the beat, the hats and the bass in bar 8 only. Then listen to what happens when bar 1 comes round again.',
    cards: ['mask', '!'],
    hints: [
      'Three parts need the same line, at the very end of each.',
      'Seven bars on, one bar off. The counts add up to 8.',
      '.mask("<1!7 0>") on the beat, the hats and the bass.',
    ],
    bars: 8,
    layer: 'beat',
    todo: 'add .mask() here, on the hats and on the bass',
    solution: {
      beat: `${BEAT_FILL}\n  .mask("<1!7 0>")`,
      hats: `${HATS_LOOSE}\n  .mask("<1!7 0>")`,
      bass: `${BASS}\n  .mask("<1!7 0>")`,
    },
    lanes: [
      { kind: 'bars', name: 'beat', layer: 'beat' },
      { kind: 'bars', name: 'hats', layer: 'hats' },
      { kind: 'bars', name: 'bass', layer: 'bass' },
    ],
    won: 'You added nothing, and bar 1 hits harder than before. The filter is wide open, the chord wants to resolve, the floor is gone, and then everything lands at once. That moment is the drop.',
  },
];
