/**
 * The concept cards: what each Strudel function means to someone who codes but
 * doesn't know music. This is the only place that explains a function. The
 * quests and the Shape tab show these same texts, and everything else links here
 * with a `data-card` button, so fix a wording here and it is fixed everywhere.
 *
 * One pass through the code is a "bar" in all of them; a "loop" is anything
 * that repeats. Pure data. The before/after snippets are real Strudel
 * code; the pictures are drawn from the events they produce, and cards.test.ts
 * runs every one of them.
 */

export type Group = 'Make sound' | 'Mini-notation' | 'Time' | 'Repeat and vary' | 'Layers' | 'Pitch' | 'Shape the sound' | 'Space and effects';

/** Effects don't move events, so those cards get a drawing of the sound instead. */
export type Art =
  | { kind: 'spectrum'; filter?: 'low' | 'high' | 'band'; at?: number; q?: number }
  | { kind: 'envelope'; a: number; d: number; s: number; r: number }
  | { kind: 'echo'; gap: number; feedback: number; wet: number }
  | { kind: 'reverb'; wet: number; size: number }
  | { kind: 'wave'; shape: 'sine' | 'sawtooth'; crush?: number; hold?: number; drive?: number; vib?: number; fm?: number; freq?: number }
  | { kind: 'tempo'; beats: number };

export interface Card {
  id: string;
  /** Function names (or mini-notation symbols) that open this card. */
  names: string[];
  group: Group;
  /** What it does, in a few plain words. */
  title: string;
  /** The same idea as code you already know. */
  analogy: string;
  /** What that means for the music. */
  text: string;
  before: string;
  after: string;
  /** Bars to draw; more than one for things that change from bar to bar. */
  cycles?: number;
  /** Rows: by pitch or sound (default), or by left and right ear. */
  rows?: 'ears';
  /** Drawings to use instead of events, before and after. */
  art?: [Art, Art];
  /** Code to play instead of the shown code, when running it would touch the user's song. */
  play?: [string, string];
  see?: string[];
}

const saw = 'note("c2 c2 g2 eb2").s("sawtooth")';
const pluck = 'note("c4 eb4 g4 ~")';
const pluckArt: Art = { kind: 'envelope', a: 0.01, d: 0.05, s: 0.6, r: 0.02 };

