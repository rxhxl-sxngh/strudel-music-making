import {
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  WEBM,
  WebMOutputFormat,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny';

/*
 * Browsers write a recording as a live stream: in fragments, with no length in
 * its header. Some players then show no duration and can't skip, and some apps
 * refuse the file. This copies the same pictures and sound, without encoding
 * them again, into an ordinary file with its index in front.
 */
export async function tidy(raw: Blob, ext: 'mp4' | 'webm'): Promise<Blob> {
  const input = new Input({ source: new BlobSource(raw), formats: ext === 'mp4' ? [MP4] : [WEBM] });
  const target = new BufferTarget();
  const output = new Output({ target, format: ext === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat() });
  const [video, audio] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
  if (!video?.codec || !audio?.codec) throw new Error('the recording lacks its picture or its sound');

  const pictures = new EncodedVideoPacketSource(video.codec);
  const sound = new EncodedAudioPacketSource(audio.codec);
  output.addVideoTrack(pictures);
  output.addAudioTrack(sound);
  await output.start();
  await Promise.all([copy(video, pictures, await video.getDecoderConfig()), copy(audio, sound, await audio.getDecoderConfig())]);
  await output.finalize();
  return new Blob([target.buffer!], { type: raw.type });
}

async function copy(
  track: InputVideoTrack | InputAudioTrack,
  to: EncodedVideoPacketSource | EncodedAudioPacketSource,
  config: VideoDecoderConfig | AudioDecoderConfig | null,
) {
  const meta = { decoderConfig: config ?? undefined } as EncodedVideoChunkMetadata & EncodedAudioChunkMetadata;
  for await (const packet of new EncodedPacketSink(track).packets()) {
    // A file can't start before zero; sound may come a hair early.
    await to.add(packet.timestamp < 0 ? packet.clone({ timestamp: 0 }) : packet, meta);
  }
  to.close();
}
