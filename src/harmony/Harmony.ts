import { valueToMidi } from '../pianoroll/pitch';
import { MODES, keyName, type Key } from '../key';
import { fullKey, guessKey, parseScale, stepOf, toneOf, type NoteSpan, type SongKey, type Tone } from './tones';

/*
 * Harmony colours, the app part: knows the key of the running song, colours
 * events by how they sit in it, and keeps the on/off switches and legends in step.
 */

interface HapLike {
  whole?: { begin: { valueOf(): number }; end: { valueOf(): number } } | null;
  value: unknown;
  context?: { scale?: unknown; locations?: unknown };
}

const STORAGE = 'smm:harmony';

export const TONES: { id: Tone; label: string; about: string; hue: number; sat: number; light: number }[] = [
  { id: 'home', label: 'Home', about: 'The note the song rests on.', hue: 43, sat: 100, light: 68 },
  { id: 'settled', label: 'Settled', about: 'Part of the home chord. Stable, happy to stay.', hue: 172, sat: 65, light: 56 },
  { id: 'passing', label: 'Passing', about: 'In the key, on its way somewhere.', hue: 236, sat: 95, light: 74 },
  { id: 'tense', label: 'Tense', about: 'A semitone from a home chord note, or outside the key. It wants to move.', hue: 350, sat: 100, light: 66 },
];
const byId = new Map(TONES.map((t) => [t.id, t]));

export class Harmony {
  private on = localStorage.getItem(STORAGE) === '1';
  private songKey: SongKey | null = null;
  private preferred: SongKey | null = null;
  private wideKey: SongKey | null = null;
  private scales = new Map<string, SongKey | null>();
  private listeners: (() => void)[] = [];

  get enabled(): boolean {
    return this.on;
  }

  get key(): SongKey | null {
    return this.songKey;
  }

  get isPicked(): boolean {
    return !!this.songKey && this.songKey === this.preferred;
  }

  onChange(fn: () => void) {
    this.listeners.push(fn);
    fn();
  }

  toggle() {
    this.on = !this.on;
    localStorage.setItem(STORAGE, this.on ? '1' : '0');
    this.emit();
  }

  /** A key someone picked. It stands in for the guess; a .scale() in the code still wins. */
  prefer(key: Key | null) {
    this.preferred = key && { root: key.root, steps: MODES[key.mode].steps, name: keyName(key), guessed: false };
  }

  /** After each eval: find the song's key from its .scale() calls, or else from its notes. */
  listen(haps: HapLike[]) {
    const votes = new Map<string, { key: SongKey; n: number }>();
    const notes: NoteSpan[] = [];
    for (const hap of haps) {
      const midi = valueToMidi(hap.value);
      if (midi === null || !hap.whole) continue;
      notes.push({ midi, begin: hap.whole.begin.valueOf(), end: hap.whole.end.valueOf() });
      const key = this.scaleOf(hap);
      if (!key) continue;
      const vote = votes.get(key.name);
      if (vote) vote.n++;
      else votes.set(key.name, { key, n: 1 });
    }
    const winner = [...votes.values()].sort((a, b) => b.n - a.n)[0];
    this.songKey = winner?.key ?? (notes.length ? this.preferred : null) ?? guessKey(notes);
    this.wideKey = this.songKey && fullKey(this.songKey);
    this.emit();
  }

  /** How a note sits in the key, or null for sounds without a pitch. */
  toneOf(hap: HapLike): { tone: Tone; step: number | null; key: SongKey } | null {
    const midi = valueToMidi(hap.value);
    const key = this.scaleOf(hap) ?? this.wideKey;
    if (midi === null || !key) return null;
    // Number steps the way the .scale() in the code does, where there is one.
    return { tone: toneOf(midi, key), step: stepOf(midi, key), key };
  }

  /** Colour override for hapColor: null when harmony colours are off or the sound has no pitch. */
  colorOf(hap: HapLike, lightness = 62): string | null {
    if (!this.on) return null;
    const t = this.toneOf(hap);
    if (!t) return null;
    return toneColor(t.tone, lightness - 62);
  }

  /** Extra words for a note's tooltip, e.g. "home, step 1 of D minor". */
  describe(hap: HapLike): string {
    if (!this.on) return '';
    const t = this.toneOf(hap);
    if (!t) return '';
    const label = byId.get(t.tone)!.label.toLowerCase();
    return t.step === null ? ` · ${label}, outside ${t.key.name}` : ` · ${label}, step ${t.step} of ${t.key.name}`;
  }

  private scaleOf(hap: HapLike): SongKey | null {
    const raw = hap.context?.scale;
    if (!raw) return null;
    const id = String(raw);
    let key = this.scales.get(id);
    if (key === undefined) this.scales.set(id, (key = parseScale(raw)));
    return key;
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}

export function toneColor(tone: Tone, lighter = 0): string {
  const t = byId.get(tone)!;
  return `hsl(${t.hue} ${t.sat}% ${Math.min(90, t.light + lighter)}%)`;
}


/** A switch button that follows the shared harmony state. */
export function bindHarmonyButton(button: HTMLButtonElement, harmony: Harmony) {
  button.title = 'Colour every note by how it sits in the key: home, settled, passing or tense';
  button.addEventListener('click', () => harmony.toggle());
  harmony.onChange(() => button.setAttribute('aria-pressed', String(harmony.enabled)));
}

/** The colour key, shown only while harmony colours are on. */
export function harmonyLegend(harmony: Harmony): HTMLElement {
  const root = document.createElement('div');
  root.className = 'harmony-legend';
  const keyEl = document.createElement('span');
  keyEl.className = 'harmony-key';
  root.append(keyEl);
  for (const t of TONES) {
    const item = document.createElement('span');
    item.className = `harmony-tone harmony-${t.id}`;
    item.style.setProperty('--tone', toneColor(t.id));
    item.title = t.about;
    item.textContent = t.label;
    root.append(item);
  }
  harmony.onChange(() => {
    root.hidden = !harmony.enabled;
    const key = harmony.key;
    keyEl.textContent = !key ? 'No pitched notes yet' : key.name + (key.guessed ? ' (guessed)' : '');
    keyEl.title = !key
      ? 'Add some notes to see how they sit in the key'
      : key.guessed
        ? 'Best guess from the notes. Add .scale("…") to a part to set the key yourself.'
        : harmony.isPicked
          ? 'The key you picked in Chords'
          : 'Taken from the .scale() in your code';
  });
  return root;
}
