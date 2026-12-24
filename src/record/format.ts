/*
 * Which kind of video this browser can make. Phones and social apps want MP4
 * with H.264 pictures and AAC sound, which Chrome, Edge and Safari can write.
 * Firefox only writes WebM. A browser that can't record video at all still
 * records sound.
 */

export interface VideoFormat {
  mime: string;
  /** File extension. */
  ext: 'mp4' | 'webm';
  /** The codec as WebCodecs wants it. */
  codec: string;
  /** Opens on any phone and in social apps. */
  everywhere: boolean;
}

const FORMATS: VideoFormat[] = [
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4', codec: 'avc1.640028', everywhere: true },
  { mime: 'video/mp4;codecs=avc1.42E028,mp4a.40.2', ext: 'mp4', codec: 'avc1.42E028', everywhere: true },
  { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4', codec: 'avc1.640028', everywhere: true },
  // Chrome on Linux has no AAC encoder.
  { mime: 'video/mp4;codecs=avc1.640028,opus', ext: 'mp4', codec: 'avc1.640028', everywhere: false },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', codec: 'vp09.00.40.08', everywhere: false },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', codec: 'vp8', everywhere: false },
];

export function pickFormat(isSupported: (mime: string) => boolean): VideoFormat | null {
  return FORMATS.find((f) => isSupported(f.mime)) ?? null;
}
