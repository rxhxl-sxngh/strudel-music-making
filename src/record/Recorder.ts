import { el, Popover } from '../share/popover';
import { Capture } from './capture';
import { encodeWav, leadingSilence } from './wav';
import './record.css';

/*
 * The Record button: records what you hear into a WAV file. If nothing is
 * playing it starts the song, so the file begins on the first beat. Pressing
 * Stop on the music lets the echoes ring out before the file ends.
 */

/** 16-bit stereo is about 11 MB a minute, all of it in memory. */
const MAX_SECONDS = 20 * 60;
const MAX_TAIL_MS = 4000;
const QUIET = 0.001;

export interface RecorderHost {
  isPlaying(): boolean;
  /** Runs the code in the editor; resolves once it plays or has failed. */
  play(): Promise<void>;
  /** A shared song nobody has played yet must not be started from here. */
  mustWaitForPlay(): boolean;
  songName(): string;
}

type State = 'idle' | 'opening' | 'waiting' | 'recording' | 'tail' | 'saving';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function fileName(name: string, when: Date): string {
  const slug = name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}-${p(when.getHours())}${p(when.getMinutes())}`;
  return `${slug || 'strudel-song'}-${stamp}.wav`;
}

export class Recorder {
  private state: State = 'idle';
  private capture: Capture | null = null;
  private fromStart = false;
  private timer = 0;
  private tailSince = 0;
  private quietSince = 0;
  private popover: Popover;
  private url: string | null = null;

  constructor(
    private host: RecorderHost,
    private button: HTMLButtonElement,
  ) {
    this.popover = new Popover(button, 'Your recording', false);
    button.addEventListener('click', () => void this.press());
    addEventListener('beforeunload', (e) => {
      if (this.state === 'recording' || this.state === 'tail') e.preventDefault();
    });
    this.show();
  }

  /** The music started or stopped. */
  onToggle(started: boolean) {
    if (started && this.state === 'waiting') this.begin(true);
    else if (started && this.state === 'tail') this.set('recording');
    else if (!started && this.state === 'recording') {
      this.tailSince = this.quietSince = performance.now();
      this.set('tail');
    }
  }

  private async press() {
    if (this.state === 'recording' || this.state === 'tail') return this.save();
    if (this.state === 'waiting') return this.cancel();
    if (this.state !== 'idle') return;
    this.discard();
    this.set('opening');
    try {
      this.capture = await Capture.open();
    } catch (e) {
      console.error('recording failed to start', e);
      this.set('idle');
      this.message('This browser would not let the page record its sound.');
      return;
    }
    if (this.host.isPlaying()) return this.begin(false);
    this.set('waiting');
    if (this.host.mustWaitForPlay()) return;
    await this.host.play();
    // onToggle has begun the recording by now, unless the code has an error.
    if (this.isWaiting) {
      this.cancel();
      this.message('Nothing was recorded because the code did not run. Fix the error at the bottom left and try again.');
    }
  }

  /** A getter, so the check after an await sees the state as it is then. */
  private get isWaiting() {
    return this.state === 'waiting';
  }

  private begin(fromStart: boolean) {
    this.fromStart = fromStart;
    this.capture!.start();
    this.set('recording');
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  private tick() {
    const c = this.capture!;
    c.tap();
    this.show();
    if (c.seconds >= MAX_SECONDS) return void this.save();
    if (this.state !== 'tail') return;
    const now = performance.now();
    if (c.level > QUIET) this.quietSince = now;
    if (now - this.quietSince > 400 || now - this.tailSince > MAX_TAIL_MS) void this.save();
  }

  private cancel() {
    this.capture?.close();
    this.capture = null;
    this.set('idle');
  }

  private async save() {
    const c = this.capture!;
    clearInterval(this.timer);
    this.set('saving');
    await c.finish();
    this.capture = null;
    const { sampleRate } = c;
    const skip = this.fromStart ? leadingSilence(c.chunks, Math.round(sampleRate * 0.3)) : 0;
    const wav = encodeWav(c.chunks, { sampleRate, skip, fade: Math.round(sampleRate * 0.02) });
    this.set('idle');
    this.result(new Blob([wav], { type: 'audio/wav' }), c.seconds - skip / sampleRate, c.peak);
  }

  // ---- what the person sees

  private set(state: State) {
    this.state = state;
    this.show();
  }

  private show() {
    const b = this.button;
    const live = this.state === 'recording' || this.state === 'tail';
    b.classList.toggle('recording', live);
    b.classList.toggle('waiting', this.state === 'waiting');
    b.disabled = this.state === 'opening' || this.state === 'saving';
    b.setAttribute('aria-pressed', String(live));
    b.title = live ? 'Finish the recording' : 'Record what you hear into a WAV file';
    if (live) {
      b.textContent = `■ Rec ${clock(this.capture!.seconds)}`;
      b.style.setProperty('--level', String(Math.min(this.capture!.level, 1)));
    } else if (this.state === 'waiting') {
      b.textContent = this.host.mustWaitForPlay() ? '● Press Play to begin' : '● Starting…';
    } else b.textContent = '● Record';
  }

  private message(text: string) {
    const ok = el('button', 'small', 'OK');
    ok.addEventListener('click', () => this.popover.close());
    this.popover.root.replaceChildren(el('p', 'rec-text', text), ok);
    this.popover.open();
  }

  private discard() {
    this.popover.close();
    this.popover.root.replaceChildren();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  private result(blob: Blob, seconds: number, peak: number) {
    this.url = URL.createObjectURL(blob);
    const name = fileName(this.host.songName(), new Date());
    const title = el('p', 'rec-text');
    title.append(el('b', '', 'Your recording'), ` ${clock(seconds)} · ${(blob.size / 1e6).toFixed(1)} MB`);
    const audio = el('audio', 'rec-audio');
    audio.controls = true;
    audio.src = this.url;
    const download = el('a', 'rec-download', 'Download WAV');
    download.href = this.url;
    download.download = name;
    const discard = el('button', 'small', 'Close');
    discard.title = 'Close and forget this recording';
    discard.addEventListener('click', () => this.discard());
    download.addEventListener('click', () => (discard.textContent = 'Done'));
    const row = el('div', 'share-actions');
    row.append(download, discard);
    this.popover.root.replaceChildren(title, audio, row);
    let note = '';
    if (peak < QUIET) note = 'This recording is silent. Was anything playing, or was every layer muted?';
    else if (peak > 1) note = 'The loudest moments are distorted because all the layers add up to more than the maximum. Lower a few .gain() values and record again.';
    else if (seconds >= MAX_SECONDS - 1) note = `Recordings stop at ${MAX_SECONDS / 60} minutes.`;
    if (note) this.popover.root.append(el('p', 'share-note', note));
    this.popover.open();
  }
}
