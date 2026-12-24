import { asLink, begin, DIM, end, MONO, type ViewKit } from './kit';

/** Most pitches a lane splits into; past this, neighbours share a line. */
const MAX_LINES = 8;

/**
 * Punchcard: the bar that is playing as a fixed grid, like the buttons on a
 * drum machine or a table of booleans. Sixteen columns, one row per layer or drum, and
 * a layer with several pitches splits its row into one line per pitch.
 */
export function createPunchcard(kit: ViewKit) {
  /** The pitches heard so far per lane, so rows don't change shape from bar to bar. */
  const pitches = new Map<string, Set<number>>();

  function draw(ctx: CanvasRenderingContext2D, time: number, haps: Hap[]) {
    const { width: w, height: h } = ctx.canvas;
    const dpr = window.devicePixelRatio || 1;
    const bar = Math.max(0, Math.floor(time));

    for (const hap of haps) {
      const row = kit.rowOf(hap);
      const midi = kit.midiOf(hap);
      if (midi === null) continue;
      if (!pitches.has(row)) pitches.set(row, new Set());
      pitches.get(row)!.add(Math.round(midi));
    }
    const rows = kit.fit(haps);
    if (!rows.length) return;
    const laneOf = new Map(rows.map((row, i) => [row.id, i]));
    const names = rows.map((row) => row.name);
    const scales = rows.map((row) => [...(pitches.get(row.id) ?? [])].sort((a, b) => b - a));
    const lines = scales.map((s) => Math.min(Math.max(s.length, 1), MAX_LINES));
    // A lane with many pitches gets more room, but not that much more.
    const weights = lines.map((n) => 1 + (n - 1) * 0.3);
    const total = weights.reduce((a, b) => a + b, 0);

    ctx.font = `${12 * dpr}px ${MONO}`;
    const left = Math.min(w * 0.3, Math.max(...names.map((n) => ctx.measureText(n).width)) + 20 * dpr);
    kit.labelColumn.width = left / dpr;
    const top = 24 * dpr;
    const right = w - 10 * dpr;
    const unit = Math.min((h - top - 8 * dpr) / total, 90 * dpr);
    const y0 = top + (h - top - 8 * dpr - unit * total) / 2;
    const toX = (t: number) => left + (t - bar) * (right - left);
    const col = (right - left) / 16;

    // the empty card: every slot a sound could go in
    ctx.textBaseline = 'middle';
    const laneY: number[] = [];
    let y = y0;
    names.forEach((name, i) => {
      laneY.push(y);
      const laneH = unit * weights[i];
      const inset = Math.min(3 * dpr, laneH * 0.1);
      for (let c = 0; c < 16; c++) {
        ctx.fillStyle = c % 4 === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.045)';
        ctx.beginPath();
        ctx.roundRect(left + c * col + dpr, y + inset, col - 2 * dpr, laneH - inset * 2, 3 * dpr);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y, left - 6 * dpr, laneH);
      ctx.clip();
      ctx.font = `${Math.min(12 * dpr, laneH)}px ${MONO}`;
      ctx.fillText(name, 8 * dpr, y + laneH / 2);
      ctx.restore();
      y += laneH;
    });
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(`bar ${bar + 1}`, 8 * dpr, y0 - 11 * dpr);
    for (let beat = 0; beat < 4; beat++) ctx.fillText(String(beat + 1), left + beat * 4 * col + 4 * dpr, y0 - 11 * dpr);

    // the holes
    for (const hap of haps) {
      const from = Math.max(begin(hap), bar);
      const to = Math.min(end(hap), bar + 1);
      if (to <= from || begin(hap) >= bar + 1) continue;
      const lane = laneOf.get(kit.rowOf(hap))!;
      const midi = kit.midiOf(hap);
      const scale = scales[lane];
      const rank = midi === null || scale.length < 2 ? 0 : scale.indexOf(Math.round(midi)) / (scale.length - 1);
      const laneH = unit * weights[lane];
      const inset = Math.min(3 * dpr, laneH * 0.1);
      const room = laneH - inset * 2;
      const nh = midi === null ? room : room / lines[lane];
      const ny = laneY[lane] + inset + (midi === null ? 0 : rank * (room - nh));
      const x = toX(from) + dpr;
      const nw = Math.max(toX(to) - toX(from) - 2 * dpr, 3 * dpr);
      const active = hap.isActive(time);
      const em = kit.emphasisOf(hap);
      ctx.globalAlpha = (active ? 1 : begin(hap) > time ? 0.75 : 0.45) * (em === 'dim' ? DIM : 1);
      ctx.fillStyle = kit.colorOf(hap, active ? 74 : 56);
      if (active && em !== 'dim') {
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 20 * dpr;
      }
      ctx.beginPath();
      ctx.roundRect(x, ny + dpr / 2, nw, Math.max(nh - dpr, 2 * dpr), 3 * dpr);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (em === 'focus') kit.spotlight(ctx, dpr, () => ctx.stroke());
      kit.hits.rect(asLink(hap), x, ny, nw, Math.max(nh, 3 * dpr));
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(toX(Math.max(time, bar)) - dpr, y0 - 2 * dpr, 2 * dpr, unit * total + 4 * dpr);
  }

  return { draw, reset: () => pitches.clear() };
}
