import { roleFromName, roleLabels, type Role } from '../arrange/model.ts';
import { LAST_MASK, readCode } from '../guide/read.ts';
import { withoutComments } from '../key/songKey.ts';
import { parseLayers } from '../layers/parseLayers.ts';
import type { Plan } from '../sounds/insert.ts';
import { starterOf, type LayerNote, type Try } from '../starters/starters.ts';
import { cardById, type Card } from './cards.ts';
import { findSpots, type Spot } from './spots.ts';

/*
 * Help with one layer: what its part does in a song, what is particular about
 * it if it came with a starter, and edits to try. All of it is worked out from
 * the code as it is now, so an edited song never gets a remark about something
 * that is no longer there. What the functions do is left to their cards.
 */

const ROLES: Record<Role, string> = {
  drums: 'The clock of the song: short hits that show where the beat is. Every other part lines up with them.',
  perc: 'Extra hits around the main beat, to keep it moving.',
  bass: 'The lowest notes, usually one at a time. It takes its rhythm from the drums and its notes from the chords, which ties the two together.',
  chords: 'Several notes at once. They set the mood, and they decide which melody notes sound settled and which sound restless.',
  lead: 'The tune, one note at a time. It is the part people hum.',
};

export interface OfferedTry {
  say: string;
  /** What it changes, as code. */
  from: string;
  to: string;
  /** It is in the code already, so the plan takes it out again. */
  done: boolean;
  plan: Plan;
}

export interface LayerHelp {
  title: string;
  about: string;
  notes: LayerNote[];
  tries: OfferedTry[];
  /** Everything used in this layer that has a card, in order, by the name it has in the code. */
  used: { name: string; card: Card }[];
}

/** One spot per labelled layer, covering its label. */
export function layerSpots(code: string): Spot[] {
  const { kind, layers } = parseLayers(code);
  if (kind !== 'labels') return [];
  return layers.flatMap((l) => {
    // parseLayers gives the start of the expression; the label is what comes before it on that line.
    const from = code.lastIndexOf('\n', l.start - 1) + 1;
    const label = /^[ \t]*([\w$]+[ \t]*:)[ \t]*$/.exec(code.slice(from, l.start));
    if (!label) return [];
    const at = from + label[0].indexOf(label[1]);
    return [{ from: at, to: at + label[1].length, card: '', symbol: false, layer: l.start }];
  });
}

/** Help for the layer whose expression starts at `start`, or null when there is none there. */
export function layerHelp(code: string, start: number): LayerHelp | null {
  const layer = parseLayers(code).layers.find((l) => l.start === start);
  if (!layer) return null;
  const part = readCode(code)?.parts.find((p) => p.start === start);
  const role = part?.role ?? roleFromName(layer.name);
  const text = withoutComments(code).slice(start, layer.end).trimEnd().replace(/;$/, '');
  const known = starterOf(code)?.layers.find((l) => l.label === layer.label?.replace(/^_|_$/g, ''));

  const used = new Map<string, { name: string; card: Card }>();
  for (const s of findSpots(code.slice(start, start + text.length))) {
    const card = cardById.get(s.card)!;
    if (!used.has(card.id)) used.set(card.id, { card, name: s.symbol ? card.names[0] : code.slice(start + s.from, start + s.to) });
  }
  return {
    title: layer.label && !/^[_S]?\$_?$/.test(layer.label) ? layer.label : role ? roleLabels[role] : 'This layer',
    about: role ? ROLES[role] : 'One part of the song. It plays at the same time as the others.',
    notes: known?.notes.filter((n) => text.includes(n.at)) ?? [],
    tries: known?.tries.flatMap((t) => offer(t, text, start) ?? []) ?? [],
    used: [...used.values()],
  };
}

function offer(t: Try, text: string, start: number): OfferedTry | null {
  // One of the two can be part of the other, as in "hh" and "hh*2".
  const done = text.includes(t.to) && (!t.from || t.to.includes(t.from) || !text.includes(t.from));
  let from: number;
  let to: number;
  let insert: string;
  if (t.from) {
    from = text.indexOf(done ? t.to : t.from);
    if (from < 0) return null;
    to = from + (done ? t.to : t.from).length;
    insert = done ? t.from : t.to;
  } else if (done) {
    from = text.indexOf(t.to);
    to = from + t.to.length;
    from -= /\s*$/.exec(text.slice(0, from))![0].length;
    insert = '';
  } else {
    // Before a closing mask, which the rest of the app looks for at the end.
    from = to = LAST_MASK.exec(text)?.index ?? text.length;
    insert = `\n  ${t.to}`;
  }
  const lead = /^\s*/.exec(insert)![0].length;
  return {
    say: t.say,
    from: t.from,
    to: t.to,
    done,
    plan: {
      kind: 'replace',
      changes: [{ from: start + from, to: start + to, insert }],
      select: { from: start + from + lead, to: start + from + insert.length },
      label: t.say,
    },
  };
}
