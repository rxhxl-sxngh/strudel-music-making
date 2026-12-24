import './shaper.css';
import { playEvents, type EventPlayer, type Preview } from '../audio/playEvents';
import { tempoOf } from '../chords/insert';
import { type LiveEdit } from '../scrub';
import { tidy } from '../scrub/numbers';
import { isTouch } from '../touch';
import { definitionsIn, dotOf, paramSpec, partAt, partsOf, playable, readSound, removeParams, setParam, write, type Param, type Part, type Sound } from './chain';
import { Plot } from './Plot';
import { echoPicture, echoSpan, filterPicture, filterSpan, gritPicture, panPicture, roomPicture, roomSpan, sweepPicture, timeSpan, volumePicture, type Picture, type Scene, type Values } from './plots';
import { FEELS, STAGE_PARAMS, change, currentValue, echoOf, filterOf, freeOrbit, isSet, roomOf, sharedWith, sourceOf, volumeOf, type Feel, type Source, type StageId } from './sound';

/**
 * Shape: one layer's sound as the pipeline it goes through, each step drawn as
 * something to drag. Everything shown is read from the code, and every change
 * is written into it.
 */

/** Mixer channels previews take turns on, so each can fade out while the next one starts. */
const ORBITS = [85, 86];

export interface ShaperHost extends EventPlayer {
  getCode(): string;
  getCaret(): number;
  isPlaying(): boolean;
  /** False while the editor holds a shared song that nobody has agreed to run. */
  mayPlay(): boolean;
  now(): number;
  cps(): number;
  /** The edit in progress, shared with number dragging. */
  live: LiveEdit;
  /** Light up a layer in the code and the layer panel. */
  mark(pos: number | null): void;
  /** Select this stretch of code. */
  select(from: number, to: number): void;
  colorAt(code: string, offset: number): string | undefined;
  /** What Strudel has a sound registered as. */
  soundType(name: string): string | undefined;
  /** The song's first events, once it has run. */
  events(): readonly any[];
  layerKeyOf(hap: any): string | undefined;
  run(code: string): Promise<any>;
  startAudio(): Promise<void>;
  load(haps: any[]): Promise<void>;
  setLevel(orbit: number, level: 0 | 1): void;
  quiet(layerKeys: string[]): () => void;
}

interface Stage {
  id: StageId;
  title: string;
  /** What it is, for someone who writes code. */
  idea: string;
  /** What it does right now, as a line of code. */
  asCode(sound: Sound, source: Source, cps: number): string;
}

const num = (v: number) => write('gain', Number(v.toFixed(2)));
const value = (sound: Sound, p: Param) => sound.settings[p]?.value ?? undefined;

const STAGES: Stage[] = [
  {
    id: 'volume',
    title: 'Volume shape',
    idea: 'The volume is a function of time that runs again for every note. Musicians call it an envelope. Most of what makes a sound plucky or soft is in here.',
    asCode: (s, source) => {
      const e = volumeOf(s, source);
      return `volume = t => rise(${num(e.attack)}s), fall to ${num(e.sustain)} in ${num(e.decay)}s, hold, fade(${num(e.release)}s)`;
    },
  },
  {
    id: 'filter',
    title: 'Filter',
    idea: 'Every sound is a list of frequencies, low to high. A filter keeps the ones under the curve: cut the highs and it sounds darker.',
    asCode: (s) => {
      const f = filterOf(s);
      const tests = [f.hpf === undefined ? '' : `f > ${Math.round(f.hpf)}`, f.lpf === undefined ? '' : `f < ${Math.round(f.lpf)}`].filter(Boolean);
      return tests.length ? `sound.frequencies.filter(f => ${tests.join(' && ')})` : 'sound.frequencies  // all of them';
    },
  },
  {
    id: 'grit',
    title: 'Grit',
    idea: 'A map over every point of the wave. Bending the wave adds frequencies that were not there, which you hear as buzz.',
    asCode: (s) => {
      const steps = (['crush', 'shape', 'distort'] as const).filter((p) => value(s, p) !== undefined).map((p) => `${p}(x, ${num(value(s, p)!)})`);
      return steps.length ? `wave.map(x => ${steps.join(' then ')})` : 'wave.map(x => x)  // unchanged';
    },
  },
  {
    id: 'pan',
    title: 'Left / right',
    idea: 'One number from 0 to 1 that splits the sound between your ears. Spread layers out and each is easier to hear.',
    asCode: (s) => {
      const pan = value(s, 'pan') ?? 0.5;
      return pan === 0.5 ? '{ left: same, right: same }' : `more on the ${pan < 0.5 ? 'left' : 'right'}: pan = ${num(pan)}`;
    },
  },
  {
    id: 'echo',
    title: 'Echo',
    idea: 'A loop that plays the sound again and multiplies the volume by the feedback each time round, until nothing is left.',
    asCode: (s, _, cps) => {
      const e = echoOf(s, cps);
      return e.level ? `for (let v = ${num(e.level)}; v > 0; v *= ${num(e.feedback)}) { wait(${num(e.time)}s); play(sound, v) }` : '// no echo: delay is 0';
    },
  },
  {
    id: 'reverb',
    title: 'Reverb',
    idea: 'Thousands of tiny echoes from the walls of a room, blurred into one tail. The more of it you hear, the further away the sound seems.',
    asCode: (s) => {
      const r = roomOf(s);
      return r.level ? `sound + ${num(r.level)} * room(sound, { rings: ${num(r.seconds)}s })` : '// no reverb: room is 0';
    },
  },
];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

