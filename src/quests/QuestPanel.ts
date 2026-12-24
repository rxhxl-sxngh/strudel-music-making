import { evaluate, Pattern } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { valueToMidi } from '../pianoroll/pitch';
import { capturePatterns, checkQuest, eventsOf, type LaneResult, type Layers, type Mark } from './check';
import { answerText, applySolution, CPS, findLayer, isQuestCode, questCode, quests, solvedLayers, type Lane, type Quest } from './quests';
import './quests.css';

const STORAGE = 'smm:quests';

export interface QuestHost {
  now(): number;
  isPlaying(): boolean;
  getCode(): string;
  setCode(code: string): void;
  /** Play the code now (also starts playback if stopped). */
  evaluate(): void;
  /** Run the code without starting playback. */
  check(): void;
  /** Play a pattern that isn't in the editor, at a tempo in cycles per second. */
  playPattern(pattern: unknown, cps: number): void;
  /** Put the cursor somewhere in the editor. */
  focusAt(offset: number): void;
  /** Resolves once Strudel's functions are in scope, so targets can be built. */
  ready: Promise<void>;
}

interface Saved {
  active: boolean;
  index: number;
  done: string[];
  /** The player's own song, put aside while quests use the editor. */
  stash: string | null;
  /** The quest song, put aside while the player's own song is back. */
  questCode: string | null;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const button = (cls: string, text: string, onClick: () => void, title?: string) => {
  const b = el('button', cls, text);
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
};

// The song is in C minor, so black keys are spelled as flats.
const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const noteName = (midi: number) => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

// The filter scale runs over the range people hear bass in, spaced logarithmically like pitch.
const HZ: [number, number] = [50, 12000];
const hzPercent = (hz: number) => {
  const p = Math.log(Math.max(hz, HZ[0]) / HZ[0]) / Math.log(HZ[1] / HZ[0]);
  return Math.min(1, p) * 100;
};

/**
 * The Quests tab: the current challenge, its target drawn as a ghost pattern,
 * and a test per part that turns green when the code's events match. The
 * tests run every time the code does.
 */
export class QuestPanel {
  readonly root = el('div', 'quests');
  private state: Saved;
  private results: LaneResult[] | null = null;
  private error = false;
  private hintsShown = 0;
  private answerShown = false;
  private listening = false;
  /** Set when this run is the one that solved the quest, for the celebration. */
  private justPassed = false;
  private captured = new Map<string, any>();
  private targets = new Map<number, Promise<Layers>>();
  private playheads: HTMLElement[] = [];

