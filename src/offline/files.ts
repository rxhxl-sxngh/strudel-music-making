/* Which addresses are sounds. Used by the page and by the service worker, so it has no imports. */

/** Where Strudel's instruments (gm_piano and friends) come from: one script with the notes inside for each. */
export const FONT_BASE = 'https://felixroos.github.io/webaudiofontdata/sound';

/** A recording or an instrument, wherever it is hosted. */
export function isSoundFile(address: string): boolean {
  const { protocol, origin, pathname } = new URL(address);
  if (!protocol.startsWith('http')) return false;
  return /\.(wav|mp3|ogg|oga|flac|aiff?|m4a|aac)$/i.test(pathname) || (`${origin}${pathname}`.startsWith(`${FONT_BASE}/`) && pathname.endsWith('.js'));
}

/** A list saying which sounds exist and where: strudel.json and the like. */
export function isSoundList(address: string): boolean {
  const { protocol, pathname } = new URL(address);
  return protocol.startsWith('http') && pathname.endsWith('.json');
}

/** What is known about each stored sound: its size, and the day it was last played. */
export type Shelf = Record<string, { size: number; used: number }>;

/** Which sounds to delete so the rest fits: the ones not played for longest. */
export function overflow(shelf: Shelf, limit: number): string[] {
  let total = Object.values(shelf).reduce((sum, { size }) => sum + size, 0);
  const drop: string[] = [];
  for (const [url, { size }] of Object.entries(shelf).sort(([, a], [, b]) => a.used - b.used)) {
    if (total <= limit) break;
    drop.push(url);
    total -= size;
  }
  return drop;
}