interface Knob {
  root: HTMLElement;
  input: HTMLInputElement;
  out: HTMLElement;
  hint: HTMLElement;
}

/** What is on screen: worked out from the code, never changed by hand. */
interface View {
  code: string;
  part: Part;
  sound: Sound;
  source: Source;
  cps: number;
  held: number;
}

export class ShaperPanel {
  readonly root = el('div', 'shp');
  private key: string | null = null;
  private stage: StageId = 'volume';
  private view: View | null = null;
  private seen = '';
  private caret = -1;
  private message = '';
  private edit: { code: string; start: number; source: Source; turn: number; what: string } | null = null;
  private editTimer: number | undefined;
  private spans = new Map<Plot, number>();
  private preview: Preview | null = null;
  private turn = 0;

  private layers = el('div', 'shp-layers');
  private words = el('div', 'shp-words');
  private pipe = el('div', 'shp-pipe');
  private title = el('h4');
  private idea = el('p', 'shp-idea');
  private asCode = el('code', 'shp-as');
  private plots = el('div', 'shp-plots');
  private knobs = el('div', 'shp-knobs');
  private knobOf = new Map<Param, Knob>();
  private source = el('button', 'shp-code');
  private hearBtn = el('button', 'small shp-hear', '▶ Hear this layer');
  private withoutBtn = el('button', 'small shp-without');
  private removeBtn = el('button', 'small shp-remove', 'Remove this step');
  private notes = el('div', 'shp-notes');
  private body = el('div', 'shp-body');
  private empty = el('p', 'shp-idea');
  private main: Plot;
  private sweep: Plot;

  constructor(private host: ShaperHost) {
    const plotHost = { begin: () => this.begin('handle'), change: (v: Values) => this.change(v), end: () => this.end(), cancel: () => this.cancel() };
    this.main = new Plot('This step, drawn. The sliders below set the same values.', plotHost, () => this.draw());
    this.sweep = new Plot('The filter frequency over time', plotHost, () => this.draw());
    this.build();
    setInterval(() => {
      if (this.root.isConnected) this.poll();
      else this.stop();
    }, 200);
    this.poll();
  }

  /** The events around now, every frame while playing: shows each note travel through the picture. */
  feed(haps: any[], time: number) {
    const v = this.view;
    if (!v || !this.root.isConnected) return;
    let last = -Infinity;
    for (const h of haps) {
      const begin = h.whole?.begin.valueOf();
      if (begin === undefined || begin > time || begin <= last || !h.hasOnset()) continue;
      if (v.part.key && this.host.layerKeyOf(h) !== v.part.key) continue;
      last = begin;
    }
    this.markNow(last === -Infinity || !this.host.isPlaying() ? null : (time - last) / this.host.cps());
  }

  songReplaced() {
    this.stop();
    this.key = null;
    this.caret = -1;
    this.seen = '';
  }

  // ---- layout

