/** Below this level the safety curve passes the sound through untouched. */
export const KNEE = 0.8;
/** No sample leaves the app louder than this (-0.3 dBFS). */
export const CEILING = 0.966;

/**
 * Transfer curve for a WaveShaper: a straight line up to KNEE, then a smooth
 * bend that never passes CEILING. Inputs beyond ±1 stick to the curve's ends.
 */
export function safetyCurve(size = 8193): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(size);
  const room = CEILING - KNEE;
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = a <= KNEE ? x : Math.sign(x) * (KNEE + room * Math.tanh((a - KNEE) / room));
  }
  return curve;
}
