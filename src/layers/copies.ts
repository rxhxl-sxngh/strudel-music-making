import type { Layer } from './parseLayers.ts';

/** More layers than this from one loop share a row, since nobody could find their way in the list. */
const MOST = 12;

/**
 * What makes each of a loop's layers its own: `sounds` has what every one plays.
 * Gives a single layer for all of them when there are too many.
 */
export function nameCopies(layer: Layer, sounds: string[][]): Layer[] {
  const { copyNames, nameGuessed, key } = layer;
  const count = sounds.length;
  if (count > MOST) return [{ ...layer, name: `${layer.name} ×${count}`, note: `A loop made ${count} layers here. They are muted together.` }];
  if (count === 1) return [{ ...layer, name: copyNames?.[0] ?? (nameGuessed ? sounds[0][0] : undefined) ?? layer.name, group: key }];
  const names = copyNames?.length === count && new Set(copyNames).size === count ? copyNames : undefined;
  const only = sounds.map((s) => (s.length === 1 ? s[0] : ''));
  const differ = only.every(Boolean) && new Set(only).size === count;
  const base = nameGuessed && only[0] && new Set(only).size === 1 ? only[0] : layer.name;
  return sounds.map((_, i) => {
    const own = names ? names[i] : differ ? only[i] : undefined;
    const name = own ?? `${base} ${i + 1}`;
    return { ...layer, name, key: `${key}×${name}`, group: key, note: 'Made by a loop. Its code is shared with the other layers of that loop.' };
  });
}
