import { applyChanges, layOut, useForm } from './edit.ts';
import { forms } from './forms.ts';
import { readSong, type Lane } from './model.ts';

/*
 * Until December 2026 an arrangement could live in the browser's storage,
 * outside the code. This reads one left there and writes it into the song it
 * belongs to.
 */

interface OldArrangement {
  /** It was switched on, so it is what the song sounded like. */
  enabled: boolean;
  templateId: string;
  sections: { name: string; bars: number }[];
  /** Which sections a part plays in, by the part's name, or by its sounds if it had none. */
  cells: Record<string, boolean[]>;
  /** The rows somebody changed. */
  edited: Record<string, boolean>;
}

/** The arrangement in this stored text, or null if there is none that anybody made. */
function parse(text: string | null): OldArrangement | null {
  try {
    const old = JSON.parse(text ?? 'null');
    if (!Array.isArray(old?.sections) || !old.sections.length || !old.sections.every((s: any) => typeof s?.name === 'string' && Number.isInteger(s.bars) && s.bars > 0)) return null;
    const form = forms.find((f) => f.id === old.templateId);
    const resized = old.sections.some((s: any, i: number) => s.bars !== form?.sections[i]?.bars);
    const edited = old.edited ?? {};
    return old.enabled || resized || Object.keys(edited).length ? { ...old, cells: old.cells ?? {}, edited } : null;
  } catch {
    return null;
  }
}

/** The song with the arrangement in it, or null if it isn't the song the arrangement was made for. */
function writeInto(code: string, old: OldArrangement): string | null {
  const song = readSong(code);
  if (!song || song.lanes.every((l) => l.end === null)) return null;
  // Nameless parts went by the sounds they play, "bd hh sd", so look for those in the code.
  const free = new Set(Object.keys(old.cells));
  const rows = song.lanes.map((lane) => {
    const text = code.slice(...lane.src);
    const label = lane.guessed ? undefined : lane.name.replace(/^S(?=.)/, '');
    const key = [...free].find((k) => k === lane.name || (label ? k === label : k.replace(/ \d+$/, '').split(' ').every((w) => w === 'synth' || text.includes(w))));
    if (key === undefined) return undefined;
    free.delete(key);
    return old.cells[key];
  });
  if (!rows.some(Boolean) || Object.keys(old.edited).some((k) => free.has(k))) return null;
  const form = forms.find((f) => f.id === old.templateId);
  const usual = form && useForm(code, form);
  const plays = (lane: Lane, section: number, i: number) =>
    rows[i]?.[section] ?? (usual && form.sections[section] ? usual(lane, section) : true);
  return applyChanges(code, layOut(code, song, old.sections, plays));
}

export interface Rescued {
  /** The song in the editor with its arrangement written in, or null to leave the editor alone. */
  code: string | null;
  /** A version for the earlier songs. */
  keep: string;
}

/**
 * Finds the song an old arrangement belongs to. It was heard only while it was
 * switched on, and only then may the song in the editor change; otherwise the
 * arranged version is kept beside it. Null when no song fits.
 */
export function rescueArrangement(stored: string | null, inEditor: string | null, others: string[]): Rescued | null {
  const old = parse(stored);
  if (!old) return null;
  for (const code of [...(inEditor === null ? [] : [inEditor]), ...others]) {
    const arranged = writeInto(code, old);
    if (!arranged) continue;
    return old.enabled && code === inEditor ? { code: arranged, keep: code } : { code: null, keep: arranged };
  }
  return null;
}
