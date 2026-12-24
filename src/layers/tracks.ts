import { untouched } from '../diff/model.ts';
import { drumKind } from '../stagemode/roles.ts';
import type { Layer } from './parseLayers.ts';

/*
 * A track is what a layer looks like: one lane and one colour, the same in every
 * view. It outlives edits. Re-running changed code finds the layer that each
 * track belongs to again, so editing, renaming or adding a layer never repaints
 * the others.
 */

export interface Track {
  readonly id: number;
  name: string;
  nameGuessed: boolean;
  /** Position in the code, or Infinity once the layer is gone and only its last notes are still in view. */
  order: number;
  /** Which palette colour it has. */
  slot: number;
  /** The colour written in the code with .color(), when every note of the layer has it. */
  fixed?: string;
  /** Plays more than one sound, so its drums get a shade each. */
  mixed: boolean;
  key: string;
  text: string;
}

type Hsl = [number, number, number];

/**
 * They differ in lightness as well as in hue, so that with colour-blind eyes, too,
 * any two can be told apart. tracks.test.ts measures that; the first five, which
 * most songs get by with, are the furthest apart.
 */
export const COLORS = ['#338ced', '#cb5a1d', '#12d6aa', '#dfa20a', '#ec418c', '#7be04a', '#b0a8f5', '#f07a78'];
const PALETTE: Hsl[] = COLORS.map(hexToHsl);

/** Track for events that no layer claims, in code that does have layers. */
export const otherTrack: Track = { id: -1, name: 'other', nameGuessed: true, order: 1e6, slot: -1, mixed: false, key: '', text: '' };

/** How alike two layers must be to count as one that was edited. */
const SAME_LAYER = 0.5;

export function hexToHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l * 100];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, (d / (1 - Math.abs(2 * l - 1))) * 100, l * 100];
}

/** Shade of a drum within its layer's colour: low drums deeper, hats lighter. */
const SHADES = { kick: [-8, -9], snare: [0, 3], hat: [8, 15], other: [0, -3] };

/**
 * A track's colour. `lightness` is relative to 62, like hapColor's. Pass the
 * sound of an unpitched event to tell the drums of one layer apart.
 */
export function trackColor(track: Pick<Track, 'slot' | 'fixed' | 'mixed'>, lightness = 62, drum?: string): string {
  if (track.fixed) return track.fixed;
  if (track.slot < 0) return `hsl(0 0% ${lightness}%)`;
  const [h, s, l] = PALETTE[track.slot % PALETTE.length];
  const [dh, dl] = drum !== undefined && track.mixed ? SHADES[drumKind(drum)] : [0, 0];
  return `hsl(${((h + dh + 360) % 360).toFixed(0)} ${s.toFixed(0)}% ${Math.min(88, l + dl + lightness - 62).toFixed(0)}%)`;
}

/** Sounds named in a layer's s("…") and sound("…") strings. */
export function soundsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const [, , pattern] of text.matchAll(/(?<![\w$])(?:s|sound)\s*\(\s*(["'`])([\s\S]*?)\1/g)) {
    for (const w of pattern.match(/[A-Za-z]\w*/g) ?? []) out.add(w);
  }
  return out;
}

/** A track's name where its sounds are listed beside it: "drums (bd sd)" is just "drums". */
export function shortName(track: Track): string {
  return track.nameGuessed ? track.name.replace(/ \(.*\)$/, '') : track.name;
}

/** "drums · bd", or just the sound when the layer's name was guessed from it anyway. */
export function nameSound(track: Track | null, sound: string): string {
  if (!track || track === otherTrack || track.name === sound) return sound;
  if (track.nameGuessed && track.name.split(/[^\w]+/).includes(sound)) return sound;
  return `${shortName(track)} · ${sound}`;
}

/** The key without what tells layers of one name, or of one loop, apart. */
const baseKey = (key: string) => key.replace(/×.*$/, '').replace(/#\d+$/, '');

export class TrackList {
  private tracks: Track[] = [];
  private nextId = 0;

  /**
   * The tracks these layers would have, in the same order, changing nothing.
   * `taken` tells which palette slots look too much like a colour set in the code.
   */
  plan(layers: Layer[], fixed: (string | undefined)[] = [], taken: (color: Hsl) => boolean = () => false): Track[] {
    const free = new Set(this.tracks);
    const found = new Array<Track | undefined>(layers.length).fill(undefined);
    const claim = (same: (t: Track, l: Layer) => boolean) =>
      layers.forEach((l, i) => {
        if (found[i]) return;
        const t = [...free].find((x) => same(x, l));
        if (t) free.delete((found[i] = t));
      });
    claim((t, l) => t.text === l.text && t.key === l.key && !!l.group);
    claim((t, l) => t.text === l.text && baseKey(t.key) === baseKey(l.key));
    claim((t, l) => t.key === l.key);
    // What is left was renamed, edited so that its guessed name changed, or is new.
    const pairs = layers
      .flatMap((l, i) => (found[i] ? [] : [...free].map((t) => ({ i, t, like: untouched(t.text, l.text) }))))
      .filter((p) => p.like >= SAME_LAYER)
      .sort((a, b) => b.like - a.like);
    for (const { i, t } of pairs) {
      if (found[i] || !free.has(t)) continue;
      free.delete((found[i] = t));
    }

    const used = found.flatMap((t) => (t ? [t.slot] : []));
    return layers.map((layer, i) => {
      const old = found[i];
      const slot = old?.slot ?? this.freeSlot(used, taken);
      if (!old) used.push(slot);
      return {
        id: old?.id ?? -2,
        name: layer.name,
        nameGuessed: layer.nameGuessed,
        order: i,
        slot,
        fixed: fixed[i],
        mixed: soundsIn(layer.source ?? layer.text).size > 1,
        key: layer.key,
        text: layer.text,
      };
    });
  }

  /** Switch to these layers. Tracks that carry on keep their identity, so notes still in view follow along. */
  update(layers: Layer[], fixed?: (string | undefined)[], taken?: (color: Hsl) => boolean): Track[] {
    const next = this.plan(layers, fixed, taken).map((p) => {
      const old = this.tracks.find((t) => t.id === p.id);
      return old ? Object.assign(old, p) : { ...p, id: this.nextId++ };
    });
    for (const t of this.tracks) if (!next.includes(t)) t.order = Infinity;
    return (this.tracks = next);
  }

  /** The palette colour used least so far, first in palette order. */
  private freeSlot(used: number[], taken: (color: Hsl) => boolean): number {
    const slots = PALETTE.map((_, i) => i);
    const open = slots.filter((i) => !taken(PALETTE[i]));
    const uses = (i: number) => used.filter((u) => u === i).length;
    return (open.length ? open : slots).reduce((best, i) => (uses(i) < uses(best) ? i : best));
  }
}
