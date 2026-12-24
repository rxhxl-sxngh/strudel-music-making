/**
 * What the sound browser knows about the sounds: which ones exist comes from
 * Strudel's own sound registry, and this file adds the friendly part (names,
 * grouping, one-line descriptions) for people who can't guess what "cp" is.
 */

export type Role = 'kick' | 'snare' | 'hat' | 'openhat' | 'perc' | 'cymbal' | 'loop' | 'bass' | 'melodic' | 'pad' | 'voice' | 'fx' | 'noise';

export type CategoryId = 'kits' | 'drums' | 'loops' | 'bass' | 'melodic' | 'synths' | 'instruments' | 'voices' | 'fx' | 'other';

export interface Sound {
  /** The name to write in code. */
  name: string;
  title: string;
  about: string;
  category: CategoryId;
  role: Role;
  /** How many variations, reached with name:0, name:1, ... */
  count: number;
  /** Plays at the pitch you ask for by default (synths and instruments), rather than as recorded. */
  pitched: boolean;
  /** Set for drum-machine parts: the machine, and the short name inside it. */
  bank?: string;
  part?: string;
}

export interface Machine {
  id: string;
  title: string;
  about: string;
  /** Lowercase words to match in search. */
  parts: Sound[];
  famous: boolean;
}

export const categories: { id: CategoryId; label: string; about: string }[] = [
  { id: 'kits', label: 'Drum machines', about: 'Whole drum kits. Same pattern, different machine, different genre.' },
  { id: 'drums', label: 'Drum hits', about: 'Single drums: kicks, snares, hats and percussion.' },
  { id: 'loops', label: 'Breaks', about: 'Recorded drum loops and slices of them, the base of jungle and hip-hop.' },
  { id: 'bass', label: 'Bass', about: 'Low sounds that carry the groove with the kick.' },
  { id: 'melodic', label: 'Keys & tones', about: 'Recorded notes: piano, plucks, stabs and pads.' },
  { id: 'synths', label: 'Synths', about: 'Generated live by the browser. Shape them with lpf, decay and friends.' },
  { id: 'instruments', label: 'Instruments', about: 'General MIDI instruments, from violin to steel drums.' },
  { id: 'voices', label: 'Voices', about: 'Speech, breaths and shouts.' },
  { id: 'fx', label: 'Noises', about: 'Bleeps, metal, birds and other colour.' },
  { id: 'other', label: 'Everything else', about: 'Unsorted samples, plus any you load with samples() in your code.' },
];

/** Drum part codes, shared by the drum machines and the plain samples. */
export const drumParts: Record<string, { title: string; about: string; role: Role }> = {
  bd: { title: 'kick', about: 'bass drum, the low thump', role: 'kick' },
  sd: { title: 'snare', about: 'the crack on beats 2 and 4', role: 'snare' },
  hh: { title: 'closed hat', about: 'short tick that keeps time', role: 'hat' },
  oh: { title: 'open hat', about: 'longer tss, often between kicks', role: 'openhat' },
  cp: { title: 'clap', about: 'hand clap, often doubles the snare', role: 'snare' },
  rim: { title: 'rimshot', about: 'dry click, a softer snare', role: 'snare' },
  lt: { title: 'low tom', about: 'deep tom for fills', role: 'perc' },
  mt: { title: 'mid tom', about: 'middle tom for fills', role: 'perc' },
  ht: { title: 'high tom', about: 'high tom for fills', role: 'perc' },
  cr: { title: 'crash', about: 'big splash, starts a section', role: 'cymbal' },
  rd: { title: 'ride', about: 'steady ping, an alternative to hats', role: 'hat' },
  sh: { title: 'shaker', about: 'soft shuffle on top', role: 'hat' },
  tb: { title: 'tambourine', about: 'jingle, lifts a chorus', role: 'hat' },
  cb: { title: 'cowbell', about: 'more of it', role: 'perc' },
  perc: { title: 'percussion', about: 'extra hits: congas, blocks and so on', role: 'perc' },
  misc: { title: 'extras', about: 'odds and ends from this machine', role: 'perc' },
  fx: { title: 'effects', about: 'effect sounds from this machine', role: 'fx' },
};
const PART_ORDER = Object.keys(drumParts);

