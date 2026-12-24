import { getAudioContext, getSuperdoughAudioController, initAudio } from '@strudel/webaudio';
import { safetyCurve } from './safetyCurve';

/*
 * The app's audio output: starting it reliably, and keeping it from clipping.
 *
 * Strudel adds every sound together and sends the sum straight to the
 * speakers. A kick, a hat and a bass landing together easily add up to more
 * than full scale, which the browser cuts off flat (harsh crackle). Here the sum
 * goes through a limiter first.
 */

const LIMIT = { threshold: -5, knee: 4, ratio: 14, attack: 0.002, release: 0.12 };
/**
 * DynamicsCompressorNode always adds make-up gain, which would push the peaks
 * back up. This undoes it: the Web Audio spec's formula, near enough, inverted.
 */
const UNDO_MAKEUP = 10 ** ((0.6 * LIMIT.threshold * (1 - 1 / LIMIT.ratio)) / 20);

let master: AudioNode | undefined;
let wired: GainNode | null = null;

/**
 * Strudel sets the output to as many channels as the device has. A computer
 * without a sound device has 0 (WebKit on Linux always says so), which
 * browsers refuse, and then nothing runs at all. Let it see the stereo output
 * the browser has anyway: the song plays, unheard where there is no device.
 */
function allowNoDevice({ destination }: AudioContext) {
  if (destination.maxChannelCount > 0) return;
  for (const name of ['maxChannelCount', 'channelCount']) {
    Object.defineProperty(destination, name, { value: 2, writable: true, configurable: true });
  }
}

/** Put the limiter between Strudel's mix and the speakers. Safe to call often. */
export function ensureMaster(): AudioNode {
  const ctx = getAudioContext();
  allowNoDevice(ctx);
  const mix = getSuperdoughAudioController().output.destinationGain;
  // Strudel builds a new mix node when its output is reset, so check each time.
  if (master && wired === mix) return master;
  master?.disconnect();

  const limiter = new DynamicsCompressorNode(ctx, LIMIT);
  const trim = new GainNode(ctx, { gain: UNDO_MAKEUP });
  // Catches the first instant of a drum hit, before the limiter has reacted.
  const safety = new WaveShaperNode(ctx, { curve: safetyCurve() });
  mix.disconnect();
  mix.connect(limiter).connect(trim).connect(safety).connect(ctx.destination);

  wired = mix;
  master = safety;
  return safety;
}

/** Turn one Strudel orbit (a mixer channel) up or down without a click, tails and held notes included. */
export function setOrbitLevel(orbit: number, level: 0 | 1) {
  const now = getAudioContext().currentTime;
  const { gain } = (getSuperdoughAudioController() as any).getOrbit(orbit, [0, 1]).output as GainNode;
  gain.cancelScheduledValues(now);
  gain.setTargetAtTime(level, now, level ? 0.001 : 0.03);
}

let worklets = false;

/** Start (or restart) audio. Browsers only allow this during a tap, click or key press. */
function unlock() {
  const ctx = getAudioContext();
  ensureMaster();
  // iOS also stops audio for phone calls and app switches ("interrupted"), so any later tap restarts it.
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  if (!worklets) {
    worklets = true;
    void initAudio();
  }
}

/**
 * Strudel's own first-click hook only listens for mousedown, which a touch
 * screen sends late or not at all, and it never resumes a stopped context.
 */
export function unlockAudioOnGesture() {
  // Without this an iPhone with its ring switch on silent plays nothing (Safari 17+).
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';

  // iOS counts touchend and click as a user gesture, not touchstart or pointerdown.
  for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }

  // Back from another app or the lock screen: carry on without needing another tap, where the browser allows it.
  document.addEventListener('visibilitychange', () => {
    if (worklets && !document.hidden) unlock();
  });
}
