import { el } from '../dom';
import { Popover } from '../share/popover';
import { isTouch } from '../touch';
import { Capture } from './capture';
import { videoFormat, VideoTake, type FilmSource } from './VideoTake';
import { encodeWav, leadingSilence } from './wav';
import './record.css';

/*
 * The Record button: records what you hear into a WAV file. If nothing is
 * playing it starts the song, so the file begins on the first beat. Pressing
 * Stop on the music lets the echoes ring out before the file ends.
 *
 * In Stage mode the same button makes a video of the stage with its sound, in
 * browsers that can. The sound is always recorded on its own too, so there is
 * something to keep if the video fails.
 */

/** 16-bit stereo is about 11 MB a minute, all of it in memory. */
const MAX_SECONDS = 20 * 60;
/** A minute of video is 45 to 80 MB. */
const MAX_VIDEO_SECONDS = 5 * 60;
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

/** For the one video format every phone knows, the sound has to be AAC, which not every browser can write. */
const NOT_EVERYWHERE =
  'Good for browsers, computers and YouTube. Some phones and apps won’t open this kind of video. For one that opens everywhere, record in Chrome or Edge on Windows, Mac or Android, or in Safari.';

type State = 'idle' | 'opening' | 'waiting' | 'recording' | 'tail' | 'saving';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function fileName(name: string, when: Date, ext = 'wav'): string {
  const slug = name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}-${p(when.getHours())}${p(when.getMinutes())}`;
  return `${slug || 'strudel-song'}-${stamp}.${ext}`;
}

export class Recorder {
  private state: State = 'idle';
  private capture: Capture | null = null;
  private fromStart = false;
  private timer = 0;
  private tailSince = 0;
  private quietSince = 0;
  private popover: Popover;
  private urls: string[] = [];
  private video: VideoTake | null = null;
  private stageButton: HTMLButtonElement | null = null;

  constructor(
    private host: RecorderHost,
    private button: HTMLButtonElement,
  ) {
    button.classList.add('rec-button');
    this.popover = new Popover(button, 'Your recording', false);
    button.addEventListener('click', () => void this.press());
    addEventListener('beforeunload', (e) => {
      if (this.state === 'recording' || this.state === 'tail') e.preventDefault();
    });
    this.show();
  }

  /** The button for on the stage, which films it. `film` is asked for when it is pressed. */
  buttonForStage(film: () => FilmSource): HTMLButtonElement {
    const b = (this.stageButton = el('button', 'rec-button'));
    b.type = 'button';
    b.dataset.test = 'stage-record';
    b.addEventListener('click', () => void this.press(film()));
    this.show();
    return b;
  }

  /** There is nothing left to film. */
  stageLeft() {
    if (!this.video) return;
    if (this.isLive) void this.save();
    else if (this.isWaiting) this.cancel();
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

  private async press(film?: FilmSource) {
    if (this.isLive) return this.save();
    if (this.state === 'waiting') return this.cancel();
    if (this.state !== 'idle') return;
    this.discard();
    this.set('opening');
    try {
      this.capture = await Capture.open();
      if (film && videoFormat) {
        this.video = await VideoTake.open(this.capture.context, film, videoFormat);
        this.capture.alsoTo(this.video.sound);
      }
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

  /** A recording is being made, or is waiting to be downloaded. */
  get holdsWork() {
    return this.state !== 'idle' || this.popover.isOpen;
  }

  /** A getter, so the check after an await sees the state as it is then. */
  private get isWaiting() {
    return this.state === 'waiting';
  }

  private get isLive() {
    return this.state === 'recording' || this.state === 'tail';
  }

  private begin(fromStart: boolean) {
    this.fromStart = fromStart;
    this.capture!.start();
    try {
      this.video?.start();
    } catch (e) {
      // The sound goes on without it.
      console.error('the video failed to start', e);
      this.video?.close();
    }
    this.set('recording');
    this.timer = window.setInterval(() => this.tick(), 100);
  }

  private tick() {
    const c = this.capture!;
    c.tap();
    this.show();
    if (c.seconds >= this.limit) return void this.save();
    if (this.state !== 'tail') return;
    const now = performance.now();
    if (c.level > QUIET) this.quietSince = now;
    if (now - this.quietSince > 400 || now - this.tailSince > MAX_TAIL_MS) void this.save();
  }

  private get limit() {
    return this.video ? MAX_VIDEO_SECONDS : MAX_SECONDS;
  }

  private cancel() {
    this.capture?.close();
    this.capture = null;
    this.video?.close();
    this.video = null;
    this.set('idle');
  }

  private async save() {
    const c = this.capture!;
    const { video, limit } = this;
    clearInterval(this.timer);
    this.set('saving');
    const [film] = await Promise.all([video?.finish(), c.finish()]);
    this.capture = null;
    this.video = null;
    const { sampleRate } = c;
    const skip = this.fromStart ? leadingSilence(c.chunks, Math.round(sampleRate * 0.3)) : 0;
    const wav = encodeWav(c.chunks, { sampleRate, skip, fade: Math.round(sampleRate * 0.02) });
    this.set('idle');
    const sound = new Blob([wav], { type: 'audio/wav' });
    let note = '';
    if (c.peak < QUIET) note = 'This recording is silent. Was anything playing, or was every layer muted?';
    else if (c.seconds >= limit - 1) note = `${film ? 'Videos' : 'Recordings'} stop at ${limit / 60} minutes.`;
    else if (video && !film) note = 'The browser could not make the video, so this is the sound of it.';
    else if (film && !video!.format.everywhere) note = NOT_EVERYWHERE;
    this.result(sound, film ?? null, video?.format.ext, c.seconds - (film ? 0 : skip / sampleRate), note);
  }

  // ---- what the person sees

  private set(state: State) {
    this.state = state;
    this.show();
  }

  private show() {
    const waiting = this.state === 'waiting';
    const live = this.isLive;
    for (const b of [this.button, this.stageButton]) {
      if (!b) continue;
      const films = b === this.stageButton && !!videoFormat;
      b.classList.toggle('recording', live);
      b.classList.toggle('waiting', waiting);
      b.disabled = this.state === 'opening' || this.state === 'saving';
      b.setAttribute('aria-pressed', String(live));
      if (live) {
        b.title = 'Finish the recording';
        b.textContent = `■ Rec ${clock(this.capture!.seconds)}`;
        b.style.setProperty('--level', String(Math.min(this.capture!.level, 1)));
        continue;
      }
      b.title = films ? 'Make a video of the stage, with its sound and your code' : 'Record what you hear into a WAV file';
      if (waiting) b.textContent = this.host.mustWaitForPlay() ? '● Press Play to begin' : '● Starting…';
      else if (this.state === 'saving' && this.video) b.textContent = 'Saving…';
      else b.textContent = films ? '● Record video' : b === this.stageButton ? '● Record sound' : '● Record';
    }
  }

  /** Under the button that is on screen: the stage covers the top bar. */
  private openPopover() {
    this.popover.open(this.stageButton?.offsetParent ? this.stageButton : this.button);
  }

  private message(text: string) {
    const ok = el('button', 'small', 'OK');
    ok.addEventListener('click', () => this.popover.close());
    this.popover.root.replaceChildren(el('p', 'rec-text', text), ok);
    this.openPopover();
  }

  private discard() {
    this.popover.close();
    this.popover.root.replaceChildren();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls = [];
  }

  private link(cls: string, text: string, blob: Blob, name: string) {
    const a = el('a', cls, text);
    a.href = URL.createObjectURL(blob);
    a.download = name;
    this.urls.push(a.href);
    return a;
  }

  private result(sound: Blob, film: Blob | null, ext: string | undefined, seconds: number, note: string) {
    const main = film ?? sound;
    const now = new Date();
    const name = fileName(this.host.songName(), now, film ? ext : 'wav');
    const title = el('p', 'rec-text');
    title.append(el('b', '', film ? 'Your video' : 'Your recording'), ` ${clock(seconds)} · ${(main.size / 1e6).toFixed(1)} MB`);
    const download = this.link('rec-download', film ? 'Download video' : 'Download WAV', main, name);
    const player = film ? el('video', 'rec-video') : el('audio', 'rec-audio');
    player.controls = true;
    player.src = download.href;
    if (player instanceof HTMLVideoElement) player.playsInline = true;
    const discard = el('button', 'small', 'Close');
    discard.title = 'Close and forget this recording';
    discard.addEventListener('click', () => this.discard());
    const row = el('div', 'share-actions');
    row.append(download);
    // On a phone this is how a video gets into the photo library or an app.
    const file = new File([main], name, { type: main.type });
    if (isTouch && navigator.canShare?.({ files: [file] })) {
      const send = el('button', 'small', 'Send to…');
      send.addEventListener('click', () => {
        navigator.share({ files: [file] }).then(
          () => (discard.textContent = 'Done'),
          // Closing the share sheet rejects too.
          (e) => console.warn('not sent', e),
        );
      });
      row.append(send);
    }
    if (film) row.append(this.link('rec-also', 'Sound only', sound, fileName(this.host.songName(), now)));
    row.append(discard);
    for (const a of row.querySelectorAll('a')) a.addEventListener('click', () => (discard.textContent = 'Done'));
    this.popover.root.replaceChildren(title, player, row);
    if (note) this.popover.root.append(el('p', 'share-note', note));
    this.openPopover();
  }
}