const FAMOUS: [id: string, title: string, about: string][] = [
  ['RolandTR808', 'Roland TR-808', 'Long booming kick, ticking hats. Hip-hop, trap and electro.'],
  ['RolandTR909', 'Roland TR-909', 'Punchy kick, sizzling hats. House and techno.'],
  ['LinnDrum', 'LinnDrum', 'Sampled real drums, polished. The sound of 80s pop.'],
  ['RolandTR707', 'Roland TR-707', 'Crisp and digital. Early Chicago and acid house.'],
  ['RolandTR606', 'Roland TR-606', 'Small, thin and silvery. Made to go with the TB-303 bassline box.'],
  ['OberheimDMX', 'Oberheim DMX', 'Chunky and direct. Early hip-hop and synth-pop.'],
  ['EmuSP12', 'E-mu SP-12', 'Gritty low-resolution sampler. Golden-age hip-hop.'],
  ['AkaiMPC60', 'Akai MPC60', 'Warm sampled drums. Boom bap.'],
  ['LinnLM1', 'Linn LM-1', 'The first drum machine with sampled real drums.'],
  ['RolandCompurhythm78', 'Roland CR-78', 'Soft and ticking, from the late 70s.'],
  ['KorgMinipops', 'Korg Mini Pops', 'Tiny 70s preset box, charmingly fake.'],
  ['SimmonsSDS5', 'Simmons SDS-V', 'Electronic toms that go "pyoo". Pure 80s.'],
  ['CasioRZ1', 'Casio RZ-1', 'Cheap, crunchy and lo-fi.'],
  ['AlesisHR16', 'Alesis HR-16', 'Clean studio drums from the late 80s.'],
  ['KorgM1', 'Korg M1', 'Drums from the workstation behind a lot of 90s house.'],
];

const BRANDS = ['AJK', 'Akai', 'Alesis', 'Boss', 'Casio', 'Doepfer', 'Emu', 'Korg', 'Linn', 'MFB', 'Moog', 'Oberheim', 'Rhodes', 'Roland', 'Sakata', 'SequentialCircuits', 'Serge', 'Simmons', 'Soundmasters', 'Univox', 'Visco', 'Xdrum', 'Yamaha'];

/** "RolandTR505" to "Roland TR-505". */
export function machineTitle(id: string): string {
  const brand = BRANDS.find((b) => id.startsWith(b) && id.length > b.length);
  const model = (brand ? id.slice(brand.length) : id)
    .replace(/^([A-Z]{1,4})(\d)/, '$1-$2')
    .replace(/([a-z])([A-Z\d])/g, '$1 $2');
  return brand ? `${brand.replace(/([a-z])([A-Z])/g, '$1 $2')} ${model}` : model;
}

/** Groups "RolandTR909_bd" style keys into machines, famous ones first. */
export function buildMachines(map: Record<string, unknown>): Machine[] {
  const byId = new Map<string, Sound[]>();
  for (const [key, files] of Object.entries(map)) {
    const cut = key.lastIndexOf('_');
    const id = key.slice(0, cut);
    const part = key.slice(cut + 1);
    if (cut <= 0 || !part || !Array.isArray(files)) continue;
    const info = drumParts[part] ?? { title: part, about: '', role: 'perc' as Role };
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id)!.push({ name: key, title: info.title, about: info.about, category: 'kits', role: info.role, count: files.length, pitched: false, bank: id, part });
  }
  const rank = (id: string) => {
    const i = FAMOUS.findIndex(([f]) => f === id);
    return i < 0 ? FAMOUS.length : i;
  };
  const order = (p: string) => (PART_ORDER.includes(p) ? PART_ORDER.indexOf(p) : 99);
  return [...byId]
    .map(([id, parts]) => {
      const known = FAMOUS.find(([f]) => f === id);
      return {
        id,
        title: known?.[1] ?? machineTitle(id),
        about: known?.[2] ?? '',
        famous: !!known,
        parts: parts.sort((a, b) => order(a.part!) - order(b.part!)),
      };
    })
    .sort((a, b) => rank(a.id) - rank(b.id) || a.title.localeCompare(b.title));
}

type Entry = [title: string, about: string, role?: Role];

const SYNTHS: Record<string, Entry> = {
  sine: ['sine', 'the purest tone, round and soft. Good for sub bass'],
  triangle: ['triangle', 'soft and flute-like, a gentle default'],
  square: ['square', 'hollow and woody, like an old game console'],
  sawtooth: ['sawtooth', 'bright and buzzy. The classic synth sound; tame it with lpf'],
  supersaw: ['supersaw', 'many detuned saws at once, huge. Trance and EDM chords'],
  pulse: ['pulse', 'a square wave whose width can move'],
  sbd: ['synth kick', 'a bass drum made from scratch', 'kick'],
  goabd: ['goa kick', 'a synthesized psytrance-style kick', 'kick'],
  white: ['white noise', 'all frequencies at once. Short bursts make hats', 'noise'],
  pink: ['pink noise', 'softer noise, like rain', 'noise'],
  brown: ['brown noise', 'deep noise, like a distant waterfall', 'noise'],
  crackle: ['crackle', 'random pops, like dusty vinyl', 'noise'],
};