  private build() {
    const head = el('div', 'shp-row');
    head.append(this.layers, this.hearBtn);
    this.words.setAttribute('role', 'group');
    this.words.setAttribute('aria-label', 'What it sounds like');
    this.pipe.setAttribute('role', 'group');
    this.pipe.setAttribute('aria-label', 'Steps the sound goes through');
    this.hearBtn.addEventListener('click', () => (this.preview ? this.stop() : void this.hear()));
    this.withoutBtn.addEventListener('click', () => void this.hear(this.stage));
    this.removeBtn.addEventListener('click', () => this.remove());
    this.source.title = 'Show it in the code';
    this.source.addEventListener('click', () => this.showInCode());
    this.idea.setAttribute('aria-live', 'polite');
    const about = el('div', 'shp-about');
    about.append(this.title, this.idea);
    this.plots.append(this.main.root, this.sweep.root);
    const foot = el('div', 'shp-row');
    foot.append(this.source, this.withoutBtn, this.removeBtn);
    this.body.append(this.words, this.pipe, this.plots, about, this.asCode, this.knobs, this.notes, foot);
    this.root.append(head, this.empty, this.body);
  }

  // ---- following the code

  private poll() {
    const caret = this.host.getCaret();
    const code = this.host.getCode();
    const now = `${caret}\u0000${code}\u0000${this.host.isPlaying()}\u0000${this.host.cps()}\u0000${this.host.events().length}\u0000${this.host.mayPlay()}`;
    if (now === this.seen || this.edit) return;
    this.seen = now;
    const parts = partsOf(code);
    if (caret !== this.caret) {
      // The caret choosing a layer; an edit that merely pushed it along doesn't.
      const here = partAt(code, parts, caret);
      if (here && this.caret !== -1) this.key = here.key;
      this.caret = caret;
      this.message = '';
    }
    this.read(code, parts);
  }

  private read(code: string, parts = partsOf(code)) {
    const sounds = parts.map((p) => readSound(code, p.start));
    let i = parts.findIndex((p) => p.key === this.key);
    // A layer that makes its own sound has the most to shape.
    if (i < 0) i = Math.max(0, sounds.findIndex((s) => s && sourceOf(s, this.host.soundType) === 'synth'));
    const part = parts[i];
    const sound = sounds[i];
    if (part && sound) {
      this.key = part.key;
      const cps = this.host.isPlaying() ? this.host.cps() : (tempoOf(code) ?? 0.5);
      this.view = { code, part, sound, source: sourceOf(sound, this.host.soundType), cps, held: this.noteSeconds(part.key, cps) };
    }
    this.renderLayers(code, parts);
    this.root.classList.toggle('stale', !part || !sound);
    this.body.hidden = !this.view;
    this.empty.hidden = !!part && !!sound;
    this.empty.textContent = part
      ? "This layer can't be read right now. If you are in the middle of typing, it comes back when the line is complete."
      : code.trim() ? "The code can't be read right now. The shaper comes back when it is complete." : 'Write a layer first, for example $: note("c2 eb2").s("sawtooth")';
    if (part && sound) this.render();
  }

  /** How long this layer's notes last, most often. */
  private noteSeconds(key: string, cps: number): number {
    const counts = new Map<number, number>();
    for (const h of this.host.events()) {
      if (key && this.host.layerKeyOf(h) !== key) continue;
      const length = Number(Number(h.duration).toFixed(4));
      counts.set(length, (counts.get(length) ?? 0) + 1);
    }
    const [length] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
    return length ? length / cps : 0.5;
  }

  // ---- drawing

  private renderLayers(code: string, parts: Part[]) {
    const focused = this.layers.contains(document.activeElement) ? [...this.layers.children].indexOf(document.activeElement!) : -1;
    this.layers.replaceChildren(
      ...parts.map((p) => {
        const b = el('button', 'small shp-layer', p.name);
        b.style.setProperty('--tone', this.host.colorAt(code, p.start) ?? 'var(--ui-accent)');
        b.setAttribute('aria-pressed', String(p.key === this.key));
        b.addEventListener('click', () => {
          this.settle();
          this.stop();
          this.key = p.key;
          this.message = '';
          this.read(this.host.getCode());
        });
        return b;
      }),
    );
    if (focused >= 0) (this.layers.children[focused] as HTMLElement | undefined)?.focus();
  }