export const cards: Card[] = [
  // ---- make sound
  {
    id: 's', names: ['s', 'sound'], group: 'Make sound', title: 'Which sound to play',
    analogy: "play(sounds['bd'])",
    text: 'Sounds are looked up by name: "bd" is a kick drum (the low thump), "sd" a snare (the crack), "hh" a hi-hat (the tick), "cp" a clap. Several names in one string share the bar equally. "sawtooth" and "sine" are synths: the computer makes the wave, so they can play any note.',
    before: 's("bd")', after: 's("bd hh sd hh")', see: ['note', 'bank', 'steps'],
  },
  {
    id: 'note', names: ['note'], group: 'Make sound', title: 'Which pitch to play',
    analogy: "freq = 440 * 2 ** ((note - 69) / 12)",
    text: 'Letters name the notes and the digit is the octave: higher digit, higher sound. c4 has twice the frequency of c3 and sounds like a higher copy of it. The b in eb3 means flat, one piano key lower. Plain numbers work too, one per piano key: 60 is c4, 61 the key above it.',
    before: 'note("c3")', after: 'note("c3 e3 g3 c4")', see: ['n', 'scale', 'chord'],
  },
  {
    id: 'n', names: ['n'], group: 'Make sound', title: 'Pick by number',
    analogy: 'scale[n]   // or samples[n]',
    text: 'An index, starting at 0. With .scale() it picks a note from that scale, so every number fits the song, and negative numbers go lower. With a drum it picks which recording of that drum to use.',
    before: 'n("0").scale("C4:minor:pentatonic")', after: 'n("0 2 4 7").scale("C4:minor:pentatonic")', see: ['scale', 'note'],
  },
  {
    id: 'chord', names: ['chord'], group: 'Make sound', title: 'Several notes at once',
    analogy: "chords['Cm7'].forEach(play)   // [0, 3, 7, 10]",
    text: 'A chord is a list of notes played together, and the name looks the list up. The capital letter is the note it is built on, m makes it darker (minor), and a 7 or 9 adds notes for a richer, jazzier sound. Some chords sound restless and pull towards the next one; others feel like arriving, and songs move between the two. ^7 is the dreamy kind. Follow it with .voicing() to get actual notes.',
    before: 'note("c4")', after: 'chord("Cm7").voicing()', see: ['voicing', 'arp', 'alternate'],
  },
  {
    id: 'bank', names: ['bank'], group: 'Make sound', title: 'Which drum machine',
    analogy: 'import { bd, sd } from "RolandTR909"',
    text: 'A drum machine is a box with its own set of drum sounds. Your pattern stays the same and the bank picks the box, so "bd" becomes the kick of that machine.',
    before: 's("bd sd")', after: 's("bd sd").bank("RolandTR909")', see: ['s'],
  },
  {
    id: 'setcpm', names: ['setcpm', 'setcps', 'cpm'], group: 'Make sound', title: 'How fast the song runs',
    analogy: 'setInterval(playBar, 60_000 / cpm)',
    text: 'The tempo, in bars per minute. One bar is one pass through your code. Musicians count beats instead, and a bar here has 4 of them, so setcpm(120/4) is 120 beats per minute (BPM). House sits near 124, hip-hop near 90. setcps counts bars per second.',
    before: 'setcpm(60/4)', after: 'setcpm(120/4)',
    art: [{ kind: 'tempo', beats: 4 }, { kind: 'tempo', beats: 8 }], play: ['s("bd hh sd hh")', 's("bd hh sd hh").fast(2)'], see: ['fast'],
  },
  {
    id: 'signal', names: ['sine', 'cosine', 'saw', 'tri', 'square', 'rand', 'perlin', 'isaw'], group: 'Make sound', title: 'A value that moves by itself',
    analogy: 'saw = t => t % 1   // t in bars; sine is a smooth wave',
    text: 'A function of time that glides between 0 and 1 once per bar, for turning a setting automatically. saw climbs and drops back (a build), tri goes up and down, square flips, rand jumps about, perlin wanders. Stretch it to the values you need with .range().',
    before: 's("hh*16")', after: 's("hh*16").gain(sine)', see: ['range', 'segment', 'gain'],
  },
  {
    id: 'silence', names: ['silence', 'hush'], group: 'Make sound', title: 'Nothing at all',
    analogy: 'return []',
    text: 'An empty pattern. Handy as the "off" value when you swap parts in and out.',
    before: 's("bd sd")', after: 'cat(s("bd sd"), silence)', cycles: 2, see: ['rest', 'mask'],
  },

  // ---- mini-notation
  {
    id: 'steps', names: ['[]'], group: 'Mini-notation', title: 'Squeeze several into one step',
    analogy: "['bd', ['sd', 'sd'], 'hh']   // nested array",
    text: 'Items in a string share the bar equally. Square brackets nest: everything inside shares one step, so it plays faster. Use them for quick double hits, or to make a whole bar count as one item.',
    before: 's("bd sd hh")', after: 's("bd [sd sd] hh")', see: ['repeat', 'rest', 'layers'],
  },
  {
    id: 'alternate', names: ['<>'], group: 'Mini-notation', title: 'Take turns, one per bar',
    analogy: 'items[bar % items.length]',
    text: 'Each bar plays the next item, then it starts over. Use it for chords that change, a bass that moves, or a different ending every few bars. It also works on a number inside another pattern: x(<3 5>,8) plays 3 hits in one bar and 5 in the next.',
    before: 'note("c3")', after: 'note("<c3 eb3 g3 f3>")', cycles: 4, see: ['cat', 'every'],
  },
  {
    id: 'repeat', names: ['*'], group: 'Mini-notation', title: 'Repeat inside the step',
    analogy: 'for (let i = 0; i < 4; i++) play(hh)',
    text: 'Plays the item that many times in the time it already has. bd*4 is the steady thump of house music, known as four on the floor.',
    before: 's("hh")', after: 's("hh*4")', see: ['fast', 'ply', 'replicate'],
  },
  {
    id: 'slowdown', names: ['/'], group: 'Mini-notation', title: 'Stretch over several bars',
    analogy: 'playPart(items, bar % 2, 2)',
    text: 'The opposite of *. [a b c d]/2 takes two bars to get through, so each bar plays half of it.',
    before: 'note("[c3 d3 eb3 g3]")', after: 'note("[c3 d3 eb3 g3]/2")', cycles: 2, see: ['slow', 'repeat'],
  },
  {
    id: 'rest', names: ['~', '-'], group: 'Mini-notation', title: 'A step of silence',
    analogy: "['bd', null, 'sd', null]",
    text: 'Takes up a step and plays nothing. The gaps are as much a part of the rhythm as the hits, so removing a hit is often better than adding one.',
    before: 's("bd bd sd bd")', after: 's("bd ~ sd ~")', see: ['steps', 'struct'],
  },
  {
    id: 'layers', names: [','], group: 'Mini-notation', title: 'Play these at the same time',
    analogy: 'Promise.all([kick(), hats()])',
    text: 'Commas separate parts that run in parallel, each with the whole bar to itself. With notes it makes a chord: "c3,e3,g3".',
    before: 's("bd sd")', after: 's("bd sd, hh*4")', see: ['stack', 'chord'],
  },
  {
    id: 'replicate', names: ['!'], group: 'Mini-notation', title: 'Copy into more steps',
    analogy: "[...Array(3).fill('bd'), 'sd']",
    text: 'bd!3 is the same as writing bd bd bd, three full steps. Inside < > it means the same item for three bars. Compare bd*3, which squeezes three hits into one step.',
    before: 's("bd sd")', after: 's("bd!3 sd")', see: ['repeat', 'weight'],
  },
  {
    id: 'weight', names: ['@'], group: 'Mini-notation', title: 'Hold it for longer',
    analogy: 'flex-grow: 3',
    text: 'Gives an item more than one step of time. "c3@3 g3" holds the first note three times as long as the second.',
    before: 'note("c3 g3")', after: 'note("c3@3 g3")', see: ['replicate', 'steps'],
  },
  {
    id: 'maybe', names: ['?'], group: 'Mini-notation', title: 'Maybe play it',
    analogy: 'if (Math.random() < 0.5) play(hh)',
    text: 'A coin flip for every hit. A little chance keeps hi-hats from sounding like a machine. hh?0.2 skips only 20% of them.',
    before: 's("hh*8")', after: 's("hh*8?")', cycles: 2, see: ['degradeBy', 'sometimes'],
  },
  {
    id: 'variant', names: [':'], group: 'Mini-notation', title: 'Pass a second value',
    analogy: "samples['hh'][2]",
    text: 'After a drum name it picks another recording of that drum, counting from 0. In a scale name it joins the parts: "C4:minor" is the note to start from and the kind of scale.',
    before: 's("hh hh hh hh")', after: 's("hh hh:1 hh:2 hh:3")', see: ['n', 'scale'],
  },
  {
    id: 'euclid-mini', names: ['()'], group: 'Mini-notation', title: 'Spread hits evenly',
    analogy: 'slots.filter((_, i) => (i * 3) % 8 < 3)',
    text: 'bd(3,8) cuts the time into 8 slots and spreads 3 hits over them as evenly as whole numbers allow. 8 does not divide by 3, so the gaps come out uneven, and that is what makes it groove. A third number moves everything later by that many slots, so bd(3,8,1) fits into gaps that bd(3,8) leaves.',
    before: 's("bd*8")', after: 's("bd(3,8)")', see: ['euclid', 'struct'],
  },
  {
    id: 'polymeter', names: ['{}'], group: 'Mini-notation', title: 'Loop at its own length',
    analogy: 'items[step++ % items.length]',
    text: '{a b c}%4 always plays 4 steps per bar and wraps around, however many items there are. Three items over four steps start somewhere new each bar, so the pattern drifts against the rest, and nothing repeats until both lengths fit together.',
    before: 'note("[c3 eb3 g3]")', after: 'note("{c3 eb3 g3}%4")', cycles: 3, see: ['alternate'],
  },

  // ---- time
  {
    id: 'fast', names: ['fast', 'density'], group: 'Time', title: 'Run the pattern faster',
    analogy: 'for (let i = 0; i < 2; i++) playPattern({ speed: 2 })',
    text: 'Plays the whole pattern that many times per bar. The notes keep their pitch; only the timing gets denser.',
    before: 's("bd hh sd hh")', after: 's("bd hh sd hh").fast(2)', see: ['slow', 'repeat', 'ply'],
  },
  {
    id: 'slow', names: ['slow', 'sparsity'], group: 'Time', title: 'Stretch the pattern out',
    analogy: 'playPattern({ speed: 1 / 2 })',
    text: 'Spreads the pattern over that many bars. On a moving value like sine it makes the movement slower: slow(16) takes 16 bars for one round trip.',
    before: 'note("c3 eb3 g3 bb3")', after: 'note("c3 eb3 g3 bb3").slow(2)', cycles: 2, see: ['fast', 'slowdown'],
  },
  {
    id: 'rev', names: ['rev'], group: 'Time', title: 'Play each bar backwards',
    analogy: 'bar.toReversed()',
    text: 'Reverses the order of the notes within every bar. The sounds themselves still play forwards.',
    before: 'note("c3 d3 eb3 g3")', after: 'note("c3 d3 eb3 g3").rev()', see: ['palindrome', 'jux'],
  },
  {
    id: 'palindrome', names: ['palindrome'], group: 'Time', title: 'Forwards, then backwards',
    analogy: 'bar % 2 ? notes.toReversed() : notes',
    text: 'Every second bar runs in reverse. A cheap way to make a one-bar melody take twice as long to repeat.',
    before: 'note("c3 d3 eb3 g3")', after: 'note("c3 d3 eb3 g3").palindrome()', cycles: 2, see: ['rev', 'iter'],
  },
  {
    id: 'iter', names: ['iter', 'iterBack'], group: 'Time', title: 'Start one step later each bar',
    analogy: '[...notes.slice(bar % 4), ...notes.slice(0, bar % 4)]',
    text: 'Rotates the pattern by one step per bar, so the same notes keep landing in new places. iter(4) counts in quarters of a bar and is back where it started after four bars. iterBack rotates the other way.',
    before: 'note("c3 d3 eb3 g3")', after: 'note("c3 d3 eb3 g3").iter(4)', cycles: 4, see: ['palindrome', 'early'],
  },
  {
    id: 'early', names: ['early', 'late'], group: 'Time', title: 'Shift it in time',
    analogy: 'event.time += 1/8   // late(1/8)',
    text: 'late pushes a pattern back and early pulls it forward, in fractions of a bar. Tiny amounts, like late(.01), make a beat feel relaxed.',
    before: 's("bd sd")', after: 's("bd sd").late(1/8)', see: ['off', 'swingBy'],
  },
  {
    id: 'swingBy', names: ['swingBy', 'swing'], group: 'Time', title: 'Make it swing',
    analogy: 'if (step % 2 === 1) event.time += delay',
    text: 'Plays every second hit a little late, so the rhythm goes long-short, long-short, like skipping instead of marching. You hear it in jazz and lo-fi. swing(4) does it for 4 pairs of hits per bar; swingBy also sets how late.',
    before: 's("hh*8")', after: 's("hh*8").swingBy(1/3, 4)', see: ['early'],
  },
  {
    id: 'struct', names: ['struct'], group: 'Time', title: 'Give it a new rhythm',
    analogy: "rhythm.map(x => x && valueAt(x.time))",
    text: 'The rhythm comes from this string and the notes come from the pattern before it: x plays, ~ rests. So you can change when notes play without touching which notes they are.',
    before: 'note("<c2 g2>")', after: 'note("<c2 g2>").struct("x ~ x x")', cycles: 2, see: ['mask', 'euclid'],
  },
  {
    id: 'mask', names: ['mask'], group: 'Time', title: 'Let only some of it through',
    analogy: 'notes.filter(n => mask[n.time])',
    text: 'An on/off switch: 1 lets the pattern through and 0 silences it. With < > it switches whole bars, so "<0!2 1!6>" is two bars off, then six bars on. That is how parts come and go in a song. Taking parts away for a moment also makes their return hit harder.',
    before: 's("hh*4")', after: 's("hh*4").mask("<1 0>")', cycles: 2, see: ['struct', 'alternate'],
  },
  {
    id: 'euclid', names: ['euclid', 'euclidRot', 'euclidLegato'], group: 'Time', title: 'Spread hits evenly',
    analogy: 'slots.filter((_, i) => (i * 3) % 8 < 3)',
    text: 'The same as writing (3,8) after a name: euclid(3, 8) spreads 3 hits over 8 slots as evenly as whole numbers allow. Try (5, 8) or (7, 16) for instant rhythms that sound deliberate.',
    before: 's("bd")', after: 's("bd").euclid(3, 8)', see: ['euclid-mini', 'struct'],
  },
  {
    id: 'ply', names: ['ply'], group: 'Time', title: 'Stutter every note',
    analogy: 'notes.flatMap(n => [n, n])',
    text: 'Repeats each note inside its own step. fast(2) would play the whole phrase twice; ply(2) doubles each note where it stands.',
    before: 'note("c3 eb3 g3")', after: 'note("c3 eb3 g3").ply(2)', see: ['fast', 'repeat'],
  },
  {
    id: 'segment', names: ['segment', 'seg'], group: 'Time', title: 'Read a moving value in steps',
    analogy: 'Array.from({ length: 8 }, (_, i) => f(i / 8))',
    text: 'Reads something continuous, like sine, that many times per bar. Each reading is a separate step, so it can play a note.',
    before: 'n(sine.range(0, 7).segment(2)).scale("C4:minor")', after: 'n(sine.range(0, 7).segment(8)).scale("C4:minor")', see: ['signal', 'range'],
  },
  {
    id: 'clip', names: ['clip', 'legato'], group: 'Time', title: 'How long notes are held',
    analogy: 'note.duration *= 0.4',
    text: 'Below 1 the notes are cut short and feel punchy. At 1 each one fills its step exactly. Above 1 they ring on into the next.',
    before: 'note("c3 eb3 g3 bb3")', after: 'note("c3 eb3 g3 bb3").clip(.4)', see: ['sustain', 'release'],
  },

  // ---- repeat and vary
  {
    id: 'every', names: ['every', 'firstOf'], group: 'Repeat and vary', title: 'Change it every few bars',
    analogy: 'if (bar % 4 === 0) f()',
    text: 'Runs the function on the first of every 4 bars and leaves the others alone, so a repeating bar gets a change before the ear stops listening.',
    before: 's("bd hh sd hh")', after: 's("bd hh sd hh").every(4, x => x.fast(2))', cycles: 4, see: ['lastOf', 'sometimes', 'alternate'],
  },
  {
    id: 'lastOf', names: ['lastOf'], group: 'Repeat and vary', title: 'Change the last of every few bars',
    analogy: 'if (bar % 4 === 3) f()',
    text: 'Like every, but on the last bar of the group. Drummers do this: a short flourish, called a fill, tells you that something new is about to start.',
    before: 's("bd hh sd hh")', after: 's("bd hh sd hh").lastOf(4, x => x.ply(2))', cycles: 4, see: ['every'],
  },
  {
    id: 'sometimes', names: ['sometimes', 'sometimesBy', 'often', 'rarely', 'almostNever', 'almostAlways', 'someCycles', 'someCyclesBy'], group: 'Repeat and vary', title: 'Change it at random',
    analogy: 'notes.map(n => Math.random() < 0.5 ? f(n) : n)',
    text: 'Flips a coin for each note and applies the function if it wins. rarely is about 25%, often 75%, and sometimesBy takes your own odds. someCycles flips once per bar instead.',
    before: 'note("c3 c3 c3 c3 c3 c3 c3 c3")', after: 'note("c3 c3 c3 c3 c3 c3 c3 c3").sometimes(add(note(12)))', cycles: 2, see: ['degradeBy', 'every'],
  },
  {
    id: 'degradeBy', names: ['degradeBy', 'degrade'], group: 'Repeat and vary', title: 'Drop notes at random',
    analogy: 'notes.filter(() => Math.random() >= 0.5)',
    text: 'Throws away that share of the notes, differently each bar. Try degradeBy(.2) on busy hi-hats.',
    before: 's("hh*8")', after: 's("hh*8").degradeBy(.5)', cycles: 2, see: ['maybe', 'sometimes'],
  },
  {
    id: 'chunk', names: ['chunk'], group: 'Repeat and vary', title: 'Change one part at a time',
    analogy: 'parts[bar % 4] = f(parts[bar % 4])',
    text: 'Cuts the bar into 4 parts and applies the function to a different part each bar, walking through it.',
    before: 's("hh*4")', after: 's("hh*4").chunk(4, x => x.ply(2))', cycles: 4, see: ['every', 'iter'],
  },
  {
    id: 'cat', names: ['cat', 'slowcat'], group: 'Repeat and vary', title: 'One after another',
    analogy: 'for (const part of parts) await part()',
    text: 'Plays each pattern for one whole bar, then the next, then starts over. It is < > for whole patterns.',
    before: 's("bd hh sd hh")', after: 'cat(s("bd hh sd hh"), s("bd*4"))', cycles: 2, see: ['alternate', 'seq', 'arrange'],
  },
  {
    id: 'seq', names: ['seq', 'fastcat', 'sequence'], group: 'Repeat and vary', title: 'One after another, in one bar',
    analogy: '[...a, ...b]   // squeezed into one bar',
    text: 'Like cat, but all the patterns share a single bar, so each one gets faster. Same as writing them side by side in a string.',
    before: 's("bd sd")', after: 'seq(s("bd sd"), s("hh*3"))', see: ['cat', 'steps'],
  },
  {
    id: 'arrange', names: ['arrange'], group: 'Repeat and vary', title: 'Lay out a whole song',
    analogy: 'await intro({ bars: 2 }); await drop({ bars: 2 })',
    text: 'Each pair is [how many bars, what to play]. This is how a loop becomes a song: a quiet start, a build-up, the loud part (the drop), an ending.',
    before: 's("bd*4")', after: 'arrange([2, s("hh*4")], [2, s("bd*4, hh*8")])', cycles: 4, see: ['cat', 'mask'],
  },

  // ---- layers
  {
    id: 'stack', names: ['stack'], group: 'Layers', title: 'Play patterns together',
    analogy: 'Promise.all([drums(), bass()])',
    text: 'Runs several patterns in parallel on the same clock. A song is mostly this: drums, bass, chords and melody, stacked.',
    before: 's("bd sd")', after: 'stack(s("bd sd"), s("hh*4"))', see: ['layers', 'cat', 'superimpose'],
  },
  {
    id: 'off', names: ['off'], group: 'Layers', title: 'Add a delayed, changed copy',
    analogy: '[...notes, ...f(notes).map(n => delay(n, 1/8))]',
    text: 'Plays the original plus a copy that starts later and goes through your function. A copy 1/8 of a bar later and 12 piano keys (an octave) higher makes a simple tune answer itself.',
    before: 'note("c3 eb3 g3 ~")', after: 'note("c3 eb3 g3 ~").off(1/8, add(note(12)))', see: ['superimpose', 'delay', 'jux'],
  },
  {
    id: 'superimpose', names: ['superimpose'], group: 'Layers', title: 'Add a changed copy on top',
    analogy: '[...notes, ...f(notes)]',
    text: 'Keeps the original and plays a changed copy with it. A copy 7 piano keys higher makes a line thicker; one that is .1 higher makes it shimmer, like two singers slightly out of tune.',
    before: 'note("c3 eb3 g3")', after: 'note("c3 eb3 g3").superimpose(add(note(7)))', see: ['layer', 'off'],
  },
  {
    id: 'layer', names: ['layer', 'apply'], group: 'Layers', title: 'Run several versions at once',
    analogy: 'fns.flatMap(f => f(notes))',
    text: 'Sends the pattern through each function and plays all the results together. Unlike superimpose, the original is only heard if one of the functions returns it.',
    before: 'note("c3 eb3 g3")', after: 'note("c3 eb3 g3").layer(x => x.sub(note(12)), x => x.add(note(7)))', see: ['superimpose', 'stack'],
  },
  {
    id: 'jux', names: ['jux', 'juxBy'], group: 'Layers', title: 'A different version in each ear',
    analogy: 'left = notes; right = f(notes)',
    text: 'The left speaker plays the original and the right one plays the changed copy. jux(rev) sounds huge on headphones for so little code.',
    before: 'note("c3 d3 eb3 g3")', after: 'note("c3 d3 eb3 g3").jux(rev)', rows: 'ears', see: ['pan', 'rev', 'superimpose'],
  },

  // ---- pitch
  {
    id: 'scale', names: ['scale'], group: 'Pitch', title: 'Choose which notes are allowed',
    analogy: "const scale = ['C', 'Eb', 'F', 'G', 'Bb']; scale[n]",
    text: 'A scale is an array of notes that sound good together, and the numbers in n() are indexes into it. Index 0 is home, the note that sounds finished; past the end it carries on higher up. minor is darker, major brighter, and pentatonic leaves out the notes that clash most easily.',
    before: 'note("60 61 62 63 64")', after: 'n("0 1 2 3 4").scale("C4:minor:pentatonic")', see: ['n', 'scaleTranspose'],
  },
  {
    id: 'voicing', names: ['voicing', 'voicings'], group: 'Pitch', title: 'Spread a chord out nicely',
    analogy: 'minimizeDistance(prevChord, nextChord)',
    text: 'A chord name only says which notes. voicing() picks the octave for each one the way a pianist would, moving as little as possible from chord to chord, so the changes sound smooth instead of jumpy.',
    before: 'note("<[c4,eb4,g4,bb4] [f4,ab4,c5,eb5]>")', after: 'chord("<Cm7 Fm7>").voicing()', cycles: 2, see: ['chord', 'rootNotes'],
  },
  {
    id: 'rootNotes', names: ['rootNotes'], group: 'Pitch', title: 'Just the note a chord is built on',
    analogy: 'chords.map(c => c[0])',
    text: 'Takes the note each chord is built on and plays it in the octave you give. That is a bass line that always agrees with the chords.',
    before: 'chord("<Cm7 Fm7>").voicing()', after: '"<Cm7 Fm7>".rootNotes(2).note()', cycles: 2, see: ['chord', 'voicing'],
  },
  {
    id: 'arp', names: ['arp', 'arpWith'], group: 'Pitch', title: 'Play a chord one note at a time',
    analogy: '[0, 1, 2, 1].map(i => chord[i])',
    text: 'Short for arpeggio. The numbers are indexes into the chord, so the same notes arrive as a ripple instead of a block.',
    before: 'note("[c4,eb4,g4]")', after: 'note("[c4,eb4,g4]").arp("0 1 2 1")', see: ['chord', 'n'],
  },
  {
    id: 'add', names: ['add', 'sub'], group: 'Pitch', title: 'Shift every note',
    analogy: 'notes.map(n => n + 7)',
    text: 'Adds to every value. On note() it counts piano keys, black ones included: 12 is one octave up, and 7 is the jump that fits most easily. sub goes down.',
    before: 'note("c3 eb3 g3")', after: 'note("c3 eb3 g3").add(note("7"))', see: ['transpose', 'scaleTranspose'],
  },
  {
    id: 'transpose', names: ['transpose', 'trans'], group: 'Pitch', title: 'Move the tune up or down',
    analogy: 'notes.map(n => n + 5)',
    text: 'Moves everything by that many piano keys, counting the black ones (one of those is a semitone). The tune keeps its shape and starts from a different place.',
    before: 'note("c3 d3 eb3 g3")', after: 'note("c3 d3 eb3 g3").transpose(5)', see: ['add', 'scaleTranspose'],
  },
  {
    id: 'scaleTranspose', names: ['scaleTranspose', 'scaleTrans', 'strans'], group: 'Pitch', title: 'Move up without leaving the scale',
    analogy: 'notes.map(i => scale[i + 2])',
    text: 'Moves by steps of the scale instead of piano keys, so the result still fits the song.',
    before: 'n("0 1 2 4").scale("C4:minor")', after: 'n("0 1 2 4").scale("C4:minor").scaleTranspose(2)', see: ['scale', 'transpose'],
  },
  {
    id: 'range', names: ['range', 'rangex'], group: 'Pitch', title: 'Rescale 0 to 1',
    analogy: 'lo + x * (hi - lo)',
    text: 'Maps a value that moves between 0 and 1 onto the range you need, like sine.range(200, 2000) for a filter that opens and closes.',
    before: 's("hh*16").gain(sine)', after: 's("hh*16").gain(sine.range(.5, .9))', see: ['signal', 'lpf'],
  },

  // ---- shape the sound
  {
    id: 'gain', names: ['gain', 'velocity', 'postgain'], group: 'Shape the sound', title: 'How loud',
    analogy: 'samples.map(x => x * 0.5)',
    text: 'Multiplies the volume. Setting each layer just loud enough to hear the others is most of what mixing is. A pattern of values, louder then softer, makes hi-hats sound as if a person plays them.',
    before: 's("hh*8")', after: 's("hh*8").gain(".9 .4 .6 .4")', see: ['pan', 'signal'],
  },
  {
    id: 'lpf', names: ['lpf', 'cutoff', 'ctf', 'lp'], group: 'Shape the sound', title: 'Turn down the highs',
    analogy: 'frequencies.filter(hz => hz < 500)',
    text: 'Every sound is a mix of frequencies, from low to high, counted in hertz (Hz). A low-pass filter keeps the ones below this number and fades out the ones above. Lower numbers sound darker, like music through a wall.',
    before: saw, after: `${saw}.lpf(500)`,
    art: [{ kind: 'spectrum' }, { kind: 'spectrum', filter: 'low', at: 0.35 }], see: ['lpq', 'hpf', 'signal'],
  },
  {
    id: 'hpf', names: ['hpf', 'hcutoff', 'hp'], group: 'Shape the sound', title: 'Turn down the lows',
    analogy: 'frequencies.filter(hz => hz > 1000)',
    text: 'The mirror image of lpf: it keeps the frequencies above the number and fades out the low ones. Use it to thin out chords so they stay out of the way of the bass.',
    before: saw, after: `${saw}.hpf(1000)`,
    art: [{ kind: 'spectrum' }, { kind: 'spectrum', filter: 'high', at: 0.5 }], see: ['lpf', 'bpf'],
  },
  {
    id: 'bpf', names: ['bpf', 'bandf', 'bp'], group: 'Shape the sound', title: 'Keep only the middle',
    analogy: 'frequencies.filter(hz => near(hz, 1000))',
    text: 'A band-pass filter keeps what is around the number and fades out both sides. It makes things sound like a telephone or an old radio.',
    before: saw, after: `${saw}.bpf(1000)`,
    art: [{ kind: 'spectrum' }, { kind: 'spectrum', filter: 'band', at: 0.5 }], see: ['lpf', 'hpf'],
  },
  {
    id: 'lpq', names: ['lpq', 'resonance'], group: 'Shape the sound', title: 'Make the filter edge stand out',
    analogy: 'gain[cutoff] *= 4',
    text: 'Boosts the frequencies right where lpf starts cutting. A little adds bite, a lot whistles. Move the lpf number at the same time and you get the squelch of acid house.',
    before: `${saw}.lpf(500)`, after: `${saw}.lpf(500).lpq(12)`,
    art: [{ kind: 'spectrum', filter: 'low', at: 0.35 }, { kind: 'spectrum', filter: 'low', at: 0.35, q: 1 }], see: ['lpf'],
  },
  {
    id: 'attack', names: ['attack', 'att'], group: 'Shape the sound', title: 'How slowly it fades in',
    analogy: 'transition: volume 0.3s ease-in',
    text: 'Seconds to go from silence to full volume. Near 0 it hits like a drum or a plucked string; longer and it swells like a bowed one.',
    before: pluck, after: `${pluck}.attack(.3)`,
    art: [pluckArt, { ...pluckArt, a: 0.3 }], see: ['decay', 'sustain', 'release'],
  },
  {
    id: 'decay', names: ['decay', 'dec'], group: 'Shape the sound', title: 'How fast it drops after the hit',
    analogy: 'volume = lerp(1, sustain, t / decay)',
    text: 'Seconds to fall from the loudest point to the sustain level. A short decay with sustain(0) makes a pluck: loud at once, then gone. Most punchy synth bass lines are made that way.',
    before: `${pluck}.sustain(0).decay(.4)`, after: `${pluck}.sustain(0).decay(.1)`,
    art: [{ kind: 'envelope', a: 0.01, d: 0.4, s: 0, r: 0.02 }, { kind: 'envelope', a: 0.01, d: 0.1, s: 0, r: 0.02 }], see: ['sustain', 'attack'],
  },
  {
    id: 'sustain', names: ['sustain', 'sus'], group: 'Shape the sound', title: 'The level while a note is held',
    analogy: 'while (keyDown) volume = 0.6',
    text: 'A level from 0 to 1, not a time. At 0 the note dies away on its own, like a piano or a pluck. Higher values hold, like an organ.',
    before: `${pluck}.decay(.15).sustain(0)`, after: `${pluck}.decay(.15).sustain(.7)`,
    art: [{ kind: 'envelope', a: 0.01, d: 0.15, s: 0, r: 0.02 }, { kind: 'envelope', a: 0.01, d: 0.15, s: 0.7, r: 0.02 }], see: ['decay', 'release'],
  },
  {
    id: 'release', names: ['release', 'rel'], group: 'Shape the sound', title: 'How slowly it fades out',
    analogy: 'onKeyUp = () => fadeOut({ seconds: 0.5 })',
    text: 'Seconds the note takes to die away after it ends. Longer releases let notes melt into each other, which suits slow, soft chords.',
    before: pluck, after: `${pluck}.release(.5)`,
    art: [pluckArt, { ...pluckArt, r: 0.5 }], see: ['sustain', 'attack', 'room'],
  },
  {
    id: 'adsr', names: ['adsr'], group: 'Shape the sound', title: 'The whole volume curve at once',
    analogy: 'const [attack, decay, sustain, release] = "…".split(":")',
    text: 'The volume of every note follows a curve: fade in (attack), drop (decay), hold (sustain), fade out (release). Musicians call it an envelope. It is most of what makes a sound plucky or soft.',
    before: pluck, after: `${pluck}.adsr(".1:.1:.4:.4")`,
    art: [pluckArt, { kind: 'envelope', a: 0.1, d: 0.1, s: 0.4, r: 0.4 }], see: ['attack', 'decay', 'sustain', 'release'],
  },
  {
    id: 'speed', names: ['speed'], group: 'Shape the sound', title: 'Play the recording faster',
    analogy: 'audio.playbackRate = 2',
    text: 'Speeds a recording up, which also raises its pitch, like a tape running fast. 2 is an octave up, .5 an octave down, and negative numbers play it backwards.',
    before: 's("sd sd")', after: 's("sd sd").speed(2)',
    art: [{ kind: 'wave', shape: 'sine', freq: 3 }, { kind: 'wave', shape: 'sine', freq: 6 }], see: ['note', 'slice'],
  },
  {
    id: 'slice', names: ['slice', 'splice'], group: 'Shape the sound', title: 'Cut up a recording',
    analogy: '[0, 3, 2, 6].map(i => audio.chunks(8)[i])',
    text: 'Splits a recording into equal pieces and plays them in the order you give. A lot of hip-hop and jungle is built from old drum recordings cut up like this.',
    before: 's("breaks125").slice(8, "0 1 2 3")', after: 's("breaks125").slice(8, "0 3 2 6")', see: ['chop', 'speed'],
  },
  {
    id: 'chop', names: ['chop', 'striate'], group: 'Shape the sound', title: 'Break a sound into small pieces',
    analogy: 'chunk(sample, sample.length / 4).forEach(play)',
    text: 'Cuts each sound into equal pieces played in a row. On its own it sounds much the same; add .rev() after it to play the pieces in reverse order, or .degradeBy(.3) to drop some.',
    before: 's("breaks125")', after: 's("breaks125").chop(4)', see: ['slice', 'ply'],
  },
  {
    id: 'vib', names: ['vib', 'vibrato'], group: 'Shape the sound', title: 'Wobble the pitch',
    analogy: 'pitch += depth * Math.sin(2 * Math.PI * hz * t)',
    text: 'Bends the note slightly up and down that many times a second, the way singers and violinists do. "4:.5" is 4 times a second, by half a piano key.',
    before: 'note("c4").s("sawtooth")', after: 'note("c4").s("sawtooth").vib("6:.5")',
    art: [{ kind: 'wave', shape: 'sine', freq: 8 }, { kind: 'wave', shape: 'sine', freq: 8, vib: 1 }], see: ['fm'],
  },
  {
    id: 'fm', names: ['fm', 'fmi', 'fmh'], group: 'Shape the sound', title: 'Bells and metal from two waves',
    analogy: 'Math.sin(t + amount * Math.sin(ratio * t))',
    text: 'One wave wobbles another so quickly that you hear a new tone instead of a wobble. Small amounts are bell-like, large ones harsh and metallic.',
    before: 'note("c4 g4").s("sine")', after: 'note("c4 g4").s("sine").fm(4)',
    art: [{ kind: 'wave', shape: 'sine', freq: 4 }, { kind: 'wave', shape: 'sine', freq: 4, fm: 2 }], see: ['vib'],
  },

  // ---- space and effects
  {
    id: 'room', names: ['room', 'roomsize', 'rsize', 'size'], group: 'Space and effects', title: 'Put it in a room',
    analogy: 'out = sound + amount * echoesOffTheWalls(sound)',
    text: 'Reverb: thousands of tiny echoes from the walls of a room, blurred into one tail. room is how much of it you hear, roomsize how long it lasts. More of it sounds further away, so keep it low on kick and bass.',
    before: 's("cp ~ ~ ~")', after: 's("cp ~ ~ ~").room(.8)',
    art: [{ kind: 'reverb', wet: 0, size: 0.5 }, { kind: 'reverb', wet: 0.8, size: 0.7 }], see: ['delay', 'release'],
  },
  {
    id: 'delay', names: ['delay', 'delaytime', 'delayfeedback', 'delayfb', 'delayt'], group: 'Space and effects', title: 'Add echoes',
    analogy: 'function echo(v) { if (v > 0.01) { play(v); wait(time); echo(v * feedback) } }',
    text: 'Repeats the sound, quieter each time. delay is how loud the echoes are, delaytime the gap in seconds, and delayfeedback how much survives each pass. Keep feedback below 1 or it never stops.',
    before: 'note("c4 ~ ~ ~")', after: 'note("c4 ~ ~ ~").delay(.6)',
    art: [{ kind: 'echo', gap: 0.22, feedback: 0.5, wet: 0 }, { kind: 'echo', gap: 0.22, feedback: 0.55, wet: 0.7 }], see: ['room', 'off'],
  },
  {
    id: 'pan', names: ['pan'], group: 'Space and effects', title: 'Left or right',
    analogy: 'left = x * (1 - pan); right = x * pan',
    text: '0 is the left speaker, 1 the right and .5 the middle. Moving layers apart gives each its own space. Leave kick and bass in the middle.',
    before: 's("hh*4").pan(.5)', after: 's("hh*4").pan("0 1")', rows: 'ears', see: ['jux', 'gain'],
  },
  {
    id: 'crush', names: ['crush'], group: 'Space and effects', title: 'Fewer bits',
    analogy: 'Math.round(x * 2 ** bits) / 2 ** bits',
    text: 'Rounds the sound wave to fewer levels, like saving it at a low bit depth. 16 is clean, 8 gritty, 4 sounds like an old game console.',
    before: 'note("c3 eb3 g3").s("sine")', after: 'note("c3 eb3 g3").s("sine").crush(3)',
    art: [{ kind: 'wave', shape: 'sine', freq: 2 }, { kind: 'wave', shape: 'sine', freq: 2, crush: 3 }], see: ['distort', 'coarse'],
  },
  {
    id: 'coarse', names: ['coarse'], group: 'Space and effects', title: 'Lower the sample rate',
    analogy: 'samples.map((_, i) => samples[i - (i % 8)])',
    text: 'Holds each sample for several ticks, so the wave turns into steps in time. Bright sounds get a gritty, digital ring.',
    before: 'note("c4 eb4 g4").s("triangle")', after: 'note("c4 eb4 g4").s("triangle").coarse(16)',
    art: [{ kind: 'wave', shape: 'sine', freq: 2 }, { kind: 'wave', shape: 'sine', freq: 2, hold: 22 }], see: ['crush'],
  },
  {
    id: 'distort', names: ['distort', 'dist', 'shape'], group: 'Space and effects', title: 'Push it until it breaks up',
    analogy: 'Math.tanh(x * drive)',
    text: 'Turns the sound up and squashes the peaks flat, which adds buzz and weight. It is what an overdriven guitar amp does. It also gets louder, so lower the gain to match.',
    before: 'note("c2 eb2 g2").s("sine")', after: 'note("c2 eb2 g2").s("sine").distort("2:.4")',
    art: [{ kind: 'wave', shape: 'sine', freq: 2 }, { kind: 'wave', shape: 'sine', freq: 2, drive: 6 }], see: ['crush', 'gain'],
  },
];

export const cardById = new Map(cards.map((c) => [c.id, c]));

const byName = new Map(cards.flatMap((c) => c.names.map((n) => [n, c] as const)));
export const cardFor = (name: string): Card | undefined => byName.get(name);
