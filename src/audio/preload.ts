import { getAudioContext, getSampleInfo, loadBuffer, soundMap } from '@strudel/webaudio';
import { namedSounds } from './namedSounds';

/*
 * Strudel fetches a sample the first time it is played, and drops the hit if
 * the file arrives too late, so a song's first beats used to be missing.
 * Fetch early instead: what the code names while it sits in the editor, and
 * everything the first loops play once it runs.
 */

type SoundValue = Record<string, any>;

const asked = new Set<string>();

function fetchSound(value: SoundValue) {
  const name = value.bank ? `${value.bank}_${value.s}` : String(value.s);
  const key = [name, value.n, value.note, value.freq].join(' ');
  if (asked.has(key)) return;
  const data = soundMap.get()[name.toLowerCase()]?.data;
  if (!data) return; // a synth without files, or a name that isn't there (yet)
  asked.add(key);
  const failed = (e: unknown) => {
    asked.delete(key);
    console.warn(`could not fetch ${name} early`, e);
  };
  try {
    if (data.type === 'sample') {
      const { url } = getSampleInfo({ ...value, s: name }, data.samples);
      loadBuffer(url, getAudioContext(), name).catch(failed);
    } else if (data.type === 'soundfont' && data.fonts) {
      const at = Math.round(Number(value.n) || 0) % data.fonts.length;
      const font = data.fonts.at(at)!;
      import('@strudel/soundfonts').then((m) => m.getFontBufferSource(font, value, getAudioContext())).catch(failed);
    }
  } catch (e) {
    failed(e);
  }
}

/** Fetch the sounds named in code that has not run. */
export function preloadCode(code: string) {
  for (const value of namedSounds(code)) {
    // Sounds recorded at several pitches need the notes, which only running the code gives.
    if (Array.isArray(soundMap.get()[`${value.bank ? `${value.bank}_` : ''}${value.s}`.toLowerCase()]?.data?.samples)) fetchSound(value);
  }
}

/** Fetch what these events need. */
export function preloadHaps(haps: { value: any }[]) {
  for (const { value } of haps) if (value?.s) fetchSound(value);
}