  private render() {
    const { sound, source, cps, code, part } = this.view!;
    this.root.style.setProperty('--tone', this.host.colorAt(code, part.start) ?? 'var(--ui-accent)');
    this.renderWords(sound, source);
    this.renderPipe();
    const stage = STAGES.find((s) => s.id === this.stage)!;
    this.title.textContent = stage.title;
    this.idea.textContent = this.message || stage.idea;
    this.idea.classList.toggle('shp-said', !!this.message);
    this.asCode.textContent = stage.asCode(sound, source, cps);
    this.renderKnobs();
    this.renderCode();
    this.renderNotes();
    this.draw();
    const may = this.host.mayPlay();
    this.hearBtn.disabled = this.withoutBtn.disabled = !may;
    this.hearBtn.title = may ? 'Plays one loop of this layer alone' : 'Press Play first: this song came from a link';
  }

  private renderWords(sound: Sound, source: Source) {
    const focused = this.words.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.word : null;
    this.words.replaceChildren(
      el('span', 'shp-muted', 'Make it'),
      ...FEELS.map((f) => {
        const is = f.is(sound, source);
        const b = el('button', 'small shp-word', is ? `✓ ${f.word}` : f.word);
        b.dataset.word = f.word;
        b.setAttribute('aria-pressed', String(is));
        b.title = is ? `It already is. ${f.why} Click to see where.` : `Make it ${f.word}`;
        b.addEventListener('click', () => this.feel(f));
        return b;
      }),
    );
    if (focused) [...this.words.querySelectorAll('button')].find((b) => b.dataset.word === focused)?.focus();
  }

  private pictures(w: number, h: number, span?: number): Partial<Record<StageId, () => Picture>> {
    const v = this.view!;
    const scene: Scene = { ...v, w, h, span };
    return {
      volume: () => volumePicture(scene),
      filter: () => filterPicture(scene),
      grit: () => gritPicture(scene),
      pan: () => panPicture(scene),
      echo: () => echoPicture(scene),
      reverb: () => roomPicture(scene),
    };
  }

  private renderPipe() {
    const { sound } = this.view!;
    const start = el('span', 'shp-end', sound.sounds.slice(0, 2).join(' ') || sound.startsFrom || 'triangle');
    start.title = 'The raw sound, before any step. Change it in the Sounds tab.';
    if (!this.pipe.childElementCount) {
      for (const s of STAGES) {
        const b = el('button', 'shp-step');
        b.dataset.stage = s.id;
        b.append(el('b', '', s.id === 'volume' ? 'Volume' : s.title), el('small'));
        b.addEventListener('click', () => {
          this.settle();
          this.message = '';
          this.open(s.id);
        });
        this.pipe.append(b);
      }
      this.pipe.prepend(start);
      this.pipe.append(el('span', 'shp-end', '🔊'));
    }
    this.pipe.firstElementChild!.replaceWith(start);
    for (const b of this.pipe.querySelectorAll<HTMLElement>('.shp-step')) {
      const id = b.dataset.stage as StageId;
      b.setAttribute('aria-pressed', String(id === this.stage));
      b.classList.toggle('set', isSet(sound, id));
      const calls = this.callsOf(id);
      b.querySelector('small')!.textContent = calls.length ? calls.map((c) => c.text).join('') : id === 'volume' ? 'as it comes' : 'not used';
    }
  }

  private open(stage: StageId) {
    this.stage = stage;
    this.spans.clear();
    this.render();
  }

  private draw() {
    const v = this.view;
    if (!v) return;
    const sweeps = this.stage === 'filter' && v.sound.settings.lpf !== undefined;
    this.sweep.root.style.display = sweeps ? '' : 'none';
    this.main.root.classList.toggle('low', this.stage === 'pan');
    const scene = (plot: Plot, seconds: (s: Scene) => number): Scene => {
      const s: Scene = { ...v, w: plot.width, h: plot.height };
      const kept = plot.dragging ? this.spans.get(plot) : undefined;
      const span = kept ?? seconds(s);
      this.spans.set(plot, span);
      return { ...s, span };
    };
    const spans: Partial<Record<StageId, (s: Scene) => number>> = { volume: timeSpan, echo: echoSpan, reverb: roomSpan };
    if (this.main.width) {
      const s = scene(this.main, spans[this.stage] ?? (() => 1));
      this.main.draw(this.pictures(s.w, s.h, s.span)[this.stage]!());
    }
    if (sweeps && this.sweep.width) this.sweep.draw(sweepPicture(scene(this.sweep, filterSpan)));
  }

