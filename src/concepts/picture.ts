import type { Art, Card } from './cards.ts';

/*
 * The small before/after pictures. Most are one or more loops of real events,
 * asked from the pattern itself; effects that don't move events get a drawing
 * of what happens to the sound.
 */

const W = 300;
const H = 54;
const LABEL = 34;

export interface PicEvent {
  /** In loops, from the start of the picture. */
  from: number;
  to: number;
  /** Row name: a sound, or an ear. Pitched events have a midi number instead. */
  row: string;
  midi: number | null;
  gain: number;
  color: string;
  text: string;
}

export interface PicHost {
  colorOf(hap: Hap): string;
  nameOf(hap: Hap): string;
  midiOf(hap: Hap): number | null;
}

export function toEvents(haps: Hap[], card: Card, host: PicHost): PicEvent[] {
  return haps
    .filter((h) => h.whole && h.hasOnset())
    .flatMap((h) => {
      const v = h.value;
      const from = h.whole!.begin.valueOf();
      const base = {
        from,
        to: from + h.duration,
        midi: host.midiOf(h),
        gain: Number(v?.gain ?? 1),
        color: host.colorOf(h),
        text: v?._slices ? String(Math.round(v.begin * v._slices)) : v?.n !== undefined && v.s !== undefined ? `${v.s}:${v.n}` : '',
      };
      if (card.rows !== 'ears') return [{ ...base, row: host.nameOf(h) }];
      const pan = Number(v?.pan ?? 0.5);
      const ears = pan < 0.4 ? ['left'] : pan > 0.6 ? ['right'] : ['left', 'right'];
      return ears.map((row) => ({ ...base, row }));
    })
    .sort((a, b) => a.from - b.from);
}

const svg = (tag: string, attrs: Record<string, string | number>, text?: string) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

const frame = (label: string) => svg('svg', { class: 'cc-pic', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });

const same = (a: PicEvent, b: PicEvent) =>
  Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6 && a.row === b.row && a.midi === b.midi && a.gain === b.gain && a.text === b.text;

/** Draws both pictures on the same axes, so anything that moved really did move. */
export function eventPictures(card: Card, before: PicEvent[], after: PicEvent[]): [SVGElement, SVGElement] {
  const cycles = card.cycles ?? 1;
  const all = [...before, ...after];
  const pitched = card.rows !== 'ears' && all.every((e) => e.midi !== null);
  const rows = card.rows === 'ears' ? ['left', 'right'] : [...new Set(all.map((e) => e.row))];
  const midis = all.map((e) => e.midi ?? 0);
  const lo = Math.min(...midis);
  const hi = Math.max(...midis);
  const left = pitched ? 4 : LABEL;
  const x = (t: number) => left + (t / cycles) * (W - left - 4);

  const draw = (events: PicEvent[], others: PicEvent[] | null, label: string) => {
    const pic = frame(label);
    for (let q = 0; q <= cycles * 4; q++) {
      const at = x(q / 4);
      pic.append(svg('line', { x1: at, x2: at, y1: 2, y2: H - 2, class: q % 4 ? 'cc-grid' : 'cc-grid loop' }));
    }
    const rowH = (H - 6) / rows.length;
    if (!pitched) {
      rows.forEach((r, i) => pic.append(svg('text', { x: 1, y: 3 + rowH * (i + 0.5) + 3, class: 'cc-row' }, r.length > 6 ? `…${r.slice(-5)}` : r)));
    }
    // In a melody the notes of a wide range are drawn thinner so they stay apart.
    const noteH = Math.max(3.5, Math.min(9, (H - 8) / (hi - lo + 1)));
    for (const e of events) {
      const loud = Math.max(0.12, Math.min(1, e.gain));
      const full = pitched ? noteH : Math.min(rowH - 3, 22);
      // A melody split between the ears still shows its shape inside each ear's row.
      const tune = card.rows === 'ears' && hi > lo && e.midi !== null;
      const lift = tune ? (0.5 - (e.midi! - lo) / (hi - lo)) * (rowH - 8) : 0;
      const h = pitched ? noteH : tune ? 4 : Math.max(2, full * loud);
      const mid = pitched
        ? hi === lo ? H / 2 : H - 4 - noteH / 2 - ((e.midi! - lo) / (hi - lo)) * (H - 8 - noteH)
        : 3 + rowH * (rows.indexOf(e.row) + 0.5) + lift;
      const isNew = others && !others.some((o) => same(o, e));
      const w = Math.max(2.5, x(Math.min(e.to, cycles)) - x(e.from) - 1.5);
      pic.append(
        svg('rect', {
          x: x(e.from) + 0.75, y: mid - h / 2, width: w, height: h, rx: Math.min(2.5, h / 2),
          fill: e.color, opacity: 0.45 + 0.55 * loud, class: isNew ? 'cc-ev new' : 'cc-ev',
        }),
      );
      if (e.text && w > 16) pic.append(svg('text', { x: x(e.from) + w / 2, y: mid + 3, class: 'cc-evtext' }, e.text));
    }
    pic.append(svg('line', { x1: left, x2: left, y1: 0, y2: H, class: 'cc-playhead', 'data-left': left, 'data-width': W - left - 4 }));
    return pic;
  };
  const count = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'} in ${cycles === 1 ? 'one loop' : `${cycles} loops`}`;
  return [draw(before, null, `Before: ${count(before.length)}`), draw(after, before, `After: ${count(after.length)}`)];
}

