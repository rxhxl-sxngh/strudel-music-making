import type { Role } from '../arrange/model.ts';
import { bassBody, bassNote, songChords } from '../chords/insert.ts';
import { parseChord } from '../chords/theory.ts';
import type { Key } from '../key/songKey.ts';
import { freeLabel, newLayer, type Change, type Plan } from '../sounds/insert.ts';
import { developsLater, LAST_MASK, moves, time, varies, type Origin, type Part, type Reading } from './read.ts';

/*
 * The road from a loop to a finished song, as checks on the code. Each check
 * that fails is a suggestion: what to do, why (in programming terms), what in
 * the code it is about, and ways to do it.
 *
 * The order is the one producers teach: get a full loop, make it yours, lay it
 * out as sections before polishing it (take parts away rather than add more),
 * then small changes that keep repeats interesting, then call it done.
 *
 * Nothing here composes. A suggestion opens the tool to do it with, or offers
 * a few one-line changes to what is already there, each shown before it is
 * applied.
 */

export type Stage = 'loop' | 'yours' | 'song' | 'detail' | 'done';

export const STAGES: { id: Stage; name: string; about: string }[] = [
  { id: 'loop', name: 'Full loop', about: 'A beat, a bass, chords and a melody that work together' },
  { id: 'yours', name: 'Yours', about: 'Notes and rhythms you picked, not the ones that came with the code' },
  { id: 'song', name: 'Sections', about: 'Parts come and go, so it has a start, a peak and an end' },
  { id: 'detail', name: 'Details', about: 'Small changes that keep repeats interesting' },
  { id: 'done', name: 'Finished', about: 'Named, shared or recorded' },
];

export type Tab = 'arrange' | 'chords' | 'shape' | 'jam' | 'takes' | 'sounds';

export type Action =
  | { kind: 'open'; label: string; tab: Tab }
  | { kind: 'show'; label: string; from: number; to: number }
  | { kind: 'edit'; label: string; /** The code it writes. */ preview: string; plan: Plan; /** A tool to continue in. */ then?: Tab }
  | { kind: 'share' | 'record' | 'new'; label: string };

export interface Step {
  id: string;
  stage: Stage;
  title: string;
  /** What in your code this is about. */
  see: string;
  /** Why it helps, in terms a programmer knows. What a function does is left to its card. */
  why: string;
  /** Functions the step uses, which have a concept card. */
  cards?: string[];
  actions: Action[];
  /** Said once it is done. */
  won: string;
}

export interface Context {
  key: Key;
  /** Arrange is playing sections that aren't in the code yet. */
  songMode: boolean;
}

const ORIGINS: Record<Origin, string> = { quests: 'the quests', starter: 'the starter', example: 'the example' };

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** One change, selecting what it wrote. */
function change(c: Change, label: string): Plan {
  const lead = /^\s*/.exec(c.insert)![0].length;
  return { kind: 'replace', changes: [c], select: { from: c.from + lead, to: c.from + c.insert.length }, label };
}

/** Chains a call onto a part. It goes before a closing mask, so Arrange still finds that one at the end. */
function chain(part: Part, call: string, label: string): Action {
  const mask = LAST_MASK.exec(part.text);
  const at = part.start + (mask ? mask.index : part.end - part.start);
  return { kind: 'edit', label, preview: `${part.name}: … ${call}`, plan: change({ from: at, to: at, insert: `\n  ${call}` }, label) };
}