/** Hidden: aliases, plumbing, and a constant signal that is no fun to hear. */
const HIDDEN = new Set(['tri', 'sqr', 'saw', 'sin', 'user', 'one', 'bus', 'bytebeat', '-', '~', '_']);

const list = (names: string) => names.split(' ');

/** Grouping for the dirt-samples pack, by what each folder is used for. */
const GROUPS: { category: CategoryId; role: Role; names: string[] }[] = [
  { category: 'drums', role: 'kick', names: list('bd 808bd clubkick hardkick popkick kicklinn reverbkick gabba gabbaloud gabbalouder') },
  { category: 'drums', role: 'snare', names: list('sd sn 808sd cp realclaps rs rm') },
  { category: 'drums', role: 'hat', names: list('hh hh27 808hc hc linnhats') },
  { category: 'drums', role: 'openhat', names: list('808oh ho oh') },
  { category: 'drums', role: 'cymbal', names: list('cr 808cy cc') },
  { category: 'drums', role: 'perc', names: list('808 909 808ht 808lc 808lt 808mc 808mt lt mt ht cb perc hand tabla tabla2 tablex drum drumtraks dr dr2 dr55 dr_few gretsch can bottle click clak tink tok stomp ifdrums sequential electro1 odx') },
  { category: 'loops', role: 'loop', names: list('amencutup breaks125 breaks152 breaks157 breaks165 jungle') },
  { category: 'bass', role: 'bass', names: list('bass bass0 bass1 bass2 bass3 bassdm bassfoo jungbass jvbass wobble') },
  { category: 'melodic', role: 'melodic', names: list('piano arpy arp casio fm gtr juno moog newnotes notes pluck psr sax sid simplesine sitar rave rave2 ravemono hoover stab') },
  { category: 'melodic', role: 'pad', names: list('pad padlong') },
  { category: 'voices', role: 'voice', names: list('alphabet diphone diphone2 speech speechless speakspell numbers mouth breath yeah ade hmm num') },
  { category: 'fx', role: 'fx', names: list('birds birds3 bleep blip bubble coins cosmicg crow fire glitch glitch2 industrial insect invaders metal noise noise2 outdoor pebbles space wind glasstap lighter tacscan subroc3d') },
];

const ABOUT: Record<string, [title: string, about: string]> = {
  '808bd': ['808 kick', 'long, booming kicks'],
  '808sd': ['808 snare', 'snappy electronic snares'],
  '808hc': ['808 closed hat', 'short metallic ticks'],
  '808oh': ['808 open hat', 'longer metallic hats'],
  '808cy': ['808 cymbal', 'shimmering electronic cymbals'],
  sn: ['snares', 'a big folder of snares'],
  clubkick: ['club kick', 'kicks for a dance floor'],
  hardkick: ['hard kick', 'heavier, distorted kicks'],
  popkick: ['pop kick', 'tight, clean kicks'],
  gabba: ['gabba kick', 'extreme distorted kicks. Turn it down first'],
  gabbaloud: ['loud gabba kick', 'even louder. Turn it down first'],
  gabbalouder: ['louder gabba kick', 'the loudest. Turn it down first'],
  realclaps: ['real claps', 'recorded hand claps'],
  tabla: ['tabla', 'Indian hand drums'],
  tabla2: ['tabla 2', 'more tabla strokes'],
  hand: ['hand sounds', 'hits made with hands'],
  gretsch: ['Gretsch kit', 'an acoustic drum kit'],
  amencutup: ['amen break, sliced', 'the most sampled drum break, one hit per number'],
  breaks125: ['break, 125 bpm', 'a whole drum loop'],
  breaks152: ['break, 152 bpm', 'a whole drum loop'],
  breaks157: ['break, 157 bpm', 'a whole drum loop'],
  breaks165: ['break, 165 bpm', 'a whole drum loop'],
  jungle: ['jungle hits', 'drums for jungle'],
  jungbass: ['jungle bass', 'deep bass for jungle'],
  jvbass: ['JV bass', 'synth bass notes'],
  bass3: ['bass 3', 'low bass notes'],
  piano: ['piano', 'a sampled grand piano'],
  arpy: ['arpy', 'soft plucked notes, a live-coding favourite'],
  casio: ['Casio', 'a toy keyboard'],
  gtr: ['guitar', 'guitar notes'],
  juno: ['Juno', 'chords and notes from a classic warm synth'],
  moog: ['Moog', 'fat analog synth notes'],
  pluck: ['plucks', 'plucked string notes'],
  sax: ['sax', 'saxophone phrases'],
  sid: ['SID', 'Commodore 64 chip sounds'],
  sitar: ['sitar', 'sitar notes'],
  stab: ['stabs', 'short rave chords'],
  hoover: ['hoover', 'the growling rave synth'],
  pad: ['pads', 'long, soft background tones'],
  padlong: ['long pad', 'one very long background tone'],
  alphabet: ['alphabet', 'a voice reading letters'],
  numbers: ['numbers', 'a voice counting'],
  speakspell: ['speaking toy', 'robotic speech from an old learning toy'],
  mouth: ['mouth sounds', 'pops and clicks'],
  breath: ['breath', 'one breath'],
  birds: ['birds', 'bird song'],
  birds3: ['birds 3', 'more bird song'],
  crow: ['crow', 'caws'],
  wind: ['wind', 'gusts'],
  fire: ['fire', 'crackling fire'],
  metal: ['metal', 'metallic hits'],
  glitch: ['glitch', 'digital errors as percussion'],
  industrial: ['industrial', 'factory noises'],
  invaders: ['invaders', 'arcade game noises'],
  coins: ['coins', 'jingling coins'],
  bubble: ['bubbles', 'bubbling'],
  insect: ['insects', 'insect sounds'],
};

