import { keyOfCode, sameKey, type FoundKey, type Key } from './songKey';

/**
 * One key for the whole app. It follows the code, unless you pick another one.
 * A picked key that the song isn't in yet is `pending` until the song is moved
 * to it, or you say the song was in it all along (a guess can be wrong).
 */

const STORAGE = 'smm:key';
const FALLBACK: Key = { root: 0, mode: 'minor' };

interface Picked {
  key: Key;
  settled: boolean;
  /** What the code said when this was picked, so a later edit of .scale() wins again. */
  over: FoundKey | null;
}

export class KeyStore {
  private found: FoundKey | null = null;
  private pick_: Picked | null = null;
  private code: string | null = null;
  private listeners: (() => void)[] = [];

  constructor() {
    try {
      this.pick_ = JSON.parse(localStorage.getItem(STORAGE) ?? 'null');
    } catch {
      // start from the code
    }
  }

  get key(): Key {
    return this.pick_?.key ?? this.found?.key ?? FALLBACK;
  }

  get inCode(): FoundKey | null {
    return this.found;
  }

  get picked(): Key | null {
    return this.pick_?.key ?? null;
  }

  /** The song still sounds in another key than the one picked. */
  get pending(): boolean {
    return !!this.pick_ && !this.pick_.settled && !!this.found && !sameKey(this.found.key, this.pick_.key);
  }

  onChange(fn: () => void) {
    this.listeners.push(fn);
    fn();
  }

  pick(key: Key) {
    this.set(sameKey(key, this.found?.key ?? null) ? null : { key, settled: false, over: this.found });
  }

  settle() {
    if (this.pick_) this.set({ ...this.pick_, settled: true, over: this.found });
  }

  songReplaced() {
    this.set(null);
  }

  /** Call when the code may have changed. */
  refresh(code: string) {
    if (code === this.code) return;
    this.code = code;
    const before = this.found;
    this.found = keyOfCode(code);
    const written = this.found && !this.found.guessed ? this.found.key : null;
    if (this.pick_ && written && !sameKey(written, this.pick_.over?.key ?? null)) this.pick_ = null;
    if (!sameKey(before?.key ?? null, this.found?.key ?? null) || before?.guessed !== this.found?.guessed) this.emit();
  }

  private set(next: Picked | null) {
    this.pick_ = next;
    this.emit();
  }

  private emit() {
    if (this.pick_) localStorage.setItem(STORAGE, JSON.stringify(this.pick_));
    else localStorage.removeItem(STORAGE);
    for (const fn of this.listeners) fn();
  }
}