  private markNow(t: number | null) {
    this.main.mark(t);
    if (this.stage === 'filter') this.sweep.mark(t);
  }

  private shownParams(): Param[] {
    const { sound } = this.view!;
    const has = (p: Param) => !!sound.settings[p];
    const moving = filterOf(sound).octaves !== 0;
    return STAGE_PARAMS[this.stage].filter((p) => {
      if (p === 'lpq' || p === 'lpenv') return has('lpf') || has(p);
      if (/^lp(attack|decay|sustain|release)$/.test(p)) return moving || has(p);
      if (p === 'hpq') return has('hpf') || has(p);
      if (p === 'distortvol') return has('distort') || has(p);
      if (p === 'shape') return has(p);
      if (p === 'delaytime') return has(p);
      if (p === 'delaysync') return !has('delaytime');
      return true;
    });
  }

  private renderKnobs() {
    const { sound, source, cps } = this.view!;
    const shown = this.shownParams();
    const roots = shown.map((p) => (this.knobOf.get(p) ?? this.addKnob(p)).root);
    // Moving an element in the page would take the keyboard focus away from it.
    if (roots.length !== this.knobs.children.length || roots.some((r, i) => r !== this.knobs.children[i])) this.knobs.replaceChildren(...roots);
    for (const p of shown) {
      const { root, input, out, hint } = this.knobOf.get(p)!;
      const spec = paramSpec(p);
      const set = sound.settings[p];
      const v = currentValue(sound, source, cps, p);
      input.max = String(spec.log ? Math.log2(Math.max(spec.max, v)) : Math.max(spec.max, v));
      input.min = String(spec.log ? Math.log2(spec.min) : Math.min(spec.min, v));
      input.disabled = !!set && set.value === null;
      if (Number(input.value) !== v) input.value = String(spec.log ? Math.log2(Math.max(spec.min, v)) : v);
      const shownValue = p === 'delaysync' ? `${write(p, v)} loop` : `${spec.log ? Math.round(v) : num(v)}${spec.unit ? ` ${spec.unit}` : ''}`;
      const moves = !!set && set.min < set.max;
      out.textContent = input.disabled ? 'from code' : moves ? `${num(set.min)} to ${num(set.max)}` : shownValue;
      input.setAttribute('aria-valuetext', out.textContent);
      root.classList.toggle('auto', !set);
      root.title = input.disabled ? `Set by ${set!.text} in your code` : moves ? 'Your code moves this. Dragging shifts the whole range.' : set ? '' : "Not in your code: this is Strudel's own default.";
      hint.textContent = `${spec.less ?? ''} ↔ ${spec.more ?? ''}`;
    }
  }

  private addKnob(p: Param): Knob {
    const spec = paramSpec(p);
    const root = el('label', 'shp-knob-row');
    const input = document.createElement('input');
    input.type = 'range';
    input.step = spec.log ? '0.05' : String(spec.step);
    input.dataset.param = p;
    const name = el('span', 'shp-name');
    name.append(el('code', '', p), document.createTextNode(` ${spec.label}`));
    const out = el('output');
    const hint = el('small', 'shp-muted');
    root.append(name, out, input, hint);
    input.addEventListener('input', () => {
      this.begin(p);
      const raw = Number(input.value);
      this.change({ [p]: spec.log ? 2 ** raw : raw });
      // Arrow keys and the wheel send many small changes: they belong together.
      clearTimeout(this.editTimer);
    });
    input.addEventListener('change', () => {
      clearTimeout(this.editTimer);
      this.editTimer = window.setTimeout(() => this.end(), 300);
    });
    const knob = { root, input, out, hint };
    this.knobOf.set(p, knob);
    return knob;
  }