function gmRole(name: string): Role {
  if (/bass(?!oon)|contrabass|tuba/.test(name)) return 'bass';
  if (/pad|string_ensemble|synth_strings|choir|voice/.test(name)) return 'pad';
  if (/^gm_(fx|seashore|bird|telephone|helicopter|applause|gunshot|breath|guitar_fret|reverse)/.test(name)) return 'fx';
  if (/woodblock|taiko|tom|synth_drum|agogo/.test(name)) return 'perc';
  return 'melodic';
}

export interface RegistryEntry {
  data?: { type?: string; samples?: unknown };
}

function countOf(samples: unknown): number {
  if (Array.isArray(samples)) return samples.length;
  if (samples && typeof samples === 'object') return Math.max(1, ...Object.values(samples).map((v) => (Array.isArray(v) ? v.length : 1)));
  return 1;
}

/** Everything registered with Strudel, except drum-machine parts, which are listed by machine. */
export function buildSounds(registry: Record<string, RegistryEntry>, machineKeys: Set<string>): Sound[] {
  const out: Sound[] = [];
  for (const [name, { data }] of Object.entries(registry)) {
    if (HIDDEN.has(name) || machineKeys.has(name)) continue;
    const type = data?.type;
    if (type === 'synth') {
      const [title, about, role = 'melodic'] = SYNTHS[name] ?? [name, 'a synth voice'];
      out.push({ name, title, about, category: 'synths', role: role as Role, count: 1, pitched: role === 'melodic' });
    } else if (name.startsWith('gm_')) {
      const role = gmRole(name);
      out.push({ name, title: name.slice(3).replace(/_/g, ' '), about: '', category: 'instruments', role, count: 1, pitched: role !== 'fx' && role !== 'perc' });
    } else {
      const group = GROUPS.find((g) => g.names.includes(name));
      const part = drumParts[name];
      const [title, about] = ABOUT[name] ?? (part ? [part.title, part.about] : [name, '']);
      out.push({
        name,
        title,
        about,
        category: group?.category ?? 'other',
        role: group?.role ?? 'fx',
        count: countOf(data?.samples),
        // Samples stored per note (like the piano) are instruments; plain lists play as recorded.
        pitched: !!data?.samples && !Array.isArray(data.samples),
      });
    }
  }
  const pos = (s: Sound) => {
    if (s.category === 'synths') return Object.keys(SYNTHS).indexOf(s.name);
    const g = GROUPS.findIndex((x) => x.names.includes(s.name));
    return g < 0 ? 0 : g * 100 + GROUPS[g].names.indexOf(s.name);
  };
  // Instruments keep their General MIDI order, which already groups families.
  return out.sort((a, b) => (a.category === 'instruments' && b.category === 'instruments' ? 0 : pos(a) - pos(b)) || (a.category === 'other' && b.category === 'other' ? a.name.localeCompare(b.name) : 0));
}

/** Every word of the query must appear somewhere in the text. */
export function matches(query: string, ...texts: string[]): boolean {
  const hay = texts.join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w) || hay.replace(/[-\s]/g, '').includes(w));
}
