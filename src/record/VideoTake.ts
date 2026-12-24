import { isTouch } from '../touch';
import { pickFormat, type VideoFormat } from './format';

/** What a video is made of: a picture somebody keeps drawing for as long as it is being filmed. */
export interface FilmSource {
  /** Starts drawing. `short` is the shorter side of the picture in pixels. */
  startFilm(short: 720 | 1080): HTMLCanvasElement;
  stopFilm(): void;
}

const FPS = 30;
const BITRATE = { 720: 6_000_000, 1080: 11_000_000 };

export const videoFormat: VideoFormat | null =
  typeof MediaRecorder === 'function' && 'captureStream' in HTMLCanvasElement.prototype
    ? pickFormat((mime) => MediaRecorder.isTypeSupported(mime))
    : null;

/** Full HD costs more than a phone, or a computer without a video chip, can spare next to playing the song. */
async function sizeFor(format: VideoFormat): Promise<720 | 1080> {
  if (isTouch || typeof VideoEncoder !== 'function') return 720;
  try {
    const { supported } = await VideoEncoder.isConfigSupported({
      codec: format.codec,
      width: 1920,
      height: 1080,
      framerate: FPS,
      bitrate: BITRATE[1080],
      hardwareAcceleration: 'prefer-hardware',
    });
    return supported ? 1080 : 720;
  } catch {
    return 720;
  }
}

/** One video in the making. The picture comes from the film, the sound from whatever is connected to `sound`. */
export class VideoTake {
  readonly sound: MediaStreamAudioDestinationNode;
  private recorder: MediaRecorder | null = null;
  private parts: Blob[] = [];
  private ended: Promise<void> = Promise.resolve();
  /** Tracks of the canvas and the sound, to let go of at the end. */
  private tracks: MediaStreamTrack[] = [];

  private constructor(
    ctx: AudioContext,
    private film: FilmSource,
    readonly format: VideoFormat,
    private short: 720 | 1080,
  ) {
    this.sound = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });
  }

  static async open(ctx: AudioContext, film: FilmSource, format: VideoFormat): Promise<VideoTake> {
    return new VideoTake(ctx, film, format, await sizeFor(format));
  }

  start() {
    const picture = this.film.startFilm(this.short).captureStream(FPS);
    this.tracks = [...picture.getVideoTracks(), ...this.sound.stream.getAudioTracks()];
    const recorder = new MediaRecorder(new MediaStream(this.tracks), {
      mimeType: this.format.mime,
      videoBitsPerSecond: BITRATE[this.short],
      audioBitsPerSecond: 192_000,
    });
    recorder.ondataavailable = ({ data }) => void (data.size && this.parts.push(data));
    this.ended = new Promise((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (e) => {
        console.error('recording the video failed', e);
        resolve();
      };
    });
    // In pieces, so that a long video doesn't pile up inside the encoder.
    recorder.start(1000);
    this.recorder = recorder;
  }

  /** The finished file, or null if the browser gave up on it. */
  async finish(): Promise<Blob | null> {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    await Promise.race([this.ended, new Promise((r) => setTimeout(r, 5000))]);
    this.close();
    if (!this.parts.length) return null;
    const raw = new Blob(this.parts, { type: `video/${this.format.ext}` });
    try {
      const { tidy } = await import('./tidy');
      return await tidy(raw, this.format.ext);
    } catch (e) {
      console.warn('the video could not be tidied, keeping it as it came', e);
      return raw;
    }
  }

  close() {
    this.film.stopFilm();
    for (const t of this.tracks) t.stop();
    this.tracks = [];
  }
}
