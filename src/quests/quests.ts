/**
 * Quests: twelve short challenges, in the spirit of coding katas, that build
 * one song from a single kick drum to a full arrangement.
 *
 * Every quest is data. Its target is the `solution` code itself: the panel
 * draws the events that code makes as a ghost pattern, and the checker
 * compares them with the events the player's code makes. Any code that makes
 * the same events passes, however it is written.
 */

/** One test in a quest. `layer` is the label the quest expects the part to have. */
export type Lane =
  /** Drum hits, found by sound name in any layer. Only the timing has to match. */
  | { kind: 'hits'; name: string; layer: string; sound: RegExp }
  /** Notes in one layer: timing and pitch. With `anyOctave`, C3 and C5 count as the same note. */
  | { kind: 'notes'; name: string; layer: string; anyOctave?: boolean; index?: Record<number, string> }
  /** A control such as the filter: every event in the layer must have it inside a range. */
  | { kind: 'param'; name: string; layer: string; key: string; fn: string; unit: string; min: number; max: number }
  /** Which bars the layer plays in at all. */
  | { kind: 'bars'; name: string; layer: string };

export interface Quest {
  id: string;
  chapter: string;
  title: string;
  /** What to do, in one or two sentences. */
  goal: string;
  /** The idea behind it, in programming terms. */
  idea: string;
  /** Revealed one at a time, from a nudge to nearly the answer. */
  hints: string[];
  /** Bars (cycles) the target covers. */
  bars: number;
  /** The layer to work on, and the TODO comment placed above it. */
  layer: string;
  todo: string;
  /** Code a new layer starts from. Absent when the quest edits a layer that already exists. */
  start?: string;
  /** Layers this quest changes, as they look when it is solved. */
  solution: Record<string, string>;
  lanes: Lane[];
  /** Shown when it passes: what the player just made, in music terms. */
  won: string;
}

export const BPM = 112;
export const CPS = BPM / 4 / 60;
const MARK = '// Quest song';
const HEADER = `${MARK} · C minor · ${BPM} BPM\nsetcpm(${BPM}/4) // one loop = one bar\n`;

const kick: Lane = { kind: 'hits', name: 'kick', layer: 'drums', sound: /bd$/ };
const clap: Lane = { kind: 'hits', name: 'clap', layer: 'drums', sound: /(cp|sd|sn)$/ };
const hats: Lane = { kind: 'hits', name: 'hats', layer: 'drums', sound: /(hh|hc|oh|ho)$/ };
const bassNotes: Lane = { kind: 'notes', name: 'bass', layer: 'bass' };
const chordNotes: Lane = { kind: 'notes', name: 'chords', layer: 'chords', anyOctave: true };
// C minor pentatonic from C4, so the ghost can name each row by its array index.
const melodyNotes: Lane = {
  kind: 'notes',
  name: 'melody',
  layer: 'melody',
  index: { 60: '0', 63: '1', 65: '2', 67: '3', 70: '4', 72: '5' },
};

const BASS_SOUND = '\n  .s("sawtooth").decay(.2).sustain(.4).gain(1.2)';
const CHORD_SOUND = '\n  .s("sawtooth").lpf(1400).decay(.3).sustain(.3)\n  .gain(.45).room(.3)';
const MELODY_SOUND = '\n  .s("square").lpf(1800).decay(.2).sustain(.2)\n  .gain(.5).delay(.25)';

const DRUMS = 's("bd*4, ~ cp ~ cp, [~ hh]*4")';
const DRUMS_FILL = 's("bd*4, <[~ cp ~ cp]!3 [~ cp ~ [cp cp]]>, [~ hh]*4")';
const BASS = `note("<c2 ab1 eb2 bb1>")\n  .struct("[~ x]*4")${BASS_SOUND}\n  .lpf(500)`;
const CHORDS = `chord("<Cm Ab Eb Bb>").voicing()\n  .struct("x(3,8)")${CHORD_SOUND}`;
const MELODY = `n("<[0 1 3 4] [3 ~ 1 0]>")\n  .scale("C4:minor:pentatonic")${MELODY_SOUND}`;

