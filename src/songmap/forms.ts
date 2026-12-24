import type { Role } from './roles.ts';

/*
 * Common song forms. Producers get out of the "8-bar loop trap" by building one
 * full loop, then laying out a form and taking parts away section by section.
 */

export interface Form {
  id: string;
  name: string;
  about: string;
  sections: { name: string; bars: number; /** Kinds of parts that play here. */ roles: Role[] }[];
}

const ALL: Role[] = ['drums', 'perc', 'bass', 'chords', 'lead'];

export const forms: Form[] = [
  {
    id: 'club',
    name: 'Club track',
    about: 'Long intro, a build, a drop, a breakdown to reset the ear, a second drop',
    sections: [
      { name: 'Intro', bars: 16, roles: ['drums', 'perc'] },
      { name: 'Build', bars: 8, roles: ['perc', 'chords', 'lead'] },
      { name: 'Drop', bars: 16, roles: ALL },
      { name: 'Breakdown', bars: 8, roles: ['chords', 'lead'] },
      { name: 'Build', bars: 8, roles: ['perc', 'chords', 'lead', 'bass'] },
      { name: 'Drop', bars: 16, roles: ALL },
      { name: 'Outro', bars: 16, roles: ['drums', 'perc'] },
    ],
  },
  {
    id: 'pop',
    name: 'Pop song',
    about: 'Verse and chorus trade places, and the chorus comes back three times',
    sections: [
      { name: 'Intro', bars: 4, roles: ['chords'] },
      { name: 'Verse', bars: 8, roles: ['drums', 'bass', 'chords'] },
      { name: 'Chorus', bars: 8, roles: ALL },
      { name: 'Verse', bars: 8, roles: ['drums', 'perc', 'bass', 'chords'] },
      { name: 'Chorus', bars: 8, roles: ALL },
      { name: 'Bridge', bars: 8, roles: ['chords', 'lead', 'bass'] },
      { name: 'Chorus', bars: 8, roles: ALL },
      { name: 'Outro', bars: 4, roles: ['chords', 'lead'] },
    ],
  },
  {
    id: 'beat',
    name: 'Beat tape',
    about: 'Short: an A part and a fuller B part take turns, like a lo-fi or hip-hop beat',
    sections: [
      { name: 'Intro', bars: 4, roles: ['chords'] },
      { name: 'A', bars: 8, roles: ['drums', 'perc', 'bass', 'chords'] },
      { name: 'B', bars: 8, roles: ALL },
      { name: 'A', bars: 8, roles: ['drums', 'bass', 'chords'] },
      { name: 'B', bars: 8, roles: ALL },
      { name: 'Outro', bars: 4, roles: ['chords', 'lead'] },
    ],
  },
  {
    id: 'ambient',
    name: 'Slow bloom',
    about: 'One long rise and fall: parts arrive one at a time and leave in reverse',
    sections: [
      { name: 'Dawn', bars: 8, roles: ['chords'] },
      { name: 'Rise', bars: 8, roles: ['chords', 'lead'] },
      { name: 'Bloom', bars: 16, roles: ['chords', 'lead', 'bass', 'perc'] },
      { name: 'Peak', bars: 8, roles: ALL },
      { name: 'Fade', bars: 8, roles: ['chords', 'lead'] },
    ],
  },
];

/** What each kind of section is for, shown when you point at it. */
export const sectionTips: Record<string, string> = {
  Intro: 'Start sparse, so there is somewhere to go.',
  Build: 'Raise tension: add percussion, and hold back the kick and bass so the drop hits.',
  Drop: 'The peak. Everything plays, and the kick and bass come back together.',
  Breakdown: 'Strip back to chords and melody. Resetting the ear makes the next drop feel bigger.',
  Outro: 'Mirror the intro and wind down.',
  Verse: 'Tells the story. Lighter than the chorus, so the chorus can lift.',
  Chorus: 'The hook and the high point. Usually every part plays.',
  Bridge: 'Something different before the last chorus.',
};
