/* What the app says about sounds that can't be loaded. */

/** Whether the code uses this sound: "gm_piano", or "rolandtr909_bd" written as s("bd").bank("RolandTR909"). */
export function isUsedIn(code: string, name: string): boolean {
  const text = code.toLowerCase();
  const sound = name.toLowerCase();
  if (text.includes(sound)) return true;
  const at = sound.lastIndexOf('_');
  return at > 0 && text.includes(sound.slice(0, at)) && text.includes(sound.slice(at + 1));
}

const MOST = 4;

export function missingText(names: string[], online: boolean): string {
  const shown = names.length > MOST ? [...names.slice(0, MOST - 1), `${names.length - MOST + 1} more sounds`] : names;
  const list = shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
  const one = names.length === 1;
  return online
    ? `${list} ${one ? "hasn't" : "haven't"} downloaded yet, so ${one ? 'it is' : 'they are'} silent for now. The app keeps trying.`
    : `You're offline, and ${list} ${one ? "isn't" : "aren't"} on this device yet, so ${one ? 'it stays' : 'they stay'} silent until you're back online.`;
}
