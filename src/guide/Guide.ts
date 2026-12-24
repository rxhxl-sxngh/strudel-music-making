import './guide.css';
import type { KeyStore } from '../key';
import type { Plan } from '../sounds/insert';
import { el } from '../share/popover';
import { readCode, type Reading } from './read';
import { finish, STAGES, stepsFor, type Action, type Step, type Tab } from './steps';

/**
 * The next step for the song in the editor: one suggestion at a time, picked
 * by reading the code, with a reason and ways to do it. It follows the code,
 * so doing the thing any other way counts just the same, and every suggestion
 * can be waved off.
 */

const STORAGE = 'smm:guide';

export interface GuideHost {
  getCode(): string;
  /** Apply the plan's edits as one undoable step, and play them if the song is playing. */
  apply(plan: Plan): void;
  openTab(tab: Tab): void;
  /** Open the timeline, where parts are switched on and off by section. */
  openTimeline(): void;
  /** Select a stretch of code and bring it into view. */
  show(from: number, to: number): void;
  newSong(): void;
  share(): void;
  record(): void;
  /** There is a suggestion nobody has seen yet. */
  onNews(news: boolean): void;
}

interface Saved {
  /** Suggestions waved off for this song. */
  skipped: string[];
  /** The song those belong to, as it was last read. */
  code: string;
}

