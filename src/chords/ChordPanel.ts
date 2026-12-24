import './chords.css';
import { playEvents, type EventPlayer, type Preview } from '../audio/playEvents';
import { toneColor } from '../harmony';
import { MODES, keyName, keyNotes, sameKey, tonic, type Key, type KeyStore, type Mode } from '../key';
import { mod12, pitchName, unmovedCall } from '../key/songKey';
import { isTouch } from '../touch';
import type { Plan } from '../sounds/insert';
import { RHYTHMS, SOUNDS, bassBody, chordBody, planMove, planNewChords, planSwapChords, songChords, tempoOf, type Choice, type ChordPlan } from './insert';
import { FEELS, PROGRESSIONS, SPICE, SPICE_ID, chordLabel, describeChord, feelOf, moveChord, palette, parseChord, resizeChord, sharedNotes, writeIndexes, type Bars, type Chord, type Size } from './theory';

/**
 * Chords: set the song's key, hear the chords that fit it, line some up in a
 * loop, and put that loop in the song as code.
 */

const STORAGE = 'smm:chords';
const MAX_LOOP = 8;
const UNDO = isTouch ? '' : ' Ctrl+Z undoes it.';
/** Mixer channels previews take turns on, so each can fade out while the next one starts. */
const ORBITS = [81, 82, 83, 84];

export interface ChordPanelHost extends EventPlayer {
  getCode(): string;
  getCaret(): number;
  isPlaying(): boolean;
  /** Song position in bars, while it plays. */
  now(): number;
  cps(): number;
  /** Apply the plan's edits as one undoable step, and play them if the song is playing. */
  apply(plan: Plan): void;
  /** Runs a snippet and returns its pattern, without touching the song. */
  run(code: string): Promise<any>;
  /** Starts the audio engine; resolves when it can play. Called from a click. */
  startAudio(): Promise<void>;
  /** Loads the sounds these events need. Rejects when they can't be had. */
  load(haps: any[]): Promise<void>;
  /** Fades a mixer channel out (0) or opens it again (1). */
  setLevel(orbit: number, level: 0 | 1): void;
  /** Silences some layers for a while. Returns a function that brings them back. */
  quiet(layerKeys: string[]): () => void;
}

interface Settings {
  size: Size;
  bars: Bars;
  rhythm: string;
  sound: string;
  as: 'names' | 'indexes';
  bass: boolean;
}