const path = (points: [number, number][]) => points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');

/** Drawings for things you hear in the sound rather than in the timing. */
export function artPicture(art: Art, label: string): SVGElement {
  const pic = frame(label);
  const base = H - 11;
  const caption = (text: string, at: number, anchor = 'start') => pic.append(svg('text', { x: at, y: H - 3, class: 'cc-row', 'text-anchor': anchor }, text));
  const block = (x: number, w: number, level: number) =>
    pic.append(svg('rect', { x, y: base - level * (base - 4), width: w, height: Math.max(0.5, level * (base - 4)), rx: 1.5, class: 'cc-fill', opacity: 0.35 + 0.65 * level }));

  switch (art.kind) {
    case 'spectrum': {
      const pass = (f: number) => {
        if (!art.filter) return 1;
        const d = (f - art.at!) * 7;
        const g = art.filter === 'band' ? Math.exp(-d * d * 1.5) : 1 / (1 + Math.exp((art.filter === 'low' ? d : -d) * 2.5));
        return g + (art.q ?? 0) * 0.75 * Math.exp(-d * d * 4);
      };
      const n = 26;
      const bw = (W - 8) / n;
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        block(4 + i * bw, bw - 2, Math.min(1, (0.8 - 0.55 * f) * pass(f)));
      }
      if (art.filter) {
        const curve = Array.from({ length: 80 }, (_, i): [number, number] => [4 + (i / 79) * (W - 8), base - Math.min(1, pass(i / 79) * 0.88) * (base - 4)]);
        pic.append(svg('path', { d: path(curve), class: 'cc-line' }));
      }
      caption('low frequencies', 4);
      caption('high', W - 4, 'end');
      break;
    }
    case 'envelope': {
      // Three quarters of the width is the held half second, the rest is room for the release.
      const sec = (W - 8) / 1.05;
      const px = (t: number) => 4 + t * sec;
      const py = (v: number) => base - v * (base - 5);
      const hold = 0.5;
      const points: [number, number][] = [[px(0), py(0)], [px(art.a), py(1)], [px(art.a + art.d), py(art.s)], [px(hold), py(art.s)], [px(hold + art.r), py(0)]];
      pic.append(svg('path', { d: `${path(points)}Z`, class: 'cc-fill', opacity: 0.35 }), svg('path', { d: path(points), class: 'cc-line' }));
      pic.append(svg('line', { x1: px(hold), x2: px(hold), y1: 3, y2: base, class: 'cc-grid loop' }));
      caption('note starts', 4);
      caption('note ends', px(hold), 'middle');
      break;
    }
    case 'echo': {
      block(6, 12, 1);
      let level = art.wet;
      for (let t = art.gap; t < 1 && level > 0.03; t += art.gap, level *= art.feedback) block(6 + t * (W - 24), 12, level);
      caption('one note, then time passing →', 4);
      break;
    }
    case 'reverb': {
      block(6, 12, 1);
      if (art.wet) {
        for (let i = 0; i < 70; i++) {
          const t = i / 70;
          // A fixed scatter, so the picture doesn't change between openings.
          const jitter = 0.65 + 0.35 * Math.abs(Math.sin(i * 12.9898));
          const level = art.wet * 0.75 * Math.exp(-t / (art.size * 0.45)) * jitter;
          if (level > 0.02) block(21 + t * (W - 28), 2.4, level);
        }
      }
      caption('one clap, then time passing →', 4);
      break;
    }
    case 'wave': {
      const mid = H / 2;
      const amp = H / 2 - 5;
      const wave = (t: number) => {
        const f = art.freq ?? 2;
        const tau = Math.PI * 2;
        // Sample-and-hold: the wave only updates this many times across the picture.
        if (art.hold) t = Math.floor(t * art.hold) / art.hold;
        let v = Math.sin(tau * f * t + (art.vib ? 2.2 * Math.sin(tau * 1.5 * t) : 0) + (art.fm ? art.fm * Math.sin(tau * f * 3 * t) : 0));
        if (art.crush) v = Math.round(v * art.crush) / art.crush;
        if (art.drive) v = Math.tanh(v * art.drive);
        return v;
      };
      pic.append(svg('line', { x1: 4, x2: W - 4, y1: mid, y2: mid, class: 'cc-grid loop' }));
      const points = Array.from({ length: 600 }, (_, i): [number, number] => [4 + (i / 599) * (W - 8), mid - wave(i / 599) * amp]);
      pic.append(svg('path', { d: path(points), class: 'cc-line' }));
      break;
    }
    case 'tempo': {
      for (let i = 0; i < art.beats; i++) block(4 + (i / art.beats) * (W - 8), 9, i % 4 ? 0.55 : 1);
      caption(`${art.beats} beats in the same time`, 4);
      break;
    }
  }
  return pic;
}