/** How much two versions have in common, 0 to 1, going by their lines. */
function likeness(a: string, b: string): number {
  const lines = (s: string) => new Set(s.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//')));
  const [x, y] = [lines(a), lines(b)];
  const shared = [...x].filter((l) => y.has(l)).length;
  return shared / Math.max(1, Math.min(x.size, y.size));
}

export class Guide {
  readonly root = el('section', 'guide');
  private saved: Saved = { skipped: [], code: '' };
  private steps: Step[] = [];
  private reading: Reading | null = null;
  /** The suggestion picked from "Or", when it isn't the first. */
  private picked: string | null = null;
  /** The suggestion last on show, to notice when it gets done. */
  private current: Step | null = null;
  private seen: string | null = null;
  private won = '';
  private drawn = '';
  private lastInput = '';
  /** False while the editor holds a quest or somebody else's song. */
  private active = true;

  constructor(private host: GuideHost, private key: KeyStore) {
    this.root.setAttribute('aria-label', 'Next step for your song');
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE) ?? 'null');
      if (Array.isArray(saved?.skipped) && typeof saved.code === 'string') this.saved = saved;
    } catch {
      // start fresh
    }
    setInterval(() => this.refresh(), 400);
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.forget();
    this.refresh();
  }

  /** A different song was opened. */
  songReplaced() {
    this.forget();
    this.refresh();
  }

  private forget() {
    this.current = null;
    this.picked = null;
    this.won = '';
    this.lastInput = '';
  }

  private refresh() {
    if (!this.active) return this.host.onNews(false);
    const code = this.host.getCode();
    const input = `${this.key.key.root}${this.key.key.mode}\0${code}`;
    if (input !== this.lastInput) {
      this.lastInput = input;
      // Halfway through typing the code doesn't parse; the last reading stays until it does.
      const reading = readCode(code);
      if (reading) this.update(reading);
    }
    if (this.root.isConnected && this.root.offsetParent) this.seen = this.current?.id ?? null;
    this.host.onNews(!!this.current && this.current.id !== 'finish' && this.seen !== this.current.id);
  }

  private update(reading: Reading) {
    this.reading = reading;
    // An edited song keeps what was waved off; a different one starts over.
    if (this.saved.skipped.length && likeness(this.saved.code, reading.code) < 0.5) this.saved.skipped = [];
    this.saved.code = reading.code;
    if (this.saved.skipped.length) this.save();

    this.steps = stepsFor(reading, { key: this.key.key });
    const before = this.current;
    if (before && before.id !== 'finish' && !this.steps.some((s) => s.id === before.id)) this.won = before.won;
    this.draw();
  }

  private save() {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(this.saved));
    } catch {
      // Storage full: skips last until the page closes.
    }
  }

  private open() {
    return this.steps.filter((s) => !this.saved.skipped.includes(s.id));
  }

  private skip(step: Step) {
    this.saved.skipped.push(step.id);
    this.save();
    this.won = '';
    this.picked = null;
    this.draw();
    this.root.querySelector<HTMLElement>('.guide-card h3')?.focus();
  }

  private run(action: Action) {
    // An edit counts from the code as it is now, not as it was when the button was drawn.
    if (action.kind === 'edit' || action.kind === 'show') {
      const now = readCode(this.host.getCode());
      if (!now) return;
      if (now.code !== this.reading?.code) {
        const id = this.current?.id;
        this.update(now);
        const again = this.current?.id === id && this.current?.actions.find((a) => a.kind === action.kind && a.label === action.label);
        if (!again) return;
        action = again;
      }
    }
    switch (action.kind) {
      case 'open':
        return this.host.openTab(action.tab);
      case 'timeline':
        return this.host.openTimeline();
      case 'show':
        return this.host.show(action.from, action.to);
      case 'edit':
        this.host.apply(action.plan);
        this.refresh();
        return;
      case 'share':
        return this.host.share();
      case 'record':
        return this.host.record();
      case 'new':
        return this.host.newSong();
    }
  }

  // ---- drawing

  private draw() {
    if (!this.reading) return;
    const open = this.open();
    const step = open.find((s) => s.id === this.picked) ?? open[0] ?? finish(this.reading);
    this.current = step;
    const others = open.filter((s) => s !== step).slice(0, 2);
    const skipped = this.steps.filter((s) => this.saved.skipped.includes(s.id));
    // Redrawing would drop the focus and restart the screen reader, so only do it when something changed.
    const look = JSON.stringify([step, others.map((s) => s.id), skipped.length, this.won, open.map((s) => s.stage)]);
    if (look === this.drawn) return;
    this.drawn = look;
    const hadFocus = this.root.contains(document.activeElement);

    const parts: HTMLElement[] = [this.road(open, step)];
    const news = el('p', 'guide-won', this.won && `✓ ${this.won}`);
    news.setAttribute('role', 'status');
    parts.push(news, this.card(step));
    if (others.length) {
      const row = el('div', 'guide-others');
      row.append(el('span', '', 'Or:'));
      for (const s of others) {
        const b = el('button', 'small', s.title);
        b.dataset.step = s.id;
        b.addEventListener('click', () => {
          this.picked = s.id;
          this.won = '';
          this.draw();
        });
        row.append(b);
      }
      parts.push(row);
    }
    if (skipped.length) {
      const back = el('button', 'small guide-back', `Show ${skipped.length} skipped ${skipped.length === 1 ? 'step' : 'steps'} again`);
      back.addEventListener('click', () => {
        this.saved.skipped = [];
        this.save();
        this.draw();
      });
      parts.push(back);
    }
    this.root.replaceChildren(...parts);
    if (hadFocus) this.root.querySelector<HTMLElement>('.guide-card h3')?.focus({ preventScroll: true });
  }

  /** The stages of a song, ticked off as far as the code has them. */
  private road(open: Step[], step: Step) {
    const nav = el('ol', 'guide-road');
    nav.setAttribute('aria-label', 'From loop to song');
    for (const stage of STAGES) {
      const here = stage.id === step.stage;
      const done = !here && stage.id !== 'done' && !open.some((s) => s.stage === stage.id);
      const item = el('li', done ? 'done' : '', `${done ? '✓ ' : ''}${stage.name}`);
      item.title = stage.about;
      if (here) item.setAttribute('aria-current', 'step');
      nav.append(item);
    }
    return nav;
  }

  private card(step: Step) {
    const card = el('div', 'guide-card');
    card.dataset.step = step.id;
    const title = el('h3', '', step.title);
    title.tabIndex = -1;
    const why = el('p', 'guide-why');
    why.append(el('b', '', 'Why: '), step.why);
    for (const name of step.cards ?? []) {
      const link = el('button', 'guide-fn', name);
      link.dataset.card = name;
      link.title = `What ${name} does`;
      why.append(' ', link);
    }
    card.append(title, el('p', 'guide-see', step.see), why);

    const edits = step.actions.filter((a) => a.kind === 'edit');
    const rest = step.actions.filter((a) => a.kind !== 'edit');
    for (const a of edits) {
      const row = el('div', 'guide-edit');
      row.append(this.button(a, edits.length === 1), el('pre', '', a.preview));
      card.append(row);
    }
    const row = el('div', 'guide-actions');
    rest.forEach((a, i) => row.append(this.button(a, i === 0 && !edits.length)));
    if (step.id !== 'finish') {
      const skip = el('button', 'small guide-skip', 'Not for this song');
      skip.dataset.test = 'guide-skip';
      skip.addEventListener('click', () => this.skip(step));
      row.append(skip);
    }
    card.append(row);
    return card;
  }

  private button(action: Action, primary: boolean) {
    const b = el('button', primary ? 'primary small' : 'small', action.label);
    b.dataset.action = action.kind === 'open' ? action.tab : action.kind;
    b.addEventListener('click', () => this.run(action));
    return b;
  }
}
