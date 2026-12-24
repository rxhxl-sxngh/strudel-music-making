/** What a part does in a song, guessed from its name and its code. */

export type Role = 'drums' | 'perc' | 'bass' | 'chords' | 'lead';

export const roleLabels: Record<Role, string> = {
  drums: 'drums',
  perc: 'hats & perc',
  bass: 'bass',
  chords: 'chords',
  lead: 'melody',
};

const ROLE_WORDS: [RegExp, Role][] = [
  [/kick|\bbd\b|drum|beat|break/i, 'drums'],
  [/hat|\bhh\b|\boh\b|perc|shak|clap|\bcp\b|rim|tom|ride|crash/i, 'perc'],
  [/bass|sub/i, 'bass'],
  [/chord|pad|key|piano|epiano|organ|harm|string/i, 'chords'],
  [/lead|melod|arp|pluck|hook|vox|voc|jam/i, 'lead'],
];

/** The role a part's name gives away, or null. */
export const roleFromName = (name: string): Role | null => ROLE_WORDS.find(([re]) => re.test(name))?.[1] ?? null;

const PITCHED = /(?<![\w$])(?:note|chord|freq)\(|\.scale\(|\.voicings?\(/;
const LOW_NOTE = /(?<![\w#])[a-g][b#]?[12](?!\w)/i;
/** Several notes in one step, such as [0,2,4]. */
const STACKED = /\[\s*-?\w+[#b]?\s*(?:,\s*-?\w+[#b]?\s*){2,}\]/;
const KICK_OR_SNARE = /\b(?:bd|kick|sd|sn|snare)\b/;
const HATS_AND_PERC = /\b(?:hh|oh|ho|cp|rim|perc|cr|rd|lt|mt|ht|sh|cb|tb)\b/;

/** `name` is one somebody gave the part; `text` is its code, without comments. */
export function roleOf(name: string | undefined, text: string): Role {
  const named = name && roleFromName(name);
  if (named) return named;
  if (!PITCHED.test(text)) return HATS_AND_PERC.test(text) && !KICK_OR_SNARE.test(text) ? 'perc' : 'drums';
  if (/\.rootNotes\(/.test(text)) return 'bass';
  if (/(?<![\w$])chord\(|\.voicings?\(/.test(text) || STACKED.test(text)) return 'chords';
  const notes = /(?<![\w$])note\(\s*["'`]([^"'`]*)/.exec(text)?.[1];
  const scale = /\.scale\(\s*["'`][A-Ga-g][b#]?([12]):/.test(text);
  return scale || (notes && LOW_NOTE.test(notes)) || /\.s(?:ound)?\(\s*["'`][^"'`]*bass/.test(text) ? 'bass' : 'lead';
}