const KINDS: Record<string, string> = {
  '': 'major', m: 'minor', o: 'diminished', '^7': 'major 7th', '7': '7th', m7: 'minor 7th', m7b5: 'half-diminished',
  '^9': 'major 9th', '9': '9th', m9: 'minor 9th', '7b9': '7th, flat 9',
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export class ChordPanel {
  readonly root = el('div', 'chd');
  private settings: Settings = { size: 3, bars: 1, rhythm: 'held', sound: 'gm_epiano1', as: 'names', bass: true };
  private loop: string[] = [];
  /** The loop was changed here, so it no longer follows the song's own chords. */
  private mine = false;
  /** Loop position that the next picked chord replaces. */
  private slot: number | null = null;
  /** The chord being explained. */
  private shown: string | null = null;
  private key: Key;
  private preview: Preview | null = null;
  private looping = false;
  /** Counts previews, so one that is still loading gives way to a newer one. */
  private turn = 0;
  private seen = '';
  private message = '';

  private rootSelect = document.createElement('select');
  private modeSelect = document.createElement('select');
  private keySource = el('span', 'chd-muted');
  private moveBar = el('div', 'chd-move');
  private scaleRow = el('div', 'chd-scale');
  private cards = el('div', 'chd-cards');
  private about = el('p', 'chd-about');
  private presets = el('div', 'chd-presets');
  private loopRow = el('div', 'chd-loop');
  private playBtn = el('button', 'small chd-play');
  private chips = el('div', 'chd-chips');
  private code = el('pre', 'chd-code');
  private swapBtn = el('button', 'primary small');
  private addBtn = el('button', 'small');
  private note = el('span', 'chd-muted');

  constructor(private host: ChordPanelHost, private store: KeyStore) {
    try {
      Object.assign(this.settings, JSON.parse(localStorage.getItem(STORAGE) ?? '{}'));
    } catch {
      // keep defaults
    }
    this.key = store.key;
    this.build();
    this.followSong();
    store.onChange(() => this.keyChanged());
    setInterval(() => {
      if (this.root.isConnected) this.poll();
      else this.stop();
    }, 200);
  }

  /** A different song was opened. */
  songReplaced() {
    this.stop();
    this.mine = false;
    this.slot = null;
    this.shown = null;
    this.seen = '';
  }

  // ---- layout

  private build() {
    const keyRow = el('div', 'chd-row');
    this.rootSelect.setAttribute('aria-label', 'Home note');
    this.modeSelect.setAttribute('aria-label', 'Scale');
    const pick = () => this.store.pick({ root: Number(this.rootSelect.value), mode: this.modeSelect.value as Mode });
    this.rootSelect.addEventListener('change', pick);
    this.modeSelect.addEventListener('change', pick);
    for (const mode of Object.keys(MODES) as Mode[]) this.modeSelect.add(new Option(`${mode} (${MODES[mode].feel})`, mode));
    const field = el('label', 'field');
    field.append(el('span', '', 'Song key'), this.rootSelect);
    keyRow.append(field, this.modeSelect, this.keySource);

    this.playBtn.addEventListener('click', () => (this.looping ? this.stop() : void this.playLoop()));
    this.about.setAttribute('aria-live', 'polite');
    this.loopRow.append(this.playBtn, this.chips);

    const options = el('div', 'chd-row chd-options');
    options.append(
      this.select('Each chord', [['3', '3 notes, plain'], ['4', '4 notes, warmer'], ['5', '5 notes, jazzy']], String(this.settings.size), (v) => {
        const size = Number(v) as Size;
        this.setLoop(this.loop.map((s) => resizeChord(s, size, this.key)), this.mine);
        if (this.shown) this.shown = resizeChord(this.shown, size, this.key);
        this.settings.size = size;
      }),
      this.select('lasts', [['0.5', 'half a bar'], ['1', '1 bar'], ['2', '2 bars']], String(this.settings.bars), (v) => (this.settings.bars = Number(v) as Bars), 'bars'),
      this.select('Played', RHYTHMS.map((r) => [r.id, r.label]), this.settings.rhythm, (v) => (this.settings.rhythm = v)),
      this.select('Sound', SOUNDS.map((s) => [s.id, s.label]), this.settings.sound, (v) => (this.settings.sound = v)),
      this.select('Write', [['names', 'chord names'], ['indexes', 'scale indexes']], this.settings.as, (v) => (this.settings.as = v as Settings['as'])),
    );
    const bass = el('label', 'switch chd-bass');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.settings.bass;
    box.addEventListener('change', () => {
      this.settings.bass = box.checked;
      this.optionChanged();
    });
    bass.append(box, 'Bass follows');
    bass.title = 'Add a bass that plays the first note of each chord, or point the bass you have at the new chords';
    options.append(bass);

    const tray = el('div', 'chd-tray');
    const buttons = el('div', 'chd-row');
    this.swapBtn.addEventListener('click', () => this.insert('swap'));
    this.addBtn.addEventListener('click', () => this.insert('add'));
    buttons.append(this.swapBtn, this.addBtn, this.note);
    tray.append(this.code, buttons);

    this.root.append(
      keyRow,
      this.moveBar,
      this.scaleRow,
      this.cards,
      this.about,
      el('h3', 'chd-head', 'A progression is a loop over chords. Start from one of these, or add chords with +'),
      this.presets,
      this.loopRow,
      options,
      tray,
    );
  }

  private select(label: string, options: [string, string][], value: string, onChange: (v: string) => void, name = '') {
    const f = el('label', 'field');
    const s = document.createElement('select');
    if (name) s.dataset.option = name;
    for (const [v, t] of options) s.add(new Option(t, v, false, v === value));
    s.addEventListener('change', () => {
      onChange(s.value);
      this.optionChanged();
    });
    f.append(el('span', '', label), s);
    return f;
  }

  private optionChanged() {
    localStorage.setItem(STORAGE, JSON.stringify(this.settings));
    this.render();
    if (this.looping) void this.playLoop();
  }

  // ---- following the song

  private poll() {
    const now = `${this.host.getCaret()}\u0000${this.host.getCode()}`;
    if (now === this.seen) return;
    this.seen = now;
    if (!this.mine) this.followSong();
    this.message = '';
    this.render();
  }

  private followSong() {
    const found = songChords(this.host.getCode(), this.host.getCaret());
    if (found && found.chords.length <= MAX_LOOP) {
      this.loop = found.chords;
      if (found.bars !== this.settings.bars) {
        this.settings.bars = found.bars;
        const s = this.root.querySelector<HTMLSelectElement>('[data-option="bars"]');
        if (s) s.value = String(found.bars);
      }
    } else {
      this.loop = PROGRESSIONS[this.key.mode][0].degrees.map((d) => this.palette()[d].symbol);
    }
    if (this.slot !== null && this.slot >= this.loop.length) this.slot = null;
  }

  private keyChanged() {
    const old = this.key;
    this.key = this.store.key;
    if (!sameKey(old, this.key)) {
      // Same steps, new array: the loop you were building moves along.
      this.loop = this.loop.map((s) => moveChord(s, old, this.key));
      if (this.shown) this.shown = moveChord(this.shown, old, this.key);
      if (this.store.picked) this.mine = true;
      if (this.looping) void this.playLoop();
    }
    this.render();
  }

  private palette = () => palette(this.key, this.settings.size);

  private setLoop(loop: string[], mine = true) {
    this.loop = loop;
    this.mine = mine;
    if (this.slot !== null && this.slot >= loop.length) this.slot = null;
  }

  // ---- drawing

  private render() {
    this.renderKey();
    this.renderScale();
    this.renderCards();
    this.renderAbout();
    this.renderLoop();
    this.renderPlan();
  }

  private renderKey() {
    const { key } = this;
    if (this.rootSelect.dataset.mode !== key.mode) {
      this.rootSelect.replaceChildren();
      for (let root = 0; root < 12; root++) this.rootSelect.add(new Option(tonic({ root, mode: key.mode }), String(root)));
      this.rootSelect.dataset.mode = key.mode;
    }
    this.rootSelect.value = String(key.root);
    this.modeSelect.value = key.mode;

    const { inCode, pending, picked } = this.store;
    this.keySource.textContent = picked
      ? ''
      : !inCode
        ? 'Nothing in your song has a pitch yet, so pick any key.'
        : inCode.guessed
          ? 'Best guess from your notes. Pick another if it sounds off.'
          : 'Read from the .scale() in your code.';
    this.moveBar.hidden = !pending;
    if (!pending) return;
    const move = el('button', 'primary small', `Move the song to ${keyName(key)}`);
    move.title = 'Rewrites the notes, chords and scales in your code';
    move.addEventListener('click', () => this.moveSong());
    const already = el('button', 'small', inCode!.guessed ? `It's already in ${keyName(key)}` : 'Leave it');
    already.addEventListener('click', () => (inCode!.guessed ? this.store.settle() : this.store.pick(inCode!.key)));
    this.moveBar.replaceChildren(
      el('span', '', `Your song ${inCode!.guessed ? 'seems to be' : 'is'} in ${keyName(inCode!.key)}. Moving it keeps every index and swaps the array underneath.`),
      move,
      already,
    );
  }

  private renderScale() {
    const { key } = this;
    const chord = this.shown ? describeChord(this.shown, key) : null;
    const lit = new Map<number, number>();
    for (const i of chord?.indexes ?? []) if (i !== null) lit.set(i % 7, i);
    const label = el('code', '', `${tonic(key)}_${key.mode} = [`.replace('#', 's'));
    const items = keyNotes(key).map((name, i) => {
      const b = el('button', 'chd-note');
      b.style.setProperty('--tone', toneColor(i === 0 ? 'home' : i === 2 || i === 4 ? 'settled' : 'passing'));
      const at = lit.get(i);
      b.classList.toggle('on', at !== undefined);
      b.append(el('b', '', name), el('small', '', at !== undefined && at > 6 ? `${i} (${at})` : String(i)));
      b.title = at !== undefined && at > 6 ? `Index ${at} wraps around to ${i}, one octave higher` : `Index ${i}. Click to hear it.`;
      b.addEventListener('click', () => void this.playNote(i));
      return b;
    });
    this.scaleRow.replaceChildren(label, ...items, el('code', '', ']'));
  }

  private chordBefore(): Chord | null {
    const at = this.slot ?? this.loop.length;
    const symbol = this.loop[at - 1] ?? this.loop[this.loop.length - 1];
    return symbol ? describeChord(symbol, this.key) : null;
  }

  private renderCards() {
    const { key } = this;
    const focused = this.cards.contains(document.activeElement) ? [...this.cards.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement) : -1;
    const spice = SPICE[key.mode];
    this.cards.replaceChildren(
      ...this.palette().map((chord, i) => {
        const feel = FEELS[feelOf(chord, key)];
        const card = el('div', 'chd-card');
        card.style.setProperty('--tone', toneColor(feel.tone));
        card.classList.toggle('on', chord.symbol === this.shown);
        const hear = el('button', 'chd-hear');
        const at = i === SPICE_ID ? spice.degree : i;
        hear.append(el('b', '', chordLabel(chord.symbol)), el('small', '', i === SPICE_ID ? `${at}, altered` : `from ${at}`), el('span', 'chd-feel', feel.label));
        hear.title = `Hear ${chordLabel(chord.symbol)} (${KINDS[parseChord(chord.symbol)!.suffix] ?? 'chord'})`;
        hear.addEventListener('click', () => {
          this.shown = chord.symbol;
          this.render();
          void this.playChord(chord.symbol);
        });
        const add = el('button', 'chd-add', this.slot === null ? '+' : '⇄');
        const full = this.slot === null && this.loop.length >= MAX_LOOP;
        add.disabled = full;
        add.title = full ? `A loop holds up to ${MAX_LOOP} chords here` : this.slot === null ? `Add ${chordLabel(chord.symbol)} to the end of the loop` : `Put ${chordLabel(chord.symbol)} in place of ${chordLabel(this.loop[this.slot])}`;
        add.setAttribute('aria-label', add.title);
        add.addEventListener('click', () => {
          this.shown = chord.symbol;
          const loop = [...this.loop];
          if (this.slot === null) loop.push(chord.symbol);
          else loop[this.slot] = chord.symbol;
          this.setLoop(loop);
          this.render();
          if (this.looping) void this.playLoop();
          else void this.playChord(chord.symbol);
        });
        card.append(hear, add);
        return card;
      }),
    );
    if (focused >= 0) this.cards.querySelectorAll('button')[focused]?.focus();
  }

  private renderAbout() {
    const { key, shown } = this;
    this.about.replaceChildren();
    if (!shown) {
      this.about.append('A scale is an array. A chord starts at one index and takes every other item. Click a chord to hear it and see which.');
      return;
    }
    const chord = describeChord(shown, key);
    const indexes = writeIndexes(shown, key);
    if (!chord || !indexes) {
      this.about.append(el('code', '', chordLabel(shown)), ' is a chord this panel can play but not take apart.');
      return;
    }
    const names = (notes: number[]) => notes.map((n) => pitchName(n, key)).join(', ');
    const outside = chord.notes.filter((_, i) => chord.indexes[i] === null);
    this.about.append(
      el('code', '', `${chordLabel(shown)} = ${indexes.replaceAll(',', ', ')}.map(i => scale[i])`),
      ` plays ${names(chord.notes)}. `,
    );
    if (chordLabel(shown) !== shown) this.about.append('In code it is written ', el('code', '', shown), '. ');
    const isSpice = this.palette()[SPICE_ID].symbol === shown;
    const feel = FEELS[feelOf(chord, key)];
    const strong = el('strong', '', `${feel.label}. `);
    strong.style.color = toneColor(feel.tone);
    this.about.append(strong, isSpice ? SPICE[key.mode].why : outside.length ? `${names(outside)} is outside the key, so it stands out.` : feel.about);
    const before = this.chordBefore();
    if (before && before.symbol !== shown) {
      const shared = sharedNotes(before, chord);
      this.about.append(
        shared.length > 1
          ? ` It shares ${names(shared)} with ${chordLabel(before.symbol)}, so the change is smooth.`
          : shared.length
            ? ` It shares only ${names(shared)} with ${chordLabel(before.symbol)}, so you hear a clear step.`
            : ` It shares nothing with ${chordLabel(before.symbol)}, so the change is a jump.`,
      );
    }
  }

  private renderLoop() {
    const { key } = this;
    this.presets.replaceChildren(
      ...PROGRESSIONS[key.mode].map((p) => {
        const chords = p.degrees.map((d) => this.palette()[d].symbol);
        const b = el('button', 'chd-preset');
        b.append(el('b', '', p.name), el('span', '', p.about));
        const on = chords.join() === this.loop.join();
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        b.title = chords.map(chordLabel).join(' ');
        b.addEventListener('click', () => {
          this.slot = null;
          this.setLoop(chords);
          this.render();
          void this.playLoop();
        });
        return b;
      }),
    );
    this.playBtn.textContent = this.looping ? '■ Stop' : '▶ Hear loop';
    this.playBtn.disabled = !this.loop.length;
    this.chips.replaceChildren(
      ...this.loop.map((symbol, i) => {
        const chord = describeChord(symbol, key);
        const chip = el('div', 'chd-chip');
        chip.style.setProperty('--tone', chord ? toneColor(FEELS[feelOf(chord, key)].tone) : 'var(--ui-muted)');
        chip.classList.toggle('on', i === this.slot);
        const name = el('button', '', chordLabel(symbol));
        name.title = i === this.slot ? 'Click again to let go' : 'Hear it, then replace it with ⇄ on any chord above';
        name.setAttribute('aria-pressed', String(i === this.slot));
        name.addEventListener('click', () => {
          this.slot = i === this.slot ? null : i;
          if (this.slot !== null) this.shown = symbol;
          this.render();
          if (this.slot !== null && !this.looping) void this.playChord(symbol);
        });
        const drop = el('button', 'chd-drop', '×');
        drop.setAttribute('aria-label', `Remove ${chordLabel(symbol)}, chord ${i + 1}`);
        drop.addEventListener('click', () => {
          this.slot = null;
          this.setLoop(this.loop.filter((_, k) => k !== i));
          this.render();
          if (this.looping) this.loop.length ? void this.playLoop() : this.stop();
        });
        chip.append(name, drop);
        return chip;
      }),
    );
    if (!this.loop.length) this.chips.append(el('span', 'chd-muted', 'Empty. Add chords with + above.'));
  }

  // ---- into the code

  private choice(): Choice {
    const { rhythm, sound, bars, as, bass } = this.settings;
    return { key: this.key, chords: this.loop, bars, rhythm, sound, as, bass };
  }

  private plans(): { swap: ChordPlan | null; add: ChordPlan } | null {
    if (!this.loop.length) return null;
    const code = this.host.getCode();
    return { swap: planSwapChords(code, this.host.getCaret(), this.choice()), add: planNewChords(code, this.choice()) };
  }

  private renderPlan() {
    const plans = this.plans();
    const main = plans && (plans.swap ?? plans.add);
    const same = !!plans?.swap && plans.swap.changes.every((c) => this.host.getCode().slice(c.from, c.to) === c.insert);
    this.code.textContent = main?.preview ?? '';
    this.code.hidden = !main;
    this.swapBtn.hidden = !plans?.swap;
    this.swapBtn.disabled = same;
    this.addBtn.hidden = !plans;
    if (plans?.swap) this.swapBtn.textContent = same ? 'These are your chords' : plans.swap.label;
    if (plans) this.addBtn.textContent = plans.add.label;
    this.addBtn.classList.toggle('primary', !plans?.swap);
    this.note.textContent = this.message || main?.note || '';
  }

  private insert(which: 'swap' | 'add') {
    const plan = this.plans()?.[which];
    if (!plan) return;
    this.stop();
    this.host.apply(plan);
    this.mine = false;
    this.slot = null;
    this.done(this.host.isPlaying() ? `Done, listen for it.${UNDO}` : 'Done. Press Play to hear it with the song.', plan.note);
  }

  private moveSong() {
    const from = this.store.inCode?.key;
    if (!from) return;
    const to = this.key;
    const plan = planMove(this.host.getCode(), this.host.getCaret(), from, to);
    this.stop();
    const unmoved = unmovedCall(this.host.getCode());
    if (plan) this.host.apply(plan);
    this.store.refresh(this.host.getCode());
    this.store.settle();
    this.mine = false;
    this.done(
      plan ? `Your song is now in ${keyName(to)}.${UNDO}` : 'Nothing to move: the pitches in your song are computed, not written out.',
      plan && unmoved ? `Except ${unmoved}: its pitches aren't written as note names, so check that it still fits.` : undefined,
    );
  }

  private done(...parts: (string | undefined)[]) {
    this.seen = `${this.host.getCaret()}\u0000${this.host.getCode()}`;
    this.message = parts.filter(Boolean).join(' ');
    this.render();
  }

  // ---- listening

  private stop() {
    this.turn++;
    this.preview?.stop();
    this.preview = null;
  }

  private async playNote(i: number) {
    const step = MODES[this.key.mode].steps[i];
    await this.play(`note(${48 + mod12(this.key.root) + step}).s("triangle").gain(.5).release(.3)`, 1, { cps: 1.5 });
  }

  private async playChord(symbol: string) {
    await this.play(chordBody({ ...this.choice(), chords: [symbol], bars: 1, rhythm: 'held', as: 'names' }), 1, { cps: 0.6 });
  }

  private async playLoop() {
    const c = this.choice();
    const parts = [chordBody(c), ...(c.bass ? [bassBody(c)] : [])];
    const plans = this.plans();
    const cycles = Math.max(1, c.chords.length * c.bars);
    // Half-bar chords can end mid-bar; play on until loop and bar line meet.
    const whole = Number.isInteger(cycles) ? cycles : cycles * 2;
    await this.play(`stack(${parts.join(', ')})`, whole, {
      loop: true,
      quiet: (plans?.swap ?? plans?.add)?.replaces,
      onTick: (loops) => {
        const at = loops < 0 ? -1 : Math.floor(loops / c.bars) % c.chords.length;
        [...this.chips.children].forEach((chip, i) => chip.classList.toggle('now', i === at));
      },
    });
  }

  private async play(code: string, cycles: number, options: { cps?: number; loop?: boolean; quiet?: string[]; onTick?: (loops: number) => void }) {
    this.stop();
    const turn = this.turn;
    this.looping = !!options.loop;
    this.renderLoop();
    const giveUp = () => {
      if (turn !== this.turn) return;
      this.looping = false;
      this.renderLoop();
    };
    const orbit = ORBITS[turn % ORBITS.length];
    let haps: any[];
    try {
      await this.host.startAudio();
      haps = (await this.host.run(code)).orbit(orbit).queryArc(0, cycles);
      await this.host.load(haps).catch(async () => {
        // Better to hear the chords on a plain synth than nothing at all.
        if (turn === this.turn) this.say("That sound isn't loading, so this is a plain synth.");
        haps = haps.map((h) => h.withValue((v: any) => ({ note: v.note, s: v.s === 'sawtooth' ? v.s : 'triangle', gain: 0.35, release: 0.3, orbit })));
      });
    } catch (e) {
      console.warn('chord preview', e);
      this.say("Couldn't play that. Check your connection and try again.");
      return giveUp();
    }
    if (turn !== this.turn) return;
    const playing = this.host.isPlaying();
    const cps = options.loop && playing ? this.host.cps() : options.cps ?? tempoOf(this.host.getCode()) ?? this.host.cps();
    const restore = options.quiet?.length && playing ? this.host.quiet(options.quiet) : null;
    const now = this.host.now();
    this.host.setLevel(orbit, 1);
    this.preview = playEvents(this.host, haps, {
      cycles,
      cps,
      passes: options.loop ? Infinity : 1,
      // Over a playing song, come in on the next bar line.
      startAt: options.loop && playing ? this.host.audioTime() + (Math.ceil(now + 0.05) - now) / cps : undefined,
      onTick: (loops) => {
        options.onTick?.(loops);
        return !options.loop || this.host.isPlaying() === playing;
      },
      onStop: () => {
        restore?.();
        // Cut the notes still ringing, unless it simply played to the end.
        if (turn !== this.turn || options.loop) this.host.setLevel(orbit, 0);
        if (!options.loop) return;
        this.looping = false;
        this.renderLoop();
      },
    });
    if (restore) this.say('Trying it over your song. The parts it would replace are quiet meanwhile.');
  }

  private say(text: string) {
    this.message = text;
    this.note.textContent = text;
  }
}
