/**
 * Share links. The whole song travels in the part of the URL after `#`, which
 * browsers never send to a server, so sharing needs no backend.
 *
 *   #song=<data>&name=<title>&view=<visual>
 *
 * <data> is the code as UTF-8, raw-deflated when that is possible ("z" in
 * front) or as is ("r"), in URL-safe base64. Links from the first version of
 * the app (#code=<base64>) still open.
 */

export interface SharedSong {
  code: string;
  name: string;
  view: string;
}

/** A tiny link can unpack to gigabytes, so stop well above any real song. */
export const MAX_CODE_BYTES = 200_000;
export const MAX_NAME = 80;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: ReadableWritablePair<Uint8Array, BufferSource>, max = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Error('song too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function cleanName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

/** The part after `#` for a song. */
export async function encodeSong(song: SharedSong): Promise<string> {
  const raw = new TextEncoder().encode(song.code);
  let data = 'r' + toBase64Url(raw);
  try {
    const packed = 'z' + toBase64Url(await pipe(raw, new CompressionStream('deflate-raw')));
    if (packed.length < data.length) data = packed;
  } catch {
    // Browsers without CompressionStream still share, with a longer link.
  }
  const params = new URLSearchParams({ song: data });
  const name = cleanName(song.name);
  if (name) params.set('name', name);
  if (song.view) params.set('view', song.view);
  return params.toString();
}

/** Whether a URL hash claims to carry a song, readable or not. */
export function hasSong(hash: string): boolean {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return params.has('song') || params.has('code');
}

/** The song in a URL hash, or null if there is none or it is damaged. Never runs anything. */
export async function decodeSong(hash: string): Promise<SharedSong | null> {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const song = params.get('song');
  const data = song ?? (params.has('code') ? 'r' + params.get('code') : null);
  if (!data) return null;
  try {
    let bytes = fromBase64Url(data.slice(1));
    if (data[0] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_CODE_BYTES);
    else if (data[0] !== 'r') return null;
    if (bytes.length > MAX_CODE_BYTES) return null;
    const code = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!code.trim()) return null;
    return { code, name: cleanName(params.get('name') ?? ''), view: params.get('view') ?? '' };
  } catch {
    return null;
  }
}