  constructor(private host: QuestHost) {
    this.state = this.load();
    this.render();
    void this.showTarget();
    const frame = () => {
      this.movePlayheads();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private get quest(): Quest {
    return quests[this.state.index];
  }

  private get passed() {
    return !!this.results?.length && this.results.every((r) => r.pass);
  }

  // ---- hooks for the REPL

  /** Call after other panels have wrapped `.p()`, so the tests see the code's own events. */
  beforeEval = () => {
    this.captured = capturePatterns(Pattern);
  };

  afterEval = async ({ pattern }: { pattern: any }) => {
    this.listening = false;
    this.error = false;
    if (!this.state.active) return;
    const { index } = this.state;
    const { bars } = this.quest;
    const captured = this.captured.size ? this.captured : new Map([['', pattern]]);
    const target = await this.target(index);
    if (index !== this.state.index || !this.state.active) return;
    let actual: Layers;
    try {
      actual = new Map([...captured].map(([id, p]) => [id, eventsOf(p, bars, valueToMidi)]));
    } catch (e) {
      console.warn('quest check could not read the pattern', e);
      return this.onError();
    }
    const wasPassed = this.passed;
    this.results = checkQuest(this.quest, target, actual);
    this.justPassed = this.passed && !wasPassed;
    if (this.passed && !this.state.done.includes(this.quest.id)) this.state.done.push(this.quest.id);
    if (isQuestCode(this.host.getCode())) this.state.questCode = this.host.getCode();
    this.save();
    this.render();
    this.justPassed = false;
  };

  /** The code didn't run, so there is nothing to test. */
  onError = () => {
    if (!this.state.active || this.error) return;
    this.error = true;
    void this.showTarget();
  };

  // ---- targets

  /** The events each layer should make once quest `index` is solved. */
  private target(index: number): Promise<Layers> {
    let t = this.targets.get(index);
    if (!t) {
      t = this.host.ready.then(async () => {
        const layers: Layers = new Map();
        for (const [label, code] of Object.entries(solvedLayers(index))) {
          const { pattern } = await evaluate(code, transpiler);
          layers.set(label, eventsOf(pattern, quests[index].bars, valueToMidi));
        }
        return layers;
      });
      this.targets.set(index, t);
    }
    return t;
  }

  /** Draws the target on its own, before the code has run. */
  private async showTarget() {
    const { index } = this.state;
    this.results = null;
    this.render();
    const target = await this.target(index);
    if (index !== this.state.index || this.results) return;
    this.results = checkQuest(this.quest, target, new Map());
    this.untested = true;
    this.render();
    this.untested = false;
  }
  private untested = false;

  private async hearTarget() {
    if (this.listening) return this.host.evaluate();
    await this.host.ready;
    const code = Object.values(solvedLayers(this.state.index)).join(',\n');
    const { pattern } = await evaluate(`stack(${code})`, transpiler);
    // These events come from code that isn't in the editor, so they must not light it up.
    this.host.playPattern(
      pattern.withContext((c: object) => ({ ...c, locations: [] })),
      CPS,
    );
    this.listening = true;
    this.render();
  }

  // ---- moving between quests

  private setAsideOwnCode() {
    const code = this.host.getCode();
    if (code.trim() && !isQuestCode(code)) this.state.stash = code;
  }

  private open(index: number, code: string) {
    this.setAsideOwnCode();
    this.state = { ...this.state, active: true, index, questCode: code };
    this.hintsShown = 0;
    this.answerShown = false;
    this.listening = false;
    this.error = false;
    this.save();
    this.host.setCode(code);
    void this.showTarget();
    this.root.parentElement?.scrollTo(0, 0);
    this.focusLayer(code);
    // Running it straight away shows the tests failing, which says what is left to do.
    void this.host.ready.then(() => this.host.check());
  }

  private go(index: number) {
    const carryOn = index === this.state.index + 1 && this.passed && isQuestCode(this.host.getCode());
    this.open(index, questCode(index, carryOn ? this.host.getCode() : undefined));
  }

  private focusLayer(code: string) {
    // On a touch screen this would pop up the keyboard over the quest.
    if (matchMedia('(pointer: coarse)').matches) return;
    const layer = findLayer(code, this.quest.layer);
    if (layer) this.host.focusAt(layer.end);
  }

  private leave() {
    const code = this.host.getCode();
    if (isQuestCode(code)) this.state.questCode = code;
    this.state.active = false;
    this.save();
    if (this.state.stash !== null && isQuestCode(code)) {
      this.host.setCode(this.state.stash);
      if (this.host.isPlaying()) this.host.evaluate();
    }
    this.render();
  }

  // ---- state

  private load(): Saved {
    const fresh: Saved = { active: false, index: 0, done: [], stash: null, questCode: null };
    try {
      const saved = { ...fresh, ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') };
      if (!quests[saved.index]) saved.index = 0;
      return saved;
    } catch {
      return fresh;
    }
  }

  private save() {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(this.state));
    } catch {
      // Storage full: progress lasts until the page closes.
    }
  }

  // ---- drawing

  private render() {
    this.playheads = [];
    this.root.replaceChildren(this.stepper(), ...(this.state.active ? this.questView() : this.intro()));
  }

  private stepper() {
    const nav = el('nav', 'quest-steps');
    nav.setAttribute('aria-label', 'Quests');
    let group: HTMLElement | undefined;
    quests.forEach((q, i) => {
      if (q.chapter !== quests[i - 1]?.chapter) {
        group = el('div', 'quest-chapter');
        group.append(el('span', '', q.chapter));
        nav.append(group);
      }
      const done = this.state.done.includes(q.id);
      const step = button('quest-step', done ? '✓' : String(i + 1), () => this.go(i), `${i + 1}. ${q.title}${done ? ' (done)' : ''}`);
      step.setAttribute('aria-label', step.title);
      step.classList.toggle('done', done);
      if (this.state.active && i === this.state.index) step.setAttribute('aria-current', 'step');
      group!.append(step);
    });
    return nav;
  }

  private intro() {
    const box = el('div', 'quest-intro');
    const started = this.state.done.length > 0 || this.state.questCode !== null;
    const actions = el('div', 'quest-actions');
    actions.append(
      button('primary', started ? `Continue with quest ${this.state.index + 1}` : 'Start with one kick', () =>
        this.state.questCode ? this.open(this.state.index, this.state.questCode) : this.go(this.state.index),
      ),
    );
    box.append(
      el('h3', '', 'From one kick drum to a whole song, in twelve small challenges'),
      el(
        'p',
        '',
        'Each quest shows a target pattern. Change the code until your pattern matches it, and the tests turn green. No music background needed: everything is explained as code. Your current song is put aside and comes back when you leave.',
      ),
      actions,
    );
    return [box];
  }

  private questView() {
    const q = this.quest;
    const { index } = this.state;
    const head = el('div', 'quest-head');
    head.append(el('h3', '', `${index + 1}. ${q.title}`));
    const leave = button(
      'small',
      this.state.stash !== null ? 'Back to my song' : 'Leave quests',
      () => this.leave(),
      'Your quest song is kept, so you can continue later',
    );
    head.append(leave);

    const parts: HTMLElement[] = [head, el('p', 'quest-goal', q.goal)];
    const idea = el('p', 'quest-idea');
    idea.append(el('b', '', 'In code terms: '), q.idea);
    parts.push(idea);
    if (this.state.questCode && !isQuestCode(this.host.getCode()) && this.host.getCode()) parts.push(this.awayNotice());
    parts.push(this.ghost(), this.verdict(), this.actions());
    if (this.hintsShown || this.answerShown) parts.push(this.help());
    return parts;
  }

  /** Another song was loaded while a quest was open. */
  private awayNotice() {
    const note = el('p', 'quest-away', 'The editor holds a different song right now. ');
    note.append(button('small', 'Bring back the quest song', () => this.open(this.state.index, this.state.questCode!)));
    return note;
  }

  private ghost() {
    const box = el('div', 'quest-ghost');
    box.classList.toggle('won', this.justPassed);
    if (!this.results) {
      box.append(el('p', 'quest-loading', 'Loading the target…'));
      return box;
    }
    box.append(this.ruler());
    for (const r of this.results) box.append(this.laneRow(r));
    if (this.results.some((r) => r.marks.length)) {
      const legend = el('div', 'quest-legend');
      for (const [cls, text] of [
        ['missing', 'target'],
        ['hit', 'yours, matching'],
        ['extra', 'yours, not in the target'],
      ]) {
        const item = el('span');
        item.append(el('i', `quest-mark ${cls}`), text);
        legend.append(item);
      }
      box.append(legend);
    }
    return box;
  }

  /** Beat numbers for a one-bar target, bar numbers for longer ones. */
  private ruler() {
    const { bars } = this.quest;
    const row = el('div', 'quest-ruler');
    const cells = bars === 1 ? [1, 2, 3, 4].map((b) => `beat ${b}`) : Array.from({ length: bars }, (_, i) => `bar ${i + 1}`);
    for (const c of cells) row.append(el('span', '', bars > 4 ? c.replace('bar ', '') : c));
    return row;
  }

  private laneRow(r: LaneResult) {
    const { lane } = r;
    const row = el('div', `quest-lane role-${lane.layer === 'melody' ? 'lead' : lane.layer}`);
    const status = this.untested ? '○' : r.pass ? '✓' : '✗';
    const name = el('div', 'quest-lane-name');
    const icon = el('span', this.untested ? '' : r.pass ? 'pass' : 'fail', status);
    icon.setAttribute('aria-label', this.untested ? 'not run' : r.pass ? 'passed' : 'failed');
    name.append(icon, lane.name);
    const message = el('div', 'quest-message', this.untested ? '' : r.message);
    message.classList.toggle('fail', !this.untested && !r.pass);
    row.append(name, lane.kind === 'param' ? this.gauge(lane, r) : this.track(lane, r.marks), message);
    return row;
  }

  private track(lane: Lane, marks: Mark[]) {
    const { bars } = this.quest;
    const track = el('div', 'quest-track');
    track.style.setProperty('--cells', String(lane.kind === 'bars' ? bars : bars * 4));
    track.style.setProperty('--bars', String(bars));
    const rowOf = (m: Mark) => (lane.kind === 'notes' && lane.anyOctave ? m.midi! % 12 : m.midi!);
    const rows = lane.kind === 'notes' ? [...new Set(marks.map(rowOf))].sort((a, b) => b - a) : [0];
    const rowHeight = lane.kind === 'notes' ? 12 : 20;
    track.style.height = `${rows.length * rowHeight + 4}px`;
    if (lane.kind === 'notes') {
      rows.forEach((midi, i) => {
        const label = lane.index ? (lane.index[midi] ?? '·') : lane.anyOctave ? NOTE_NAMES[midi] : noteName(midi);
        const tag = el('span', 'quest-row-label', label);
        tag.style.top = `${2 + i * rowHeight}px`;
        track.append(tag);
      });
    }
    for (const m of marks) {
      const mark = el('i', `quest-mark ${m.state}`);
      // Drums have no length worth comparing, so they are drawn as short, equal hits.
      const length = lane.kind === 'hits' ? Math.min(m.end - m.begin, bars > 1 ? 0.2 : 0.1) : Math.min(m.end, bars) - m.begin;
      mark.style.left = `${(m.begin / bars) * 100}%`;
      mark.style.width = `calc(${(length / bars) * 100}% - 2px)`;
      const i = lane.kind === 'notes' ? rows.indexOf(rowOf(m)) : 0;
      mark.style.top = `${2 + i * rowHeight + 1}px`;
      mark.style.height = `${rowHeight - 2}px`;
      track.append(mark);
    }
    const head = el('div', 'quest-playhead');
    head.hidden = true;
    this.playheads.push(head);
    track.append(head);
    return track;
  }

  /** A control's value on a scale, with the accepted range marked. */
  private gauge(lane: Extract<Lane, { kind: 'param' }>, r: LaneResult) {
    const track = el('div', 'quest-track quest-gauge');
    const band = el('i', `quest-mark ${r.pass && !this.untested ? 'hit' : 'missing'}`);
    band.style.left = `${hzPercent(lane.min)}%`;
    band.style.width = `${hzPercent(lane.max) - hzPercent(lane.min)}%`;
    track.append(band);
    for (const v of this.untested ? [] : (r.values ?? [])) {
      const pin = el('i', 'quest-pin');
      pin.style.left = `${hzPercent(v)}%`;
      track.append(pin);
    }
    for (const hz of [100, 1000, 10000]) {
      const tag = el('span', 'quest-hz', hz >= 1000 ? `${hz / 1000}k` : String(hz));
      tag.style.left = `${hzPercent(hz)}%`;
      track.append(tag);
    }
    return track;
  }

  private verdict() {
    const last = this.state.index === quests.length - 1;
    const line = el('p', 'quest-verdict');
    line.setAttribute('role', 'status');
    if (this.error) {
      line.classList.add('fail');
      line.textContent = 'The code has an error, so the tests did not run. The message is at the bottom left of the page.';
    } else if (this.listening) {
      line.textContent = 'You are hearing the target. Ctrl+Enter goes back to your version.';
    } else if (this.untested || !this.results) {
      line.textContent = 'Edit the code, then press Ctrl+Enter to hear it and run the tests.';
    } else if (this.passed) {
      line.classList.add('pass');
      line.append(el('b', '', last ? 'You made a song. ' : 'All tests pass. '), this.quest.won);
      if (last) line.append(' It is yours to keep changing: Share copies a link to it, and Takes has every version you ran.');
    } else {
      const ok = this.results.filter((r) => r.pass).length;
      line.textContent = `${ok} of ${this.results.length} ${this.results.length === 1 ? 'test' : 'tests'} passing. Edit the code and press Ctrl+Enter to run again.`;
    }
    return line;
  }

  private actions() {
    const q = this.quest;
    const { index } = this.state;
    const bar = el('div', 'quest-actions');
    if (this.passed && !this.untested && index + 1 < quests.length) {
      bar.append(button('primary small', `Next: ${quests[index + 1].title} →`, () => this.go(index + 1)));
    }
    bar.append(
      button(
        'small',
        this.listening ? '↩ Hear mine' : '♪ Hear the target',
        () => void this.hearTarget(),
        this.listening ? 'Play the code in the editor' : 'Play the song as it sounds once this quest is solved',
      ),
    );
    if (!this.passed || this.untested) {
      if (this.hintsShown < q.hints.length) {
        const label = `Hint (${q.hints.length - this.hintsShown} left)`;
        bar.append(button('small quest-hint', label, () => this.reveal(() => this.hintsShown++)));
      } else if (!this.answerShown) {
        bar.append(button('small quest-hint', 'Show the answer', () => this.reveal(() => (this.answerShown = true))));
      }
    }
    bar.append(button('small', 'Start over', () => this.go(index), 'Reset the code to how this quest began'));
    return bar;
  }

  private reveal(change: () => void) {
    change();
    this.render();
    // Drawing replaces the button that was pressed, so hand the focus to its successor.
    this.root.querySelector<HTMLElement>('.quest-hint')?.focus();
    this.root.querySelector('.quest-help')?.scrollIntoView({ block: 'nearest' });
  }

  private help() {
    const box = el('div', 'quest-help');
    if (this.hintsShown) {
      const list = el('ol');
      for (const h of this.quest.hints.slice(0, this.hintsShown)) list.append(el('li', '', h));
      box.append(list);
    }
    if (this.answerShown) {
      box.append(
        el('pre', '', answerText(this.state.index)),
        button('small', 'Put it in my code', () => {
          this.host.setCode(applySolution(this.host.getCode(), this.state.index));
          this.host.evaluate();
        }),
      );
    }
    return box;
  }

  private movePlayheads() {
    if (!this.playheads.length || !this.root.isConnected) return;
    const playing = this.host.isPlaying();
    const { bars } = this.quest;
    const now = playing ? Math.max(0, this.host.now()) % bars : 0;
    for (const p of this.playheads) {
      p.hidden = !playing;
      p.style.left = `${(now / bars) * 100}%`;
    }
  }
}
