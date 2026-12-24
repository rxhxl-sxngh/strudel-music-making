/** Turning captured audio (interleaved stereo, 16 bit) into a WAV file. */

const CHANNELS = 2;

/**
 * How many frames of silence to cut from the start: the gap between pressing
 * play and the first sound. Capped, because a song may open with a real rest.
 */
export function leadingSilence(chunks: Int16Array[], maxFrames: number, threshold = 16): number {
  let frame = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i += CHANNELS, frame++) {
      if (frame >= maxFrames) return maxFrames;
      if (Math.abs(c[i]) > threshold || Math.abs(c[i + 1]) > threshold) return frame;
    }
  }
  return Math.min(frame, maxFrames);
}

export interface WavOptions {
  sampleRate: number;
  /** Frames to drop from the start. */
  skip?: number;
  /** Frames to fade out at the end, so cutting mid-note doesn't click. */
  fade?: number;
}

export function encodeWav(chunks: Int16Array[], { sampleRate, skip = 0, fade = 0 }: WavOptions): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const start = Math.min(skip * CHANNELS, total);
  const samples = total - start;
  const bytes = samples * 2;
  const buffer = new ArrayBuffer(44 + bytes);
  const view = new DataView(buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * CHANNELS * 2, true);
  view.setUint16(32, CHANNELS * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);

  // WAV is little-endian, like every platform browsers run on.
  const out = new Int16Array(buffer, 44);
  let at = -start;
  for (const c of chunks) {
    if (at + c.length > 0) out.set(at < 0 ? c.subarray(-at) : c, Math.max(at, 0));
    at += c.length;
  }
  const fadeSamples = Math.min(fade * CHANNELS, samples);
  for (let i = 0; i < fadeSamples; i++) {
    const left = Math.floor((fadeSamples - 1 - i) / CHANNELS);
    out[samples - fadeSamples + i] *= left / Math.max(fadeSamples / CHANNELS, 1);
  }
  return buffer;
}
