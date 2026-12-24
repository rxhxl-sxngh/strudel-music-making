import { getAudioContext, getSampleInfo, loadBuffer, soundMap } from '@strudel/webaudio';
import { FONT_BASE } from '../offline/files';
import { namedSounds } from './namedSounds';

/*
 * Strudel fetches a sample the first time it is played, and drops the hit if
 * the file arrives too late, so a song's first beats used to be missing.
 * Fetch early instead: what the code names while it sits in the editor, and
 * everything the first loops play once it runs.
 */

type SoundValue = Record<string, any>;

const asked = new Set<string>();

const fullName = (value: SoundValue) => (value.bank ? `${value.bank}_${value.s}` : String(value.s));

/** The file an event plays, or nothing for a synth. */
export function fileOf(value: SoundValue): string | undefined {
  const name = fullName(value);
  const data = soundMap.get()[name.toLowerCase()]?.data;
  if (data?.type === 'sample') return getSampleInfo({ ...value, s: name }, data.samples).url.replace('#', '%23');
  if (data?.type === 'soundfont' && data.fonts) return `${FONT_BASE}/${data.fonts.at(fontIndex(value, data.fonts))}.js`;
}

const fontIndex = (value: SoundValue, fonts: unknown[]) => Math.round(Number(value.n) || 0) % fonts.length;

/** The names of the sounds that need one of these files. */
export function soundsIn(files: string[]): string[] {
  const wanted = new Set(files);
  const holds = (list: unknown): boolean => (typeof list === 'string' ? wanted.has(list.replace('#', '%23')) : !!list && typeof list === 'object' && Object.values(list).some(holds));
  const isFont = (font: unknown) => wanted.has(`${FONT_BASE}/${font}.js`);
  return Object.entries(soundMap.get())
    .filter(([, sound]: [string, any]) => holds(sound?.data?.samples) || !!sound?.data?.fonts?.some(isFont))
    .map(([name]) => name);
}

function fetchSound(value: SoundValue) {
  const name = fullName(value);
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
      const font = data.fonts.at(fontIndex(value, data.fonts))!;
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
