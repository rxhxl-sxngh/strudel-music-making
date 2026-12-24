import type { HitList, LinkHap } from './codelink';

/** What the view needs from the app: lanes, colours, the spotlight, the sound, and where to report what it drew. */
export interface ScopeKit {
  /** Makes room for these events. Returns the ids of the rows from top to bottom, the same ones in every view. */
  rows(haps: Hap[]): string[];
  /** The id of the row an event belongs to. */
  rowOf(hap: Hap): string;
  colorOf(hap: Hap, lightness?: number): string;
  emphasisOf(hap: Hap): 'focus' | 'dim' | null;
  /** Strokes the current path the way every view outlines a spotlighted note. */
  spotlight(ctx: CanvasRenderingContext2D, dpr: number, stroke: () => void): void;
  /** A short name for one note, e.g. `bd` or `bass E3`. */
  labelOf(hap: Hap): string;
  hits: HitList;
  /** The last step before the speakers. */
  output(): AudioNode;
}

/**
 * Oscilloscope: the sound wave itself, as the speakers get it. Below it are
 * the sounding notes that add up to that wave, so it still leads to the code.
 */
export function createScope(kit: ScopeKit) {
  let analyser: AnalyserNode | null = null;
  let source: AudioNode | null = null;
  let wave = new Float32Array(0);
  /** Follows the loudness slowly, so quiet songs fill the view without pumping. */
  let peak = 0.3;

  function listen(): AnalyserNode {
    const node = kit.output();
    if (analyser && source === node) return analyser;
    analyser = new AnalyserNode(node.context, { fftSize: 4096 });
    node.connect(analyser);
    source = node;
    wave = new Float32Array(analyser.fftSize);
    return analyser;
  }

  function draw(ctx: CanvasRenderingContext2D, time: number, haps: Hap[]) {
    const { width: w, height: h } = ctx.canvas;
    const dpr = window.devicePixelRatio || 1;
    listen().getFloatTimeDomainData(wave as Float32Array<ArrayBuffer>);

    const shown = wave.length / 2;
    // Start where the wave crosses zero on its way to its highest point, so a held note stands still.
    let top = 0;
    for (let i = 1; i < shown; i++) if (wave[i] > wave[top]) top = i;
    let start = top;
    while (start > 0 && wave[start] > 0) start--;

    let loud = 0;
    for (let i = 0; i < shown; i++) loud = Math.max(loud, Math.abs(wave[start + i]));
    peak = Math.max(loud, peak * 0.995, 0.05);

    const chipH = 24 * dpr;
    const mid = (h - chipH - 12 * dpr) / 2;
    const tall = (mid - 10 * dpr) / peak;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = dpr;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    const sounding = haps.filter((x) => x.whole && x.isActive(time));
    const paint = ctx.createLinearGradient(0, 0, w, 0);
    const colors = [...new Set(sounding.map((x) => kit.colorOf(x, 68)))];
    if (!colors.length) colors.push('#8a93a6');
    colors.forEach((c, i) => paint.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, c));
    ctx.strokeStyle = paint;
    ctx.lineWidth = 2 * dpr;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < shown; i++) ctx.lineTo((i / (shown - 1)) * w, mid - wave[start + i] * tall);
    ctx.stroke();

    // One chip per sounding note.
    ctx.font = `${12 * dpr}px ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    let x = 10 * dpr;
    const order = new Map(kit.rows(haps).map((id, i) => [id, i]));
    const laneOf = (hap: Hap) => order.get(kit.rowOf(hap))!;
    const y = h - chipH - 8 * dpr;
    for (const hap of [...sounding].sort((a, b) => laneOf(a) - laneOf(b))) {
      const label = kit.labelOf(hap);
      const cw = ctx.measureText(label).width + 16 * dpr;
      if (x + cw > w - 10 * dpr) break;
      const em = kit.emphasisOf(hap);
      ctx.globalAlpha = em === 'dim' ? 0.14 : 1;
      ctx.fillStyle = kit.colorOf(hap, 66);
      ctx.beginPath();
      ctx.roundRect(x, y, cw, chipH, 6 * dpr);
      ctx.fill();
      if (em === 'focus') kit.spotlight(ctx, dpr, () => ctx.stroke());
      ctx.fillStyle = '#0b1220';
      ctx.fillText(label, x + 8 * dpr, y + chipH / 2);
      kit.hits.rect(hap as unknown as LinkHap, x, y, cw, chipH);
      x += cw + 6 * dpr;
    }
    ctx.globalAlpha = 1;
  }

  /** Stop listening: an analyser costs a little even when nothing reads it. */
  function rest() {
    if (!analyser) return;
    source?.disconnect(analyser);
    analyser = source = null;
  }

  return { draw, rest };
}
