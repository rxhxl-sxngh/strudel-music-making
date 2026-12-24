/*
 * The shelf: whenever a different song takes the editor's place (a starter, an
 * example, a shared link, a quest, a take), the one that was there is kept
 * here. New song lists them, so no feature can lose somebody's work.
 */

const STORAGE = 'smm:shelf';
const MAX_SONGS = 30;

export interface ShelvedSong {
  code: string;
  time: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export class Shelf {
  private store: Store;
  /** Code the app itself ships (examples, untouched starters) needs no keeping. */
  private isKnownCode: (code: string) => boolean;

  constructor(store: Store, isKnownCode: (code: string) => boolean) {
    this.store = store;
    this.isKnownCode = isKnownCode;
  }

  /** Newest first. */
  songs(): ShelvedSong[] {
    try {
      const saved = JSON.parse(this.store.getItem(STORAGE) ?? '[]');
      return Array.isArray(saved) ? saved.filter((s) => typeof s?.code === 'string' && typeof s.time === 'number') : [];
    } catch {
      return [];
    }
  }

  keep(code: string | null | undefined, now = Date.now()) {
    if (!code?.trim() || this.isKnownCode(code)) return;
    const songs = [{ code, time: now }, ...this.songs().filter((s) => s.code !== code)].slice(0, MAX_SONGS);
    // If the browser's storage is full, the oldest songs make room for the newest.
    for (; songs.length; songs.pop()) {
      try {
        return this.store.setItem(STORAGE, JSON.stringify(songs));
      } catch {
        // Try again with one song fewer.
      }
    }
  }
}

/** What to call a song that has no name: its first comment, or else its first line. */
export function songTitle(code: string): string {
  const lines = code.split('\n').map((l) => l.trim());
  const comment = lines.find((l) => /^\/\/(?!\s*song:).*\w/.test(l));
  const title = comment ? comment.replace(/^\/+\s*/, '') : (lines.find(Boolean) ?? 'Empty song');
  return title.length > 60 ? `${title.slice(0, 59)}…` : title;
}
