import { announce } from '../access/announce';
import type { cardFor } from '../concepts/cards.ts';
import { evaluate, Pattern } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { valueToMidi } from '../pianoroll/pitch';
import { barsToHear, capturePatterns, checkQuest, eventsOf, type LaneResult, type Layers, type Mark } from './check';
import { roleFromName } from '../songmap/roles';
import { answerText, applySolution, cpsOf, findLayer, isQuestCode, ownCode, questCode, quests, setOf, sets, solvedLayers, type Lane, type Quest, type QuestSet } from './quests';
import { isStarterCode } from '../starters/starters';
import { phoneLayout, pressPlay } from '../touch';
import './quests.css';

const STORAGE = 'smm:quests';

export interface QuestHost {
  now(): number;
  isPlaying(): boolean;
  getCode(): string;
  /** Change the song that is in the editor. */
  setCode(code: string): void;
  /** Put a different song in the editor. The old one is kept among the earlier songs. */
  openSong(code: string): void;
  /** Keep code among the earlier songs. */
  keep(code: string | null): void;
  /** Untouched examples and starters. */
  isKnownCode(code: string): boolean;
  stop(): void;
  /** Play the code now (also starts playback if stopped). */
  evaluate(): void;
  /** Run the code without starting playback. */
  check(): void;
  /** Play a pattern that isn't in the editor, at a tempo in cycles per second. */
  playPattern(pattern: unknown, cps: number): void;
  /** Put the cursor somewhere in the editor. */
  focusAt(offset: number): void;
  /** A quest was opened or left, so the panel may belong somewhere else on the page. */
  onOpenChange(): void;
  /** The quest song became the player's own song. */
  onMadeMine(): void;
  /** The next step for the player's own song, shown whenever no quest is open. */
  guide: HTMLElement;
  /** Resolves once Strudel's functions are in scope, so targets can be built. */
  ready: Promise<void>;
}

interface Saved {
  active: boolean;
  /** A quest is open, but another feature has put a different song in the editor. */
  away: boolean;
  /** That song came from a share link, so it isn't the player's own. */
  shared: boolean;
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
let cardText: typeof cardFor | undefined;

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
  private stepsOpen = false;
  private ideaOpen = false;
  private captured = new Map<string, any>();
  private targets = new Map<number, Promise<Layers>>();
  private playheads: HTMLElement[] = [];