export const quests: Quest[] = [
  {
    id: 'kick',
    chapter: 'Beat',
    title: 'Kick on every beat',
    goal: 'Right now one kick plays at the start of the bar. Make it hit on all four beats.',
    idea: 'The string is an array, and one loop always plays the whole array. Four items means each one gets a quarter of the bar. ~ is null: it takes up a slot but makes no sound.',
    hints: [
      'There are four slots already. Three of them are empty.',
      'Replace each ~ with bd (bass drum, the kick).',
    ],
    bars: 1,
    layer: 'drums',
    todo: 'fill the empty slots with kicks',
    start: 's("bd ~ ~ ~")',
    solution: { drums: 's("bd bd bd bd")' },
    lanes: [kick],
    won: 'That steady pulse is called four on the floor. House, techno and disco are built on it. bd*4 is a shorter way to write it.',
  },
  {
    id: 'backbeat',
    chapter: 'Beat',
    title: 'Clap on 2 and 4',
    goal: 'Keep the four kicks and add a clap (cp) on beats 2 and 4, at the same time as the kicks there.',
    idea: 'A comma inside the string runs two sequences in parallel, like Promise.all. Each side gets the whole bar and divides it up on its own.',
    hints: [
      'Write a comma after the kicks, then a second four-slot pattern for the clap.',
      'Beats 1 and 3 have no clap, so those slots are ~.',
      'The part after the comma is: ~ cp ~ cp',
    ],
    bars: 1,
    layer: 'drums',
    todo: 'add a comma, then the claps',
    solution: { drums: 's("bd*4, ~ cp ~ cp")' },
    lanes: [kick, clap],
    won: 'Beats 2 and 4 are the backbeat, the spot where a crowd claps along. Almost every pop and rock song puts a snare or clap there.',
  },
  {
    id: 'offbeat-hats',
    chapter: 'Beat',
    title: 'Hats between the beats',
    goal: 'Add a hi-hat (hh) exactly halfway between each pair of kicks.',
    idea: 'Square brackets nest: [a b] is one slot split in two, like an array inside an array. *4 repeats something four times inside the time it has.',
    hints: [
      'Think of one beat first: silence in the first half, a hat in the second half.',
      'One beat of that is [~ hh]. You need four of them in the bar.',
      'After another comma, write: [~ hh]*4',
    ],
    bars: 1,
    layer: 'drums',
    todo: 'add hats between the kicks',
    solution: { drums: DRUMS },
    lanes: [kick, clap, hats],
    won: 'You have a complete dance beat. The spots between the beats are called offbeats, and hats there are what make people bounce.',
  },
  {
    id: 'bass-roots',
    chapter: 'Bass',
    title: 'One bass note per bar',
    goal: 'The bass plays c2 forever. Make it step through c2, ab1, eb2 and bb1, one note per bar.',
    idea: 'Angle brackets are a round-robin iterator: "<a b c d>" plays a in the first bar, b in the next, and wraps around. It is arr[bar % arr.length].',
    hints: [
      'With spaces alone, all four notes would squeeze into a single bar. You want one per bar.',
      'Wrap the four notes in < and >.',
      'note("<c2 ab1 eb2 bb1>")',
    ],
    bars: 4,
    layer: 'bass',
    todo: 'play c2 ab1 eb2 bb1, one per bar',
    start: `note("c2")${BASS_SOUND}`,
    solution: { bass: `note("<c2 ab1 eb2 bb1>")${BASS_SOUND}` },
    lanes: [bassNotes],
    won: 'A letter names the note and the number is the octave, so c2 is a low C. These four notes are the skeleton the rest of the song will hang on.',
  },
  {
    id: 'bass-bounce',
    chapter: 'Bass',
    title: 'Make the bass bounce',
    goal: 'Keep the same notes, but play them on the offbeats, in the gaps between the kicks.',
    idea: '.struct() separates rhythm from pitch: the notes are the data and the struct is the schedule. x means play now, ~ means rest.',
    hints: [
      'You already wrote this rhythm for the hats.',
      'Add .struct("...") after note(...), using x where the hats had hh.',
      '.struct("[~ x]*4")',
    ],
    bars: 4,
    layer: 'bass',
    todo: 'add .struct("...")',
    solution: { bass: `note("<c2 ab1 eb2 bb1>")\n  .struct("[~ x]*4")${BASS_SOUND}` },
    lanes: [bassNotes],
    won: 'Kick and bass now take turns, so neither covers the other. Producers call that space, and it makes both sound bigger.',
  },
  {
    id: 'bass-filter',
    chapter: 'Bass',
    title: 'Take the edge off',
    goal: 'The bass is buzzy. Add a low-pass filter with .lpf() set somewhere between 200 and 800.',
    idea: 'A low-pass filter is array.filter() for sound: it keeps frequencies below the cutoff and drops the ones above. The number is in hertz, so lower means darker.',
    hints: [
      'Chain it on the end of the bass, like any other method.',
      '.lpf(500) is a good start. Then try 200 and 800 and listen to the difference.',
    ],
    bars: 4,
    layer: 'bass',
    todo: 'add .lpf(...), 200 to 800',
    solution: { bass: BASS },
    lanes: [
      bassNotes,
      { kind: 'param', name: 'lpf', layer: 'bass', key: 'cutoff', fn: 'lpf', unit: 'Hz', min: 200, max: 800 },
    ],
    won: 'Dark, round and out of the way. Filtering each part so they do not fight over the same frequencies is most of what mixing is.',
  },
  {
    id: 'chords',
    chapter: 'Chords',
    title: 'Chords that follow the bass',
    goal: 'The chords are stuck on Cm. Move through Cm, Ab, Eb and Bb, one chord per bar.',
    idea: 'A chord is an array of notes played at once, and its name is a lookup key: "Cm" returns C, Eb and G. voicing() decides which octave each note lands in.',
    hints: [
      'You solved this shape already, with the bass notes.',
      'Angle brackets work for chord names too.',
      'chord("<Cm Ab Eb Bb>").voicing()',
    ],
    bars: 4,
    layer: 'chords',
    todo: 'play Cm Ab Eb Bb, one per bar',
    start: `chord("Cm").voicing()${CHORD_SOUND}`,
    solution: { chords: `chord("<Cm Ab Eb Bb>").voicing()${CHORD_SOUND}` },
    lanes: [chordNotes],
    won: 'Each chord is named after the bass note under it, so the two layers agree. This four-chord loop has carried a lot of hit songs.',
  },
  {
    id: 'chord-rhythm',
    chapter: 'Chords',
    title: 'Three hits spread over eight',
    goal: 'Give the chords a rhythm: 3 hits spread as evenly as possible over 8 slots.',
    idea: 'x(3,8) is a Euclidean rhythm. Spreading 3 hits over 8 slots is the same problem as drawing a sloped line on a pixel grid. It cannot come out even, and that unevenness is the groove.',
    hints: [
      'Use .struct() again, as you did for the bass.',
      'Inside struct, x(3,8) means 3 plays over 8 slots.',
      '.struct("x(3,8)")',
    ],
    bars: 4,
    layer: 'chords',
    todo: 'add .struct("..."), 3 over 8',
    solution: { chords: CHORDS },
    lanes: [chordNotes],
    won: 'This rhythm is called the tresillo. It drives reggaeton, New Orleans jazz and a great deal of modern pop.',
  },
  {
    id: 'melody',
    chapter: 'Melody',
    title: 'Index into the scale',
    goal: 'Climb through the scale with four notes in the bar. Read the row numbers on the ghost pattern to see which ones.',
    idea: 'A scale is an array of notes that sound good together, and n() is an index into it. Every index is a note that fits, so you cannot pick a wrong one.',
    hints: [
      'The ghost has four notes, evenly spaced, so the string needs four numbers.',
      'Read the ghost from left to right. The number at the start of each row is the index.',
      'n("0 1 3 4")',
    ],
    bars: 1,
    layer: 'melody',
    todo: 'four numbers, read off the ghost',
    start: `n("0")\n  .scale("C4:minor:pentatonic")${MELODY_SOUND}`,
    solution: { melody: `n("0 1 3 4")\n  .scale("C4:minor:pentatonic")${MELODY_SOUND}` },
    lanes: [melodyNotes],
    won: 'The scale is C minor pentatonic: five notes that get along with almost anything. Index 0 is home, the note that sounds finished.',
  },
  {
    id: 'answer',
    chapter: 'Melody',
    title: 'Question and answer',
    goal: 'Keep your climb in bar 1, and answer it in bar 2 with a line that walks back down to 0. Leave a gap where the ghost has one.',
    idea: 'Brackets compose. [...] groups a whole bar into one item, and <...> picks one item per bar, so "<[bar 1] [bar 2]>" alternates two bars.',
    hints: [
      'Wrap the four numbers you have in [ ], then put < > around everything.',
      'Bar 2 has three notes and one rest. The rest is a ~.',
      'n("<[0 1 3 4] [3 ~ 1 0]>")',
    ],
    bars: 2,
    layer: 'melody',
    todo: 'add a bar that walks back to 0',
    solution: { melody: MELODY },
    lanes: [melodyNotes],
    won: 'The first bar goes up and feels like a question. The second lands on home and feels like an answer. Most melodies are built from pairs like this.',
  },
  {
    id: 'fill',
    chapter: 'Song',
    title: 'A fill every fourth bar',
    goal: 'Leave the claps alone for three bars. In bar 4, turn the last clap into two quick ones.',
    idea: 'This is if (bar % 4 === 3). In a pattern you write it as four bars in < >, and ! copies an item: a!3 is a a a.',
    hints: [
      'Only the clap part changes. Wrap it as <[normal bar]!3 [special bar]>.',
      'The special bar is the normal one with its last cp replaced by [cp cp].',
      '<[~ cp ~ cp]!3 [~ cp ~ [cp cp]]>',
    ],
    bars: 4,
    layer: 'drums',
    todo: 'in bar 4 only, double the last clap',
    solution: { drums: DRUMS_FILL },
    lanes: [kick, clap, hats],
    won: 'That small stumble is a fill. It tells the listener that a new section is about to start, even if they never notice it.',
  },
  {
    id: 'song',
    chapter: 'Song',
    title: 'Turn the loop into a song',
    goal: 'Bring the layers in one at a time over 8 bars. Chords play throughout, bass enters at bar 3, drums at bar 5 and melody at bar 7.',
    idea: '.mask() is a feature flag per bar: 1 lets the layer through and 0 silences it. "<0!2 1!6>" is two bars off, then six bars on.',
    hints: [
      'Add .mask("<...>") to the end of the bass, drums and melody. The chords need nothing.',
      'The two counts always add up to 8. The bass is off for 2 bars and on for 6.',
      'Bass "<0!2 1!6>", drums "<0!4 1!4>", melody "<0!6 1!2>".',
    ],
    bars: 8,
    layer: 'bass',
    todo: 'add .mask() here, then the rest',
    solution: {
      drums: `${DRUMS_FILL}\n  .mask("<0!4 1!4>")`,
      bass: `${BASS}\n  .mask("<0!2 1!6>")`,
      chords: CHORDS,
      melody: `${MELODY}\n  .mask("<0!6 1!2>")`,
    },
    lanes: [
      { kind: 'bars', name: 'chords', layer: 'chords' },
      { kind: 'bars', name: 'bass', layer: 'bass' },
      { kind: 'bars', name: 'drums', layer: 'drums' },
      { kind: 'bars', name: 'melody', layer: 'melody' },
    ],
    won: 'You started with one kick and wrote a song with a beat, a bass line, chords, a melody and a build. Every part of it is code you can read.',
  },
];