export function stepsFor(r: Reading, ctx: Context): Step[] {
  const out: Step[] = [];
  const { parts, song } = r;
  const names = (list_: Part[]) => list(list_.map((p) => p.name));
  const find = (...roles: Role[]) => parts.find((p) => roles.includes(p.role));
  const drums = find('drums') ?? find('perc');
  const bass = find('bass');
  const chords = find('chords');
  const lead = find('lead');

  // ---- a full loop

  if (!parts.length || !song) {
    return [
      {
        id: 'begin',
        stage: 'loop',
        title: 'Put something in the loop',
        see: 'There is no pattern in the editor yet.',
        why: 'It is easier to edit running code than to face an empty file. Start from a skeleton and change it, or pick one sound and build up.',
        actions: [
          { kind: 'new', label: 'Pick a starter' },
          { kind: 'open', label: 'Browse sounds', tab: 'sounds' },
        ],
        won: 'The loop has its first part.',
      },
    ];
  }
  const have = `So far: ${names(parts)}.`;
  if (!drums) {
    out.push({
      id: 'beat',
      stage: 'loop',
      title: 'Give it a beat',
      see: `${have} Nothing keeps time yet.`,
      why: 'Drums are the clock signal the other parts sync to. With a steady kick, even a rough melody sounds like it means to be there.',
      actions: [{ kind: 'open', label: 'Pick a drum sound', tab: 'sounds' }],
      won: 'The loop has a beat.',
    });
  }
  if (!chords) {
    out.push({
      id: 'chords',
      stage: 'loop',
      title: bass ? 'Put chords over the bass' : 'Pick some chords',
      see: `${have} ${bass ? 'Nothing plays more than one note at a time.' : 'Nothing sets a mood yet.'}`,
      why: 'Chords are the shared context every melody is heard in. The same note feels settled over one chord and restless over the next.',
      actions: [{ kind: 'open', label: 'Choose chords', tab: 'chords' }],
      won: 'The loop has chords.',
    });
  }
  if (!bass) {
    const loop = songChords(r.code, 0);
    const actions: Action[] = [];
    if (loop && loop.chords.every((c) => parseChord(c))) {
      const body = bassBody({ key: ctx.key, chords: loop.chords, bars: loop.bars, rhythm: '', sound: '', as: 'names', bass: true });
      const label = freeLabel(r.code, 'bass');
      const roots = [...new Set(loop.chords.map((c) => bassNote(c, ctx.key)))].join(' ');
      actions.push({
        kind: 'edit',
        label: 'Follow my chords',
        preview: `${label}: ${body}`,
        plan: newLayer(r.code, label, body, roots.split(' ')[0], 'Add a bass', undefined, '// The first note of each chord, played low.\n// Change the struct to change the rhythm.'),
      });
    }
    if (!chords) actions.push({ kind: 'open', label: 'Choose chords with a bass', tab: 'chords' });
    actions.push({ kind: 'open', label: 'Browse bass sounds', tab: 'sounds' });
    out.push({
      id: 'bass',
      stage: 'loop',
      title: 'Add a bass',
      see: `${have} The low end is empty.`,
      why: 'The bass is the interface between beat and chords: it takes its rhythm from one and its notes from the other. That is what makes them sound like one song.',
      actions,
      won: 'The loop has a bass.',
    });
  }
  if (!lead) {
    out.push({
      id: 'melody',
      stage: 'loop',
      title: 'Play a melody over it',
      see: `${have} There is nothing to hum yet.`,
      why: 'Jam only offers notes that fit your song, so nothing you press sounds out of place. Play along until something sticks, then capture it as code.',
      actions: [{ kind: 'open', label: 'Open Jam', tab: 'jam' }],
      won: 'The loop has a melody.',
    });
  }

  // ---- make it yours

  const stock = parts.filter((p) => p.origin);
  const mine = parts.filter((p) => !p.origin);
  const oldLead = stock.find((p) => p.role === 'lead' && p.label);
  const newLead = mine.find((p) => p.role === 'lead');
  if (oldLead && newLead) {
    const at = r.code.lastIndexOf(oldLead.label!, oldLead.start);
    out.push({
      id: 'two-leads',
      stage: 'yours',
      title: 'Let your melody have the room',
      see: `The ${oldLead.name} part came with ${ORIGINS[oldLead.origin!]}, and it plays at the same time as your ${newLead.name}.`,
      why: 'Two melodies at once are two threads writing to the same output: neither comes through. An underscore in front of a label comments that part out, and you can take it off again.',
      actions: [
        {
          kind: 'edit',
          label: `Mute ${oldLead.name}`,
          preview: `_${oldLead.label}: …`,
          plan: change({ from: at, to: at, insert: '_' }, `Mute ${oldLead.name}`),
        },
      ],
      won: 'Your melody has the room to itself.',
    });
  }
  const pitched = parts.filter((p) => p.role !== 'drums' && p.role !== 'perc');
  if (stock.length && (stock.length > parts.length / 2 || (pitched.length > 0 && pitched.every((p) => p.origin)))) {
    const actions: Action[] = [];
    if (stock.some((p) => p.role === 'lead')) actions.push({ kind: 'open', label: 'Play my own melody', tab: 'jam' });
    if (stock.some((p) => p.role === 'chords')) actions.push({ kind: 'open', label: 'Pick other chords', tab: 'chords' });
    const beat = stock.find((p) => p.role === 'drums' || p.role === 'perc');
    if (beat) actions.push({ kind: 'show', label: 'Change the beat', from: beat.start, to: beat.end });
    if (!actions.length) actions.push({ kind: 'show', label: `Change ${stock[0].name}`, from: stock[0].start, to: stock[0].end });
    const same = `${names(stock)} still ${stock.length === 1 ? 'plays' : 'play'} exactly what ${ORIGINS[stock[0].origin!]} wrote`;
    out.push({
      id: 'yours',
      stage: 'yours',
      title: 'Fork it: make a part your own',
      see: `${same[0].toUpperCase()}${same.slice(1)}.`,
      why: 'Right now this is a clone of the template. Change the melody or the chords first, because those are what people recognise a song by. The rest can stay, as a dependency would.',
      actions,
      won: 'This is your own song now.',
    });
  }

  // ---- sections

  const { sections } = song;
  const total = parts.length;
  if (ctx.songMode) {
    out.push({
      id: 'write',
      stage: 'song',
      title: 'Commit your sections to the code',
      see: 'Song mode is on in Arrange, but the sections only live in that panel.',
      why: 'It is uncommitted state: a link you share, or an earlier take, would not have it. "Write into code" saves it as a .mask() on each part.',
      actions: [{ kind: 'open', label: 'Open Arrange', tab: 'arrange' }],
      won: 'The sections are in your code.',
    });
  } else if (song.form === 'loop') {
    const canArrange = r.kind === 'labels' && total > 1;
    const actions: Action[] = canArrange ? [{ kind: 'open', label: 'Lay it out in Arrange', tab: 'arrange' }] : [];
    let see = `${total === 1 ? 'Your one part starts' : `All ${total} parts start together`} and the same ${count(Math.ceil(song.bars), 'bar')} (${time(r.seconds)}) ${song.bars > 1 ? 'repeat' : 'repeats'} forever.`;
    if (r.kind === 'stack') {
      see += ' They share one stack(), and Arrange needs each on its own line with a name, like drums: s("bd*4").';
      actions.push({ kind: 'show', label: 'Show me the first one', from: parts[0].start, to: parts[0].end });
    }
    // One part alone has nothing to take away yet; the loop comes first.
    if (total > 1) {
      out.push({
        id: 'arrange',
        stage: 'song',
        title: 'Turn the loop into sections',
        see,
        why: 'This is while(true) with everything switched on. Producers write a song by taking parts away: each one gets a flag per section, so there is a quiet start and a moment where it all comes in. Do this before polishing, because it shows you what is missing.',
        actions,
        won: 'It has sections, so it is a song and no longer a loop.',
      });
    }
  } else {
    const masks = parts.flatMap((p) => {
      const m = LAST_MASK.exec(p.text);
      return m ? [{ from: p.start + m.index, to: p.start + m.index + m[0].trimEnd().length, insert: '' }] : [];
    });
    const again: Action = { kind: 'open', label: 'Open Arrange', tab: 'arrange' };
    if (r.seconds < 60 && !song.drifts) {
      const line = r.kind === 'labels' ? /^[ \t]*\/\/[ \t]*song:.*\n(?:[ \t]*\n)?/m.exec(r.code) : null;
      // The song line names sections that go away with the masks.
      const changes: Change[] = [...masks, ...(line ? [{ from: line.index, to: line.index + line[0].length, insert: '' }] : [])].sort((a, b) => a.from - b.from);
      out.push({
        id: 'longer',
        stage: 'song',
        title: 'Give it room to grow',
        see: `It has ${count(sections.length, 'section')} and is over after ${time(r.seconds)}.`,
        why: 'Each section is a function call that returns too early. Eight bars is about what an ear needs to settle into something before the next change lands. Most songs run two to four minutes.',
        actions:
          r.kind === 'labels' && masks.length
            ? [
                {
                  kind: 'edit',
                  label: 'Clear the masks and lay it out again',
                  preview: masks.map((m) => `- ${r.code.slice(m.from, m.to).trim()}`).join('\n'),
                  plan: { kind: 'replace', changes, select: { from: changes[0].from, to: changes[0].from }, label: 'Clear the masks' },
                  then: 'arrange',
                },
              ]
            : [{ kind: 'show', label: 'Show me the lengths', from: sections[0].src[0]?.[0] ?? 0, to: sections[0].src[0]?.[1] ?? 0 }],
        won: 'The song has room to breathe.',
      });
    } else if (!song.drifts && sections.length > 1) {
      const most = Math.max(...sections.map((s) => s.playing.length));
      const first = sections[0];
      const last = sections[sections.length - 1];
      if (most > 1 && first.playing.length === most) {
        out.push({
          id: 'start',
          stage: 'song',
          title: 'Hold something back at the start',
          see: `${first.name}, the first section, already has ${most === total ? 'every part' : 'as many parts as any other'} playing.`,
          why: 'If everything is loaded up front, nothing can arrive later. Start with one or two parts and the first full section becomes an event.',
          actions: [again],
          won: 'The start leaves somewhere to go.',
        });
      }
      if (most > 1 && last.playing.length === most) {
        out.push({
          id: 'ending',
          stage: 'song',
          title: 'Write an ending',
          see: `${last.name}, the last section, still has ${most === total ? 'every part' : 'as many parts as any other'} playing when the song runs out.`,
          why: 'Right now it stops like a killed process. An ending is a clean shutdown: close the parts one or two at a time, often in reverse order of the start.',
          actions: [again],
          won: 'It has an ending.',
        });
      }
    }
  }

  // ---- details

  const beat = parts.find((p) => (p.role === 'drums' || p.role === 'perc') && varies(p)) ? undefined : drums;
  if (beat) {
    out.push({
      id: 'variation',
      stage: 'detail',
      title: 'Break the pattern every fourth bar',
      see: `Your ${beat.name} part plays the same bar every time.`,
      why: 'An ear caches what repeats and stops listening. One different bar in four is a cache miss, and it tells people a new round is about to start. You can do that with one more call.',
      cards: ['lastOf'],
      actions: [
        chain(beat, '.lastOf(4, x => x.ply(2))', 'Play every hit twice'),
        chain(beat, '.lastOf(4, x => x.mask("1 1 1 0"))', 'Go silent on the last beat'),
        chain(beat, '.lastOf(4, x => x.rev())', 'Play the bar backwards'),
      ],
      won: 'The beat has a fill.',
    });
  }
  const tune = lead ?? chords ?? bass;
  if (tune && !contrasts(r)) {
    const octave = tune.role === 'bass' ? [] : [chain(tune, '.transpose("<0!8 12!8>")', `Lift ${tune.name} an octave after 8 bars`)];
    out.push({
      id: 'contrast',
      stage: 'detail',
      title: 'Give it a second idea',
      see: `Your ${tune.name} part has the same material from start to finish.`,
      why: 'A verse and a chorus are two branches of one function: same key, same tempo, different output. The second one can be a new melody, or the first one moved.',
      actions: [...octave, { kind: 'open', label: 'Jam a second melody', tab: 'jam' }],
      won: 'There is a second idea in it.',
    });
  }
  if (pitched.length && !parts.some(moves)) {
    for (const p of pitched) {
      const m = /\.(lpf|cutoff)\(\s*(\d+)\s*\)/.exec(p.text);
      if (!m) continue;
      const hz = Number(m[2]);
      const call = `.${m[1]}(sine.range(${Math.round(hz / 2)}, ${Math.min(12000, hz * 3)}).slow(16))`;
      const at = p.start + m.index;
      out.push({
        id: 'movement',
        stage: 'detail',
        title: 'Let a knob move',
        see: `Your ${p.name} part has ${m[0]}, the same brightness from the first bar to the last.`,
        why: 'A constant can be a function of time: here a slow wave that takes 16 bars to go up and down once. The notes repeat and the sound does not.',
        cards: ['sine', 'range', 'slow'],
        actions: [
          {
            kind: 'edit',
            label: 'Turn the number into a wave',
            preview: `${p.name}: … ${call}`,
            plan: change({ from: at, to: at + m[0].length, insert: call }, 'Turn the number into a wave'),
          },
          { kind: 'open', label: 'See what the filter does', tab: 'shape' },
        ],
        won: 'The sound moves over time.',
      });
      break;
    }
  }
  return out;
}