  constructor(private host: QuestHost) {
    this.state = this.load();
    this.render();
    // The cards are a good part of the page's text, and few visits open with a quest.
    void import('../concepts/cards.ts').then(
      (m) => {
        cardText = m.cardFor;
        if (this.inQuest) this.render();
      },
      (e) => console.warn('the explanations failed to load', e),
    );
    void this.showTarget().then(() => this.recheck());
    phoneLayout?.addEventListener('change', () => this.render());
    const frame = () => {
      this.movePlayheads();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private get quest(): Quest {
    return quests[this.state.index];
  }

  private get set(): QuestSet {
    return setOf(this.state.index);
  }

  private isDone = (q: Quest) => this.state.done.includes(q.id);

  /** The quest to go on with: the open one or, once its set is complete, the first one left in the next set. */
  private get upNext(): number {
    const { index } = this.state;
    if (!this.set.quests.every(this.isDone)) return index;
    const next = quests.findIndex((q, i) => i > this.set.last && !this.isDone(q));
    return next < 0 ? index : next;
  }

  private get passed() {
    return !!this.results?.length && this.results.every((r) => r.pass);
  }

  /** A quest is open and its song is in the editor. */
  get isOpen() {
    return this.inQuest;
  }

  get progress() {
    const next = this.upNext;
    const set = setOf(next);
    return {
      done: quests.filter(this.isDone).length,
      total: quests.length,
      next: next + 1,
      /** Every set before the next quest's is complete, and that one hasn't been touched. */
      newSet: set.first > 0 && !set.quests.some(this.isDone),
    };
  }

  /** The short form for phones, where it shares the screen with the code: the quest list and the explanation fold away. */
  private get isCompact() {
    return this.inQuest && !!phoneLayout?.matches;
  }

  /** Open the quest the player is on, and let them hear where it starts. */
  start() {
    if (this.inQuest) return;
    this.resume();
    const code = this.host.getCode();
    void this.host.ready.then(() => {
      if (this.inQuest && this.host.getCode() === code) this.host.evaluate();
    });
  }

  private resume() {
    const next = this.upNext;
    if (this.state.questCode && next === this.state.index) this.open(next, this.state.questCode);
    else this.go(next);
  }

  // ---- hooks for the REPL

  /** Call after other panels have wrapped `.p()`, so the tests see the code's own events. */
  beforeEval = () => {
    this.captured = capturePatterns(Pattern);
  };

  afterEval = async ({ pattern }: { pattern: any }) => {
    this.listening = false;
    this.error = false;
    // Some other song's events say nothing about this quest.
    if (!this.inQuest) return;
    const { index } = this.state;
    const bars = barsToHear(this.quest);
    const captured = this.captured.size ? this.captured : new Map([['', pattern]]);
    const target = await this.target(index);
    if (index !== this.state.index || !this.inQuest) return;
    let actual: Layers;
    try {
      actual = new Map([...captured].map(([id, p]) => [id, eventsOf(p, bars, valueToMidi)]));
    } catch (e) {
      console.warn('quest check could not read the pattern', e);
      return this.onError();
    }
    const wasPassed = this.passed;
    this.untested = false;
    this.results = checkQuest(this.quest, target, actual);
    this.justPassed = this.passed && !wasPassed;
    if (this.passed && !this.state.done.includes(this.quest.id)) this.state.done.push(this.quest.id);
    this.state.questCode = this.host.getCode();
    this.save();
    this.render();
    this.justPassed = false;
    this.sayResults();
  };

  /** The code didn't run, so there is nothing to test. */
  onError = () => {
    if (!this.inQuest || this.error) return;
    this.error = true;
    void this.showTarget();
    announce('quest', 'The tests did not run.');
  };

  onToggle(started: boolean) {
    if (started || !this.listening) return;
    this.listening = false;
    this.render();
  }

  /**
   * Another song took the editor's place. An older version of the quest song
   * (from Takes, say) is still the quest; somebody else's shared one is not.
   */
  songReplaced(shared: boolean) {
    // What comes first in the tab depends on the song.
    if (!this.state.active) return this.render();
    this.state.shared = shared;
    this.state.away = shared || !isQuestCode(this.host.getCode(), this.state.index);
    this.error = false;
    this.save();
    this.host.onOpenChange();
    void this.showTarget();
  }

  /**
   * After a reload: test the code again, so a solved quest still offers the next step.
   * Only code that has already run here; code typed since then waits for Play.
   */
  private recheck() {
    if (this.inQuest && this.untested && !this.error && this.host.getCode() === this.state.questCode) this.host.check();
  }

  private get inQuest() {
    return this.state.active && !this.state.away;
  }

  // ---- targets

  /** The events each layer should make once quest `index` is solved. */
  private target(index: number): Promise<Layers> {
    let t = this.targets.get(index);
    if (!t) {
      t = this.host.ready.then(async () => {
        const layers: Layers = new Map();
        for (const [label, code] of Object.entries(solvedLayers(index))) {
          const { pattern } = await evaluate(code, transpiler);
          layers.set(label, eventsOf(pattern, barsToHear(quests[index]), valueToMidi));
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
  }
  /** The results shown are only the target, not a run of the player's code. */
  private untested = true;

  private async hearTarget() {
    if (this.listening) return this.state.away ? this.host.stop() : this.host.evaluate();
    await this.host.ready;
    const code = Object.values(solvedLayers(this.state.index)).join(',\n');
    const { pattern } = await evaluate(`stack(${code})`, transpiler);
    // These events come from code that isn't in the editor, so they must not light it up.
    this.host.playPattern(
      pattern.withContext((c: object) => ({ ...c, locations: [] })),
      cpsOf(this.set),
    );
    this.listening = true;
    this.render();
  }

  // ---- moving between quests

  private setAsideOwnCode() {
    if (this.inQuest) return;
    const code = this.host.getCode();
    if (!code.trim() || code === this.state.questCode) return;
    // Trying an example or opening somebody's link in between must not take the place of the player's own song.
    if (this.state.active && this.state.stash !== null && (this.state.shared || this.host.isKnownCode(code))) return;
    this.state.stash = code;
  }

  private open(index: number, code: string) {
    this.setAsideOwnCode();
    if (this.inQuest) this.host.setCode(code);
    else this.host.openSong(code);
    this.state = { ...this.state, active: true, away: false, index, questCode: code };
    this.hintsShown = 0;
    this.answerShown = false;
    this.stepsOpen = false;
    this.setShown = null;
    this.listening = false;
    this.error = false;
    this.save();
    void this.showTarget();
    this.host.onOpenChange();
    this.root.parentElement?.scrollTo(0, 0);
    this.focusLayer(code);
    // Running it straight away shows the tests failing, which says what is left to do.
    void this.host.ready.then(() => {
      if (this.inQuest && this.host.getCode() === code) this.host.check();
    });
  }

  private go(index: number) {
    // Each set has a song of its own, so there is nothing to carry from one to the other.
    const carryOn = index === this.state.index + 1 && index <= this.set.last && this.passed && this.inQuest;
    // Starting over or jumping to another quest drops what was built, so keep it.
    const built = this.inQuest ? this.host.getCode() : this.state.questCode;
    if (!carryOn && built !== questCode(this.state.index)) this.host.keep(built);
    this.open(index, questCode(index, carryOn ? this.host.getCode() : undefined));
  }

  private focusLayer(code: string) {
    const layer = findLayer(code, this.quest.layer);
    if (layer) this.host.focusAt(layer.end);
  }

  private leave() {
    const { away, stash } = this.state;
    if (!away) this.state.questCode = this.host.getCode();
    this.state.active = false;
    this.state.stash = null;
    this.save();
    if (stash !== null) {
      this.host.openSong(stash);
      if (this.host.isPlaying()) this.host.evaluate();
    }
    this.stepsOpen = false;
    this.render();
    this.host.onOpenChange();
  }

  /** Carry on with the finished quest song as a song of the player's own. */
  private makeMine() {
    const { active, away, stash, questCode: kept } = this.state;
    const inEditor = active && !away;
    const code = inEditor ? this.host.getCode() : kept;
    if (!code) return;
    // The song that was waiting behind the quests moves to the earlier songs.
    if (active && stash !== null) this.host.keep(stash);
    this.state = { ...this.state, active: false, away: false, stash: null, questCode: code };
    this.save();
    if (inEditor) this.host.setCode(ownCode(code));
    else this.host.openSong(ownCode(code));
    this.stepsOpen = false;
    this.render();
    this.host.onOpenChange();
    this.host.onMadeMine();
  }

  // ---- state

  private load(): Saved {
    const fresh: Saved = { active: false, away: false, shared: false, index: 0, done: [], stash: null, questCode: null };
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
    this.root.classList.toggle('compact', this.isCompact);
    const quests = [...(this.isCompact ? [] : [this.stepper()]), ...(this.state.active ? this.questView() : this.intro())];
    const { guide } = this.host;
    // Everything is drawn anew, so hand the focus to the button's successor, or else to what to do next.
    const active = document.activeElement as HTMLElement | null;
    const focused = active && this.root.contains(active) && !guide.contains(active) ? active : null;
    const same = focused && ((b: Element) => b.className === focused.className && b.textContent === focused.textContent);
    // Moving the guide would drop the focus inside it, so it only leaves the page when it has to.
    if (this.inQuest) this.root.replaceChildren(...quests);
    else if (this.isNewcomer) this.root.replaceChildren(...quests, guide);
    else this.root.replaceChildren(guide, ...quests);
    if (!same) return;
    const next = [...this.root.querySelectorAll<HTMLElement>('button, summary')].find(same) ?? this.root.querySelector<HTMLElement>('.quest-actions button');
    next?.focus({ preventScroll: true });
  }

  /** Nothing tried and nothing of their own yet: the quests are the better place to start. */
  private get isNewcomer() {
    const code = this.host.getCode();
    return !this.state.active && !this.state.done.length && !this.state.questCode && this.host.isKnownCode(code) && !isStarterCode(code);
  }

  /** The set whose steps are listed, when it isn't the one the player is in. */
  private setShown: QuestSet | null = null;

  private stepper() {
    const nav = el('nav', 'quest-steps');
    nav.setAttribute('aria-label', 'Quests');
    let group: HTMLElement | undefined;
    const shown = this.setShown ?? setOf(this.upNext);
    shown.quests.forEach((q, n) => {
      const i = shown.first + n;
      if (q.chapter !== shown.quests[n - 1]?.chapter) {
        group = el('div', 'quest-chapter');
        group.append(el('span', '', q.chapter));
        nav.append(group);
      }
      const done = this.isDone(q);
      const step = button('quest-step', done ? '✓' : String(i + 1), () => this.go(i), `${i + 1}. ${q.title}${done ? ' (done)' : ''}`);
      step.setAttribute('aria-label', step.title);
      step.classList.toggle('done', done);
      if (this.state.active && i === this.state.index) step.setAttribute('aria-current', 'step');
      group!.append(step);
    });
    for (const other of sets.filter((s) => s !== shown)) {
      const more = button('small quest-set', `Quests ${other.first + 1} to ${other.last + 1}`, () => {
        this.setShown = other;
        this.render();
        this.root.querySelector<HTMLElement>('.quest-set')?.focus();
      });
      more.dataset.test = 'quests-other-set';
      nav.append(more);
    }
    return nav;
  }

  private intro() {
    const box = el('div', 'quest-intro');
    const started = this.state.done.length > 0 || this.state.questCode !== null;
    const actions = el('div', 'quest-actions');
    const all = quests.every(this.isDone);
    const { newSet, next } = this.progress;
    const start = button(
      this.isNewcomer ? 'primary' : 'small',
      all ? 'Open the quests again' : newSet ? `Start quest ${next}` : started ? `Continue with quest ${next}` : 'Start with one kick',
      () => this.start(),
    );
    start.dataset.test = 'quests-start';
    actions.append(start);
    if ((all || newSet) && this.state.questCode && isQuestCode(this.state.questCode, this.state.index) && this.set.quests.every(this.isDone)) actions.append(button('small', 'Build on the quest song', () => this.makeMine(), 'Open a copy of it as your own song'));
    if (all) {
      box.append(el('h3', '', 'All the quests are done'), actions);
      return [box];
    }
    if (newSet) {
      box.append(
        el('h3', '', 'Twelve more: make a loop feel alive'),
        el('p', '', 'You can build a song. These take a new, stiff beat and loosen it up with what code is good at: rules that change a few bars, dice, delayed copies, and a build that ends in a drop.'),
        actions,
      );
      return [box];
    }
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

  /** The cards' own words for what this quest brings in, and links to what earlier quests explained. */
  private explain(): HTMLElement[] {
    if (!cardText) return [];
    const link = (name: string) => {
      const b = button('quest-card', name, () => {}, 'See it drawn, before and after');
      b.dataset.card = name;
      return b;
    };
    if (this.passed && !this.untested) {
      // By now the news is what the player made, and it should be in view.
      const p = el('p', '', 'You used: ');
      p.append(...this.quest.cards.map(link));
      return [p];
    }
    const known = new Set(quests.slice(0, this.state.index).flatMap((q) => q.cards));
    const fresh = this.quest.cards.filter((c) => !known.has(c));
    const out = fresh.map((name) => {
      const { analogy, text } = cardText!(name)!;
      const p = el('p');
      p.append(link(name), el('code', '', analogy), el('br'), text);
      return p;
    });
    const old = this.quest.cards.filter((c) => known.has(c));
    if (old.length) {
      const p = el('p', '', 'You know this one already: ');
      if (old.length > 1) p.textContent = 'You know these already: ';
      p.append(...old.map(link));
      out.push(p);
    }
    return out;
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
    leave.dataset.test = 'quests-leave';
    const parts: HTMLElement[] = [head];
    if (this.isCompact) {
      const toggle = button('small quest-toggle', `${index + 1} of ${this.set.last + 1} ${this.stepsOpen ? '▴' : '▾'}`, () => {
        this.stepsOpen = !this.stepsOpen;
        this.render();
        this.root.querySelector<HTMLElement>('.quest-toggle')?.focus();
      });
      toggle.setAttribute('aria-expanded', String(this.stepsOpen));
      toggle.setAttribute('aria-label', `Quest ${index + 1} of ${this.set.last + 1}. All quests`);
      head.append(toggle);
      if (this.stepsOpen) {
        const all = el('div', 'quest-all');
        all.append(this.stepper(), leave);
        parts.push(all);
      }
      const idea = el('details', 'quest-idea');
      idea.open = this.ideaOpen;
      idea.addEventListener('toggle', () => (this.ideaOpen = idea.open));
      idea.append(el('summary', '', 'What is this in code terms?'), ...this.explain());
      parts.push(el('p', 'quest-goal', q.goal), idea);
    } else {
      head.append(leave);
      const idea = el('div', 'quest-idea');
      idea.append(...this.explain());
      parts.push(el('p', 'quest-goal', q.goal), idea);
    }
    if (this.state.away) parts.push(this.awayNotice());
    parts.push(this.ghost(), this.verdict(), this.actions());
    if (!this.state.away && (this.hintsShown || this.answerShown)) parts.push(this.help());
    return parts;
  }

  /** Another song was loaded while a quest was open. */
  private awayNotice() {
    const note = el('p', 'quest-away', 'The editor holds a different song right now. ');
    note.append(button('small', 'Bring back the quest song', () => this.open(this.state.index, this.state.questCode ?? questCode(this.state.index))));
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
    row.setAttribute('aria-hidden', 'true');
    const cells = bars === 1 ? [1, 2, 3, 4].map((b) => `beat ${b}`) : Array.from({ length: bars }, (_, i) => `bar ${i + 1}`);
    for (const c of cells) row.append(el('span', '', bars > 4 ? c.replace('bar ', '') : c));
    return row;
  }

  private laneRow(r: LaneResult) {
    const { lane } = r;
    const row = el('div', `quest-lane role-${roleFromName(lane.layer) ?? 'lead'}`);
    const status = this.untested ? '○' : r.pass ? '✓' : '✗';
    const name = el('div', 'quest-lane-name');
    const icon = el('span', this.untested ? '' : r.pass ? 'pass' : 'fail', status);
    icon.setAttribute('role', 'img');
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
    // A picture of what the message beside it says.
    track.setAttribute('aria-hidden', 'true');
    track.style.setProperty('--cells', String(lane.kind === 'bars' ? bars : bars * 4));
    track.style.setProperty('--bars', String(bars));
    const rowOf = (m: Mark) => (lane.kind === 'notes' && lane.anyOctave ? m.midi! % 12 : m.midi!);
    const rows = lane.kind === 'notes' ? [...new Set(marks.map(rowOf))].sort((a, b) => b - a) : [0];
    // Loudness, odds and climbing controls are read off the height, so they get more of it.
    const rowHeight = lane.kind === 'notes' ? 12 : lane.kind === 'ramp' ? 56 : marks.some((m) => m.level !== undefined) ? 34 : 20;
    track.style.height = `${rows.length * rowHeight + 4}px`;
    const names = this.set.noteNames;
    if (lane.kind === 'hits' && lane.free !== undefined) {
      const free = el('i', 'quest-free', 'up to you');
      free.style.left = `${(lane.free / bars) * 100}%`;
      free.style.width = `${100 / bars}%`;
      track.append(free);
    }
    if (lane.kind === 'ramp') {
      for (const hz of [100, 1000, 10000]) {
        const tag = el('span', 'quest-row-label', hz >= 1000 ? `${hz / 1000}k` : String(hz));
        tag.style.top = `${2 + (1 - hzPercent(hz) / 100) * (rowHeight - 12)}px`;
        track.append(tag);
      }
    }
    if (lane.kind === 'notes') {
      rows.forEach((midi, i) => {
        const label = lane.index ? (lane.index[midi] ?? '·') : lane.anyOctave ? names[midi] : names[midi % 12] + (Math.floor(midi / 12) - 1);
        const tag = el('span', 'quest-row-label', label);
        tag.style.top = `${2 + i * rowHeight}px`;
        track.append(tag);
      });
    }
    for (const m of marks) {
      const mark = el('i', `quest-mark ${m.state}`);
      // Drums have no length worth comparing, so they are drawn as short, equal hits.
      const length = lane.kind === 'hits' || (lane.kind === 'differs' && m.state !== 'missing') ? Math.min(m.end - m.begin, bars > 1 ? 0.2 : 0.1) : Math.min(m.end, bars) - m.begin;
      mark.style.left = `${(m.begin / bars) * 100}%`;
      mark.style.width = `calc(${(length / bars) * 100}% - 2px)`;
      const i = lane.kind === 'notes' ? rows.indexOf(rowOf(m)) : 0;
      const height = lane.kind === 'ramp' ? 6 : Math.max(3, (rowHeight - 2) * (m.level ?? 1));
      const down = lane.kind === 'ramp' ? (1 - hzPercent(m.value!) / 100) * (rowHeight - height) : rowHeight - 1 - height;
      mark.style.top = `${2 + i * rowHeight + down}px`;
      mark.style.height = `${height}px`;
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
    track.setAttribute('aria-hidden', 'true');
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

  /** The tests turn green in silence; say so, and what is wrong with the ones that don't. */
  private sayResults() {
    const failing = this.results!.filter((r) => !r.pass).map((r) => `${r.lane.name}: ${r.message}.`);
    const verdict = this.root.querySelector('.quest-verdict')?.textContent ?? '';
    announce('quest', [`Quest ${this.state.index + 1}.`, ...failing, verdict].join(' '));
  }

  private verdict() {
    const last = this.state.index === this.set.last;
    const line = el('p', 'quest-verdict');
    if (this.error) {
      line.classList.add('fail');
      line.textContent = 'The code has an error, so the tests did not run. The message is at the bottom left of the page.';
    } else if (this.listening) {
      line.textContent = this.state.away ? 'You are hearing the target.' : `You are hearing the target. To go back to your version, ${pressPlay}.`;
    } else if (this.state.away) {
      line.textContent = 'The tests run again once the quest song is back in the editor.';
    } else if (this.untested || !this.results) {
      line.textContent = `Edit the code, then ${pressPlay} to hear it and run the tests.`;
    } else if (this.passed) {
      line.classList.add('pass');
      line.append(el('b', '', last ? `${this.set.wonBefore} ` : 'All tests pass. '), this.quest.won);
      if (last) line.append(` ${this.set.wonAfter}`);
    } else {
      const ok = this.results.filter((r) => r.pass).length;
      line.textContent = `${ok} of ${this.results.length} ${this.results.length === 1 ? 'test' : 'tests'} passing. Edit the code and ${pressPlay} to test it again.`;
    }
    return line;
  }

  private actions() {
    const q = this.quest;
    const { index } = this.state;
    const bar = el('div', 'quest-actions');
    const next = quests[index + 1];
    const setDone = index === this.set.last;
    if (this.passed && !this.untested && next && !setDone) {
      bar.append(button('primary small', `Next: ${next.title} →`, () => this.go(index + 1)));
    }
    if (this.passed && !this.untested && setDone) {
      const mine = button('primary small', 'Make it my own song →', () => this.makeMine(), 'Leave the quests and carry on with this song');
      mine.dataset.test = 'quests-make-mine';
      bar.append(mine);
      if (next) {
        const more = button('small', `Quest ${index + 2}: ${next.title}`, () => this.go(index + 1), 'Starts a new song. This one is kept under New song, Earlier songs');
        more.dataset.test = 'quests-next-set';
        bar.append(more);
      }
    }
    bar.append(
      button(
        'small',
        !this.listening ? '♪ Hear the target' : this.state.away ? '■ Stop' : '↩ Hear mine',
        () => void this.hearTarget(),
        this.listening ? (this.state.away ? 'Stop the target' : 'Play the code in the editor') : 'Play the song as it sounds once this quest is solved',
      ),
    );
    if (this.state.away) return bar;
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