/** The layers as they look once quests 0 to `index` are solved. */
export function solvedLayers(index: number): Record<string, string> {
  return Object.assign({}, ...quests.slice(0, index + 1).map((q) => q.solution));
}

const TODO = /^[ \t]*\/\/ TODO \(quest \d+\):.*\n?/gm;

/** Puts the quest's TODO comment above its layer, replacing any older one. */
function withTodo(code: string, index: number): string {
  const q = quests[index];
  const clean = code.replace(TODO, '');
  const at = findLayer(clean, q.layer)?.label;
  if (at === undefined) return clean;
  return `${clean.slice(0, at)}// TODO (quest ${index + 1}): ${q.todo}\n${clean.slice(at)}`;
}

/**
 * The code a quest opens with. When the player arrives from the previous
 * quest their own code carries on; otherwise the earlier quests are filled in.
 */
export function questCode(index: number, carryOn?: string): string {
  const q = quests[index];
  let code = carryOn;
  if (code === undefined) {
    const blocks = Object.entries(solvedLayers(index - 1)).map(([label, body]) => `\n${label}: ${body}\n`);
    code = HEADER + blocks.join('');
  }
  if (q.start && !findLayer(code, q.layer)) code = `${code.trimEnd()}\n\n${q.layer}: ${q.start}\n`;
  return withTodo(code, index);
}

