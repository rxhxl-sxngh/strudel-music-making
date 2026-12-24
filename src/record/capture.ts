import { getAudioContext } from '@strudel/webaudio';
import { ensureMaster } from '../audio/output';

/*
 * Copies what goes to the speakers, sample by sample, on the audio thread.
 * MediaRecorder would be less code, but it only makes compressed files, in a
 * format that differs per browser and that many players and music programs
 * don't open. WAV opens everywhere. Videos do use it (VideoTake.ts), and get
 * their sound from here.
 */

const WORKLET = `
registerProcessor('smm-capture', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.done = false;
    this.fresh();
    this.port.onmessage = ({ data }) => {
      if (data === 'start') this.on = true;
      if (data === 'finish') { this.send(true); this.done = true; }
    };
  }
  fresh() {
    this.buf = new Int16Array(8192);
    this.at = 0;
    this.peak = 0;
  }
  send(last) {
    const audio = this.buf.slice(0, this.at);
    this.port.postMessage({ audio, peak: this.peak, last }, [audio.buffer]);
    this.fresh();
  }
  process(inputs) {
    if (this.done) return false;
    if (!this.on) return true;
    const [l, r = l] = inputs[0];
    const n = l ? l.length : 128;
    for (let i = 0; i < n; i++) {
      const a = l ? l[i] : 0;
      const b = l ? r[i] : 0;
      this.peak = Math.max(this.peak, Math.abs(a), Math.abs(b));
      this.buf[this.at++] = Math.max(-1, Math.min(1, a)) * 32767;
      this.buf[this.at++] = Math.max(-1, Math.min(1, b)) * 32767;
      if (this.at === this.buf.length) this.send(false);
    }
    return true;
  }
});`;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

function loadWorklet(ctx: AudioContext): Promise<void> {
  let ready = loaded.get(ctx);
  if (!ready) {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    ready.catch(() => loaded.delete(ctx));
    loaded.set(ctx, ready);
  }
  return ready;
}

export class Capture {
  readonly chunks: Int16Array[] = [];
  frames = 0;
  /** Loudest sample of the last block and of the whole recording. */
  level = 0;
  peak = 0;
  private tapped: AudioNode | null = null;
  private others: AudioNode[] = [];
  private finished!: () => void;
  private ended = new Promise<void>((resolve) => (this.finished = resolve));

  private constructor(
    private ctx: AudioContext,
    private node: AudioWorkletNode,
  ) {
    node.port.onmessage = ({ data }) => {
      if (data.audio.length) this.chunks.push(data.audio);
      this.frames += data.audio.length / 2;
      this.level = data.peak;
      this.peak = Math.max(this.peak, data.peak);
      if (data.last) this.finished();
    };
  }

  static async open(): Promise<Capture> {
    const ctx = getAudioContext();
    if (ctx.state !== 'running') await ctx.resume();
    await loadWorklet(ctx);
    const node = new AudioWorkletNode(ctx, 'smm-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
      // With a surround device, take the front pair as is.
      channelInterpretation: 'discrete',
    });
    // Its output is silent; being connected is what keeps the browser running it.
    node.connect(ctx.destination);
    const capture = new Capture(ctx, node);
    capture.tap();
    return capture;
  }

  get sampleRate() {
    return this.ctx.sampleRate;
  }
  get seconds() {
    return this.frames / this.ctx.sampleRate;
  }

  /** Strudel rebuilds its output when effects are reset, so call this now and then to stay connected. */
  tap() {
    // After the limiter, so the file holds what you hear.
    const out = ensureMaster();
    if (out === this.tapped) return;
    for (const to of [this.node, ...this.others]) out.connect(to);
    this.tapped = out;
  }

  /** Send the same sound to another node as well, for as long as this capture is open. */
  alsoTo(node: AudioNode) {
    this.others.push(node);
    this.tapped?.connect(node);
  }

  get context() {
    return this.ctx;
  }

  start() {
    this.node.port.postMessage('start');
  }

  async finish() {
    this.node.port.postMessage('finish');
    // If the audio thread is gone (device unplugged), keep what arrived so far.
    await Promise.race([this.ended, new Promise((r) => setTimeout(r, 1000))]);
    this.close();
  }

  close() {
    for (const to of [this.node, ...this.others]) {
      try {
        this.tapped?.disconnect(to);
      } catch {
        // Strudel already took its output apart.
      }
    }
    this.node.port.postMessage('finish');
    this.node.disconnect();
  }
}
