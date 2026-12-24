import type { HitShape } from '../codelink/StageHover';
import type { Tone } from './tones';

/*
 * The shapes behind the harmony colours, the same as in the legend and in stage
 * mode: a ring on home notes and a spark on tense ones. Without them, somebody
 * who can't tell the colours apart couldn't tell the notes apart.
 */

type Drawn = readonly { hap: unknown; shape: HitShape }[];

/** `left` is where the notes start, past the names of the lanes. */
export function drawToneMarks(ctx: CanvasRenderingContext2D, drawn: Drawn, toneOf: (hap: any) => Tone | undefined, left = 0) {
  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.lineWidth = 1.5 * dpr;
  ctx.strokeStyle = ctx.fillStyle = '#0c0e12';
  // The notes of a chord can lie on top of each other. One tense note makes it tense.
  const marks = new Map<string, { tone: Tone; shape: HitShape }>();
  for (const { hap, shape } of drawn) {
    const tone = toneOf(hap);
    if (tone !== 'home' && tone !== 'tense') continue;
    const at = shape.kind === 'arc' ? `${shape.r} ${shape.a0}` : `${shape.x} ${shape.y}`;
    if (tone === 'tense' || !marks.has(at)) marks.set(at, { tone, shape });
  }
  for (const { tone, shape } of marks.values()) {
    const thick = shape.kind === 'arc' ? shape.thickness : shape.h;
    const r = Math.min(5 * dpr, thick * 0.36);
    if (r < 1.5 * dpr) continue;
    let x: number;
    let y: number;
    if (shape.kind === 'arc') {
      const a = shape.a0 + Math.min((r * 2) / Math.max(shape.r, 1), (shape.a1 - shape.a0) / 2);
      x = shape.cx + Math.cos(a) * shape.r;
      y = shape.cy + Math.sin(a) * shape.r;
    } else {
      x = shape.x + Math.min(r * 2, shape.w / 2);
      y = shape.y + shape.h / 2;
      if (x - r < left) continue;
    }
    ctx.beginPath();
    if (tone === 'home') ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    else {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const far = i % 2 ? r * 0.36 : r * 1.25;
        ctx.lineTo(x + Math.cos(a) * far, y + Math.sin(a) * far);
      }
      ctx.closePath();
    }
    if (tone === 'tense') ctx.fill();
    else ctx.stroke();
  }
  ctx.restore();
}