  /** The calls in the code that make up a step. */
  private callsOf(stage: StageId): { from: number; to: number; text: string }[] {
    const { code, sound } = this.view!;
    const calls = new Map<number, { from: number; to: number; text: string }>();
    for (const p of STAGE_PARAMS[stage]) {
      const s = sound.settings[p];
      if (!s) continue;
      const from = dotOf(code, s.from);
      calls.set(from, { from, to: s.to, text: code.slice(from, s.to) });
    }
    return [...calls.values()].sort((a, b) => a.from - b.from);
  }

  private renderCode() {
    const calls = this.callsOf(this.stage);
    this.source.hidden = !calls.length;
    this.source.textContent = calls.map((c) => c.text).join('');
    this.withoutBtn.hidden = !isSet(this.view!.sound, this.stage);
    this.withoutBtn.textContent = '▶ Hear it without this step';
    this.removeBtn.hidden = !isSet(this.view!.sound, this.stage);
  }

  private showInCode() {
    const calls = this.callsOf(this.stage);
    if (calls.length) this.host.select(calls[0].from, calls[calls.length - 1].to);
  }

  private renderNotes() {
    const { code, sound, source, cps, part } = this.view!;
    const notes: (string | HTMLElement)[] = [];
    for (const i of sound.inside) {
      const here = i.sets.filter((p) => STAGE_PARAMS[this.stage].includes(p));
      if (here.length) notes.push(`${i.fn}(…) in this layer also sets ${here.join(' and ')}, so some notes or parts differ from what is drawn.`);
    }
    if (sound.startsFrom) notes.push(`This layer starts from ${sound.startsFrom}, defined elsewhere in your code. Steps set there are not drawn here.`);
    if (this.stage === 'volume' && source === 'sample' && !sound.clipped && !sound.settings.release) {
      notes.push('This is a recording: it plays to its own end, wherever that is. Setting a release makes it stop with its note.');
    }
    if (this.stage === 'echo' || this.stage === 'reverb') {
      const others = partsOf(code)
        .filter((p) => p.key !== part.key)
        .map((p) => ({ name: p.name, sound: readSound(code, p.start) }))
        .filter((o): o is { name: string; sound: Sound } => !!o.sound);
      const clash = sharedWith(sound, others.map((o) => o.sound), cps);
      if (clash.length) {
        const names = others.filter((o) => clash.includes(o.sound)).map((o) => o.name).join(' and ');
        const line = el('span', '', `All layers share one echo and one reverb, like a global variable, and ${names} wants other settings, so they overwrite each other. `);
        const own = el('button', 'tiny shp-own', 'Give this layer its own');
        const orbit = freeOrbit([sound, ...others.map((o) => o.sound)]);
        own.title = `Adds .orbit(${orbit})`;
        own.addEventListener('click', () => this.once((c, start) => setParam(c, start, 'orbit', orbit)));
        line.append(own);
        notes.push(line);
      }
    }
    if (!notes.length) notes.push('Strudel always runs the steps in this order, whatever order you write them in.');
    this.notes.replaceChildren(...notes.map((x) => { const p = el('p', 'shp-muted'); p.append(x); return p; }));
  }

  // ---- changing the code

  private begin(what: string) {
    if (this.edit?.what === what && what !== 'handle') return;
    // Not settle(), which would let go of the handle this began with.
    this.end(false);
    const v = this.view;
    if (!v) return;
    this.stop();
    this.message = '';
    const { live } = this.host;
    const turn = live.begin();
    // Read again: the code may have changed since the last look.
    this.edit = { code: live.base, start: partsOf(live.base).find((p) => p.key === v.part.key)?.start ?? v.part.start, source: v.source, turn, what };
    this.host.mark(this.edit.start);
  }

  private change(values: Values) {
    const e = this.edit;
    if (!e) return;
    const tidied: Values = {};
    for (const [p, v] of Object.entries(values) as [Param, number][]) {
      const spec = paramSpec(p);
      tidied[p] = tidy(v, { ...spec, max: Math.max(spec.max, readSound(e.code, e.start)?.settings[p]?.max ?? 0) });
    }
    this.host.live.show(change(e.code, e.start, e.source, tidied));
    this.read(this.host.getCode());
  }

  private cancel() {
    if (this.edit) this.host.live.show(this.edit.code);
    this.end(false);
  }

