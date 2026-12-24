/** The smallest single replacement that turns one text into another, or null when they are the same. */
export function between(old: string, now: string): { from: number; to: number; insert: string } | null {
  if (old === now) return null;
  const max = Math.min(old.length, now.length);
  let start = 0;
  while (start < max && old[start] === now[start]) start++;
  let end = 0;
  while (end < max - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { from: start, to: old.length - end, insert: now.slice(start, now.length - end) };
}
