/**
 * Takes: every version of the song you actually played is kept, like a
 * producer saving "v3_final_final" or keeping multiple demos, except
 * automatic. Each take gets a thumbnail of its first bars and a line count
 * diff, and any take can be set as "B" to A/B it against what you have now.
 */

const STORAGE = 'smm:takes';
const MAX_TAKES = 60;

interface Take {
  id: number;
  time: number;
  code: string;
  thumb: string;
  starred?: boolean;
  added: number;
  removed: number;
  /** The first line that is new in this take. */
  summary?: string;
}

export interface TakesHost {
  getCode(): string;
  setCode(code: string): void;
  evaluate(): void;
  isPlaying(): boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return (h * 137.508) % 360;
}

/** Lines added and removed between two versions, ignoring order. */
export function lineDiff(before: string, after: string): { added: number; removed: number } {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const l of s.split('\n').map((x) => x.trim()).filter(Boolean)) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(before);
  const b = count(after);
  let added = 0;
  let removed = 0;
  for (const [l, n] of b) added += Math.max(0, n - (a.get(l) ?? 0));
  for (const [l, n] of a) removed += Math.max(0, n - (b.get(l) ?? 0));
  return { added, removed };
}

/** A tiny punchcard of the first two bars: one row per sound. */
function thumbnail(pattern: any): string {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 44;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0c0e12';
  ctx.fillRect(0, 0, c.width, c.height);
  let haps: Hap[] = [];
  try {
    haps = pattern.queryArc(0, 2).filter((h: Hap) => h.hasOnset());
  } catch {
    return c.toDataURL();
  }
  const name = (h: Hap) => String(h.value?.s ?? (h.value?.note !== undefined ? 'note' : 'x'));
  const rows = [...new Set(haps.map(name))];
  const rowH = c.height / Math.max(rows.length, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(c.width / 2, 0, 1, c.height);
  for (const h of haps) {
    const span = h.whole ?? h.part;
    const x0 = (span.begin.valueOf() / 2) * c.width;
    const x1 = (span.end.valueOf() / 2) * c.width;
    const r = rows.indexOf(name(h));
    ctx.fillStyle = typeof h.value?.color === 'string' ? h.value.color : `hsl(${hue(name(h))} 85% 62%)`;
    ctx.fillRect(x0 + 0.5, r * rowH + rowH * 0.15, Math.max(x1 - x0 - 1, 1.5), Math.max(rowH * 0.7, 1));
  }
  return c.toDataURL();
}

function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const d = new Date(t);
  return d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

export class TakesPanel {
  readonly root = el('div', 'takes');
  private takes: Take[] = [];
  private list = el('ol', 'takes-list');
  private abBar = el('div', 'ab-bar');
  private b: Take | null = null;
  private aCode: string | null = null;
  private showing: 'A' | 'B' = 'A';
  /** Set while A/B switching, so those evaluations don't create new takes. */
  private switching = false;

  constructor(private host: TakesHost) {
    try {
      this.takes = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    } catch {
      this.takes = [];
    }
    const intro = el(
      'p',
      'takes-intro',
      'Every version you play is saved here automatically. Star the good ones. Pick one as B to flip between it and what you have now, the way producers A/B a change.',
    );
    this.root.append(this.abBar, intro, this.list);
    this.render();
    setInterval(() => this.renderTimes(), 30_000);
  }

  afterEval = ({ code, pattern }: { code: string; pattern: any }) => {
    if (this.switching) {
      this.switching = false;
      return;
    }
    if (this.showing === 'B') {
      // Edited while listening to B: that edit is now the working version.
      this.showing = 'A';
      this.aCode = null;
    }
    const last = this.takes[0];
    if (last && last.code === code) return;
    const { added, removed } = last ? lineDiff(last.code, code) : { added: code.split('\n').filter((l) => l.trim()).length, removed: 0 };
    const before = new Set((last?.code ?? '').split('\n').map((l) => l.trim()));
    const isCode = (l: string) => l.trim() && !l.trim().startsWith('//');
    const lines = code.split('\n');
    const summary = (lines.find((l) => isCode(l) && !before.has(l.trim())) ?? lines.find(isCode) ?? '').trim();
    this.takes.unshift({ id: Date.now(), time: Date.now(), code, thumb: thumbnail(pattern), added, removed, summary });
    this.trim();
    this.save();
    this.render();
  };

  private trim() {
    let unstarred = 0;
    this.takes = this.takes.filter((t) => t.starred || ++unstarred <= MAX_TAKES);
  }

  private save() {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(this.takes));
    } catch {
      // Storage full: drop the oldest unstarred takes and try once more.
      const keep = this.takes.filter((t) => t.starred).concat(this.takes.filter((t) => !t.starred).slice(0, 20));
      this.takes = this.takes.filter((t) => keep.includes(t));
      localStorage.setItem(STORAGE, JSON.stringify(this.takes));
    }
  }

  private hear(which: 'A' | 'B') {
    if (!this.b || which === this.showing) return;
    if (which === 'B') {
      this.aCode = this.host.getCode();
      this.host.setCode(this.b.code);
    } else if (this.aCode !== null) {
      this.host.setCode(this.aCode);
    }
    this.showing = which;
    this.switching = true;
    this.host.evaluate();
    this.renderAB();
  }

  private setB(take: Take | null) {
    if (this.showing === 'B') this.hear('A');
    this.b = take;
    this.renderAB();
    this.render();
  }

  private renderAB() {
    this.abBar.replaceChildren();
    this.abBar.hidden = !this.b;
    if (!this.b) return;
    const label = el('span', 'ab-label', `B is the take from ${ago(this.b.time)}`);
    const a = el('button', 'ab', 'A · now');
    const b = el('button', 'ab', 'B · take');
    a.classList.toggle('active', this.showing === 'A');
    b.classList.toggle('active', this.showing === 'B');
    a.addEventListener('click', () => this.hear('A'));
    b.addEventListener('click', () => this.hear('B'));
    const close = el('button', 'tiny', '✕');
    close.title = 'Stop comparing';
    close.addEventListener('click', () => this.setB(null));
    this.abBar.append(el('span', 'ab-title', 'A/B'), a, b, label, close);
  }

  private render() {
    this.renderAB();
    this.list.replaceChildren();
    if (!this.takes.length) {
      this.list.append(el('li', 'takes-empty', 'No takes yet. Press ▶ Play and each version you run will appear here.'));
      return;
    }
    this.takes.forEach((take, i) => {
      const li = el('li', 'take');
      li.classList.toggle('is-b', this.b?.id === take.id);
      const img = document.createElement('img');
      img.src = take.thumb;
      img.alt = '';
      img.width = 160;
      img.height = 44;
      const info = el('div', 'take-info');
      const title = el('div', 'take-title');
      title.append(el('b', '', `Take ${this.takes.length - i}`), el('span', 'take-time', ago(take.time)));
      title.dataset.time = String(take.time);
      const diff = el('div', 'take-diff');
      diff.append(el('span', 'plus', `+${take.added}`), el('span', 'minus', `−${take.removed}`));
      const line = take.summary ?? take.code.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) ?? '';
      const snippet = el('code', '', line.slice(0, 60));
      snippet.title = 'First new line in this take';
      diff.append(snippet);
      info.append(title, diff);

      const star = el('button', 'tiny star', take.starred ? '★' : '☆');
      star.title = take.starred ? 'Unstar' : 'Star: starred takes are never cleaned up';
      star.classList.toggle('on', !!take.starred);
      star.addEventListener('click', () => {
        take.starred = !take.starred;
        this.save();
        this.render();
      });
      const load = el('button', 'small', 'Load');
      load.title = 'Put this take in the editor';
      load.addEventListener('click', () => {
        if (this.showing === 'B') this.hear('A');
        this.host.setCode(take.code);
        if (this.host.isPlaying()) this.host.evaluate();
      });
      const ab = el('button', 'small', this.b?.id === take.id ? 'Is B' : 'Set as B');
      ab.title = 'Compare this take with your current code';
      ab.addEventListener('click', () => this.setB(this.b?.id === take.id ? null : take));
      const actions = el('div', 'take-actions');
      actions.append(star, load, ab);
      li.append(img, info, actions);
      this.list.append(li);
    });
  }

  private renderTimes() {
    this.list.querySelectorAll<HTMLElement>('.take-title').forEach((t) => {
      const span = t.querySelector('.take-time');
      if (span && t.dataset.time) span.textContent = ago(Number(t.dataset.time));
    });
  }
}