  /** Finish an edit that is still waiting for more. */
  private settle() {
    this.main.release();
    this.sweep.release();
    if (this.edit) this.end(false);
  }

  private end(listen = true) {
    clearTimeout(this.editTimer);
    const e = this.edit;
    if (!e) return;
    this.edit = null;
    this.host.mark(null);
    void this.host.live.finish(e.turn);
    this.seen = '';
    this.caret = this.host.getCaret();
    this.read(this.host.getCode());
    if (listen && !this.host.isPlaying() && this.host.mayPlay() && this.host.getCode() !== e.code) void this.hear();
  }

  private once(edit: (code: string, start: number) => string, listen = true) {
    this.begin('button');
    if (!this.edit) return;
    this.host.live.show(edit(this.edit.code, this.edit.start));
    this.end(listen);
  }

  private feel(f: Feel) {
    this.settle();
    const { sound, source } = this.view!;
    if (f.is(sound, source)) {
      this.message = `Why it sounds ${f.word}: ${f.why}`;
      return this.open(f.stage);
    }
    const locked = (Object.keys(f.apply) as Param[]).find((p) => sound.settings[p]?.value === null);
    if (locked) {
      this.message = `Your code works out ${locked} itself (${sound.settings[locked]!.text}), so change it there.`;
      return this.open(f.stage);
    }
    this.stage = f.stage;
    this.once((code, start) => change(code, start, source, f.apply));
    this.message = `Now it sounds ${f.word}. ${f.why}${isTouch ? '' : ' Ctrl+Z undoes it.'}`;
    this.open(f.stage);
  }

  private remove() {
    const params = STAGE_PARAMS[this.stage].filter((p) => p !== 'gain');
    this.once((code, start) => removeParams(code, start, params));
  }

  // ---- listening

  private stop() {
    this.turn++;
    this.preview?.stop();
    this.preview = null;
  }

  /** Plays one loop of this layer alone, with or without one of its steps. */
  private async hear(without?: StageId) {
    this.settle();
    this.stop();
    const v = this.view;
    if (!v || !this.host.mayPlay()) return;
    const turn = this.turn;
    const { key, start } = v.part;
    const code = without ? removeParams(v.code, start, STAGE_PARAMS[without].filter((p) => p !== 'gain')) : v.code;
    const orbit = ORBITS[turn % ORBITS.length];
    let haps: any[] = [];
    let cycle = 0;
    try {
      await this.host.startAudio();
      const pattern = (await this.host.run(`${definitionsIn(code)}\n${playable(code, start)}`)).orbit(orbit);
      // Some layers rest at first.
      for (; cycle < 16 && !haps.length; cycle++) haps = pattern.queryArc(cycle, cycle + 1).filter((h: any) => h.hasOnset());
      cycle--;
      await this.host.load(haps);
    } catch (e) {
      console.warn('shaper preview', e);
      if (turn !== this.turn) return;
      this.message = "This layer can't be played on its own right now.";
      return this.render();
    }
    if (turn !== this.turn) return;
    const playing = this.host.isPlaying();
    const restore = playing && key ? this.host.quiet([key]) : null;
    this.host.setLevel(orbit, 1);
    const now = this.host.now();
    // Over a playing song, come in on the next bar line.
    const from = playing ? this.host.audioTime() + (Math.ceil(now + 0.05) - now) / v.cps : this.host.audioTime() + 0.12;
    const onsets = haps.map((h) => Number(h.whole.begin)).sort((a, b) => a - b);
    this.preview = playEvents(this.host, haps, {
      cycles: cycle + 1,
      cps: v.cps,
      passes: 1,
      startAt: from - cycle / v.cps,
      onTick: (loops) => {
        if (!playing) {
          const last = onsets.filter((at) => at <= loops).pop();
          this.markNow(last === undefined ? null : (loops - last) / v.cps);
        }
        return this.host.isPlaying() === playing;
      },
      onStop: () => {
        restore?.();
        this.hearBtn.textContent = '▶ Hear this layer';
        if (!playing) this.markNow(null);
        // Cut what still rings, unless it simply played to the end.
        if (turn !== this.turn) this.host.setLevel(orbit, 0);
        else this.preview = null;
      },
    });
    this.hearBtn.textContent = '■ Stop';
  }
}
