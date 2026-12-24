import { isSoundFile } from './files.ts';

/*
 * Sounds on a poor connection or none.
 *
 * Strudel asks for a sound file once. If that fails it remembers the failure,
 * and the sound stays silent until the page is reloaded. So requests for sound
 * files go through here: they are repeated until the file arrives, and
 * meanwhile the rest of the app can ask which sounds are missing.
 */

const FIRST_WAIT = 4000;
const LONGEST_WAIT = 60_000;
/** A download that takes this long is as good as missing for the person listening. */
const SLOW = 10_000;

interface Request {
  /** Whether to tell the person that this sound is missing. */
  missing: boolean;
  /** Waiting before the next try; call it to try now. */
  tryNow?: () => void;
  onFail: Set<(e: Error) => void>;
}

const open = new Map<string, Request>();
const listeners = new Set<() => void>();

/** The files that were asked for and can't be had right now. */
export const missingFiles = (): string[] => [...open].filter(([, r]) => r.missing).map(([url]) => url);

export const onMissingChange = (fn: () => void) => void listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

/** Rejects if the next try to fetch this file fails, and makes that try happen now. For previews, which shouldn't wait for hours. */
export function failureOf(url: string): Promise<never> {
  return new Promise((_, reject) => {
    // The request may only be made in a moment, by whoever is about to play the sound.
    setTimeout(() => {
      const request = open.get(url);
      if (!request) return;
      request.onFail.add(reject);
      request.tryNow?.();
    });
  });
}

export async function fetchSound(real: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  const request: Request = { missing: false, onFail: new Set() };
  // Two at once for one file are possible in theory; the later one then speaks for both.
  open.set(url, request);
  const setMissing = (missing: boolean) => {
    if (request.missing === missing) return;
    request.missing = missing;
    changed();
  };
  try {
    for (let wait = FIRST_WAIT; ; wait = Math.min(wait * 2, LONGEST_WAIT)) {
      const slow = setTimeout(setMissing, SLOW, true);
      try {
        const res = await real(url, init);
        if (res.status >= 500 || res.status === 429) throw new Error(`${url}: ${res.status}`);
        // Read it here, because a connection can also break halfway through a file.
        const body = await res.arrayBuffer();
        return new Response(body, { status: res.status, headers: res.headers });
      } catch (e) {
        setMissing(true);
        for (const fail of request.onFail) fail(e as Error);
        request.onFail.clear();
      } finally {
        clearTimeout(slow);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => request.tryNow!(), wait);
        request.tryNow = () => {
          clearTimeout(timer);
          removeEventListener('online', request.tryNow!);
          request.tryNow = undefined;
          resolve();
        };
        addEventListener('online', request.tryNow);
      });
    }
  } finally {
    if (open.get(url) === request) open.delete(url);
    if (request.missing) changed();
  }
}

/** From here on, sound files that Strudel fetches are fetched with patience. */
export function installSoundFetch() {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => (typeof input === 'string' && isSoundFile(new URL(input, location.href).href) ? fetchSound(real, input, init) : real(input, init));
}
