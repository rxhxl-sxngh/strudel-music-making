import { asLink, begin, DIM, end, MONO, type ViewKit } from './kit';

const TAU = Math.PI * 2;
/** Turns of the spiral from the centre to the rim: two loops back, two ahead, and room in the middle. */
const HOLE = 0.55;

/**
 * Spiral: time wound up so that one turn is one loop. The same moment of every
 * loop lies on the same spoke, so what repeats lines up and what changes
 * breaks the line. The future waits outside and winds inward as it is played.
 */
export function drawSpiral(ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number], kit: ViewKit) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  const cx = w / 2;
  const cy = h / 2;
  const rim = Math.min(w, h) / 2 - 18 * dpr;
  const [back, ahead] = [Math.abs(drawTime[0]), drawTime[1]];
  const turn = rim / (back + ahead + HOLE);
  const angle = (t: number) => t * TAU - Math.PI / 2;
  const radius = (t: number) => (t - time + back + HOLE) * turn;

  const laneOf = new Map(kit.fit(haps).map((row, i) => [row.id, i]));
  const lanes = Math.max(laneOf.size, 1);
  const band = turn * 0.82;
  const laneW = band / lanes;
  // the first lane runs along the outside of the band
  const offset = (lane: number) => band / 2 - laneW * (lane + 0.5);

  const trace = (from: number, to: number, shift: number) => {
    ctx.beginPath();
    const steps = Math.max(1, Math.ceil((to - from) * 72));
    for (let i = 0; i <= steps; i++) {
      const t = from + ((to - from) * i) / steps;
      const r = Math.max(0, radius(t) + shift);
      ctx.lineTo(cx + Math.cos(angle(t)) * r, cy + Math.sin(angle(t)) * r);
    }
  };

  // the track, and a spoke per beat
  ctx.lineCap = 'butt';
  const first = Math.max(time - back, 0);
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = band;
  trace(first, time + ahead, 0);
  ctx.stroke();
  ctx.font = `${11 * dpr}px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let beat = 0; beat < 4; beat++) {
    const [x, y] = [Math.cos(angle(beat / 4)), Math.sin(angle(beat / 4))];
    ctx.strokeStyle = beat ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.2)';
    ctx.lineWidth = dpr;
    ctx.beginPath();
    ctx.moveTo(cx + x * turn * HOLE, cy + y * turn * HOLE);
    ctx.lineTo(cx + x * rim, cy + y * rim);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillText(String(beat + 1), cx + x * (rim + 10 * dpr), cy + y * (rim + 10 * dpr));
  }

  for (const hap of haps) {
    const from = Math.max(begin(hap), first);
    const to = Math.min(end(hap), time + ahead);
    if (to <= from) continue;
    const active = hap.isActive(time);
    const em = kit.emphasisOf(hap);
    const shift = offset(laneOf.get(kit.rowOf(hap))!);
    const mid = (from + to) / 2;
    const fade = Math.max(0.12, 1 - Math.abs(mid - time) / (back + 0.4));
    // a sliver of space after each note keeps repeated ones apart
    const until = Math.max(to - 0.008, from + 0.004);
    ctx.globalAlpha = (active ? 1 : (mid < time ? 0.55 : 0.8) * fade) * (em === 'dim' ? DIM : 1);
    ctx.strokeStyle = kit.colorOf(hap, active ? 74 : 58);
    ctx.lineWidth = Math.max(laneW * (active ? 1 : 0.78), 1.5 * dpr);
    if (active && em !== 'dim') {
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 20 * dpr;
    }
    trace(from, until, shift);
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (em === 'focus') {
      kit.spotlight(ctx, dpr, () => {
        trace(from, until, shift + laneW / 2);
        ctx.stroke();
      });
    }
    // The radius grows along a long note, so report it as short arcs.
    const pieces = Math.max(1, Math.ceil((until - from) * 8));
    for (let i = 0; i < pieces; i++) {
      const a = from + ((until - from) * i) / pieces;
      const b = from + ((until - from) * (i + 1)) / pieces;
      const r = radius((a + b) / 2) + shift;
      if (r > 0) kit.hits.arc(asLink(hap), cx, cy, r, Math.max(laneW, 6 * dpr), angle(a), angle(b));
    }
  }
  ctx.globalAlpha = 1;

  // now: where the hand crosses the turn that is playing
  const a = angle(time);
  const r = radius(time);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a) * (r - turn / 2), cy + Math.sin(a) * (r - turn / 2));
  ctx.lineTo(cx + Math.cos(a) * (r + turn / 2), cy + Math.sin(a) * (r + turn / 2));
  ctx.stroke();
  ctx.textAlign = 'start';
}