/** The player's code with the quest's solution written into it. */
export function applySolution(code: string, index: number): string {
  let out = code.replace(TODO, '');
  for (const [label, body] of Object.entries(quests[index].solution)) {
    const found = findLayer(out, label);
    out = found
      ? out.slice(0, found.start) + body + out.slice(found.end)
      : `${out.trimEnd()}\n\n${label}: ${body}\n`;
  }
  return out;
}

/** Only the parts of the solution that differ from what earlier quests left behind. */
export function answerText(index: number): string {
  const before = solvedLayers(index - 1);
  return Object.entries(quests[index].solution)
    .filter(([label, body]) => before[label] !== body)
    .map(([label, body]) => `${label}: ${body}`)
    .join('\n\n');
}

/** The quest song as a song of the player's own: the same code without the quest marks. */
export const ownCode = (code: string) => code.replace(TODO, '').replace(MARK, '// My song');

export const isQuestCode = (code: string) => code.includes(MARK);

const LABEL_LINE = /^[ \t]*[A-Za-z_$][\w$]*[ \t]*:(?!:)/m;

/** Where a labelled layer sits in the code: `label` is the start of its line, [start, end) is its expression. */
export function findLayer(code: string, label: string): { label: number; start: number; end: number } | undefined {
  const m = new RegExp(`^[ \\t]*${label}[ \\t]*:(?!:)[ \\t]*`, 'm').exec(code);
  if (!m) return undefined;
  const start = m.index + m[0].length;
  let body = code.slice(start);
  // The layer runs until the next label, or a blank line followed by something that isn't indented.
  for (const stop of [LABEL_LINE, /\n[ \t]*\n(?=[^\s.])/]) {
    const cut = stop.exec(body);
    if (cut && cut.index > 0) body = body.slice(0, cut.index);
  }
  // Comments just above the next layer belong to that layer.
  body = body.replace(/(\n[ \t]*(\/\/[^\n]*)?)+$/, '');
  return { label: m.index, start, end: start + body.length };
}