/** Whether any tune changes to something else for a section. */
function contrasts({ parts, song }: Reading): boolean {
  if (parts.some((p) => p.role !== 'drums' && p.role !== 'perc' && developsLater(p))) return true;
  if (!song || song.form !== 'song') return false;
  // Sections written out in code: arrange(), pick() or cat() with more than one thing to play.
  if (song.lanes.some((l) => l.main?.kind === 'section' && new Set(l.main.steps.filter((s) => !s.off).map((s) => s.text)).size > 1)) return true;
  // Or two parts of one kind that take turns.
  const on = (p: Part) => {
    const lane = song.lanes.findIndex((l) => l.src[0] <= p.start && p.start < l.src[1]);
    return song.sections.map((s) => (s.playing.includes(lane) ? 1 : 0)).join('');
  };
  return (['lead', 'chords', 'bass'] as Role[]).some((role) => new Set(parts.filter((p) => p.role === role).map(on)).size > 1);
}

/** What is left when every check passes or was waved off. */
export function finish(r: Reading): Step {
  const sections = r.song?.form === 'song' ? `, ${count(r.song.sections.length, 'section')}` : '';
  return {
    id: 'finish',
    stage: 'done',
    title: 'Call it version 1',
    see: `${count(r.parts.length, 'part')}${sections}, ${time(r.seconds)} before it repeats.`,
    why: 'Songs are released, not completed. Ship this one while you still like it: a link holds the code itself, so it works like a tag you can come back to. What you learned goes into the next one.',
    actions: [
      { kind: 'share', label: 'Name it and get a link' },
      { kind: 'record', label: 'Record it as audio' },
      { kind: 'open', label: 'Compare with earlier takes', tab: 'takes' },
      { kind: 'new', label: 'Start the next one' },
    ],
    won: '',
  };
}
