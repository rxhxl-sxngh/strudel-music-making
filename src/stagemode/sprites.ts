/** Turns CSS colours into numbers and pre-rendered light sprites, cached per colour. */
export class ColorBank {
  private rgbs = new Map<string, [number, number, number]>();
  private glows = new Map<string, HTMLCanvasElement>();
  private rays = new Map<string, HTMLCanvasElement>();
  private probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;

  rgb(color: string): [number, number, number] {
    let c = this.rgbs.get(color);
    if (!c) {
      // painting one pixel handles every colour syntax the browser knows
      this.probe.fillStyle = '#8899ff';
      this.probe.fillStyle = color;
      this.probe.fillRect(0, 0, 1, 1);
      const d = this.probe.getImageData(0, 0, 1, 1).data;
      this.rgbs.set(color, (c = [d[0], d[1], d[2]]));
    }
    return c;
  }

  /** A soft round light. */
  glow(color: string): HTMLCanvasElement {
    let c = this.glows.get(color);
    if (!c) {
      const [r, g, b] = this.rgb(color);
      c = sprite(64, 64, (ctx) => {
        const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
        grad.addColorStop(0.25, `rgba(${r}, ${g}, ${b}, 0.42)`);
        grad.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.09)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        return grad;
      });
      this.glows.set(color, c);
    }
    return c;
  }

  /** One strand of an aurora: fades upward, soft at the sides, brightest near its foot. */
  ray(color: string): HTMLCanvasElement {
    let c = this.rays.get(color);
    if (!c) {
      const [r, g, b] = this.rgb(color);
      c = sprite(16, 128, (ctx) => {
        const grad = ctx.createLinearGradient(0, 0, 0, 128);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
        grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.3)`);
        grad.addColorStop(0.86, `rgba(${r}, ${g}, ${b}, 0.85)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        return grad;
      });
      const ctx = c.getContext('2d')!;
      const side = ctx.createLinearGradient(0, 0, 16, 0);
      side.addColorStop(0, 'rgba(0, 0, 0, 0)');
      side.addColorStop(0.5, '#000');
      side.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = side;
      ctx.fillRect(0, 0, 16, 128);
      this.rays.set(color, c);
    }
    return c;
  }
}

function sprite(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => CanvasGradient): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = paint(ctx);
  ctx.fillRect(0, 0, w, h);
  return c;
}
