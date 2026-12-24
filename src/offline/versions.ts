import { isSoundFile, isSoundList } from './files';
import { OFFLINE } from './switch';

/*
 * The page's side of the service worker (worker/sw.ts): starts it, looks for
 * new versions, and says when one is ready. A new version never replaces the
 * page by itself once somebody has done anything in it.
 */

export interface VersionHost {
  /** Nothing plays, and a reload would open the page just as it is. */
  mayReload(): boolean;
  /** The next time the app opens it will be a newer version. */
  onReady(): void;
}

const CHECK_EVERY = 30 * 60 * 1000;
/** Newer versions found this soon after opening, before the page is touched, are switched to at once. */
const JUST_OPENED = 20_000;
const SWITCHED = 'smm:switched-to';

const BUILD = document.querySelector<HTMLMetaElement>('meta[name="build"]')!.content;

/**
 * Held for as long as this page is open, so the worker keeps this build's files.
 * Taken as soon as the code runs: a new version can arrive while the page is
 * still waiting for its sounds, before it has fetched the parts that load later.
 */
if (import.meta.env.PROD && OFFLINE) void navigator.locks?.request(`smm:app:${BUILD}`, { mode: 'shared' }, () => new Promise(() => {}));

let touched = false;
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  addEventListener(type, () => (touched = true), { capture: true, passive: true, once: true });
}

export async function startVersions(host: VersionHost) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  if (!OFFLINE) {
    await (await workers.getRegistration())?.unregister();
    for (const name of await caches.keys()) if (name.startsWith('smm:')) await caches.delete(name);
    return;
  }

  let ready = false;
  const compare = async () => {
    const build = await buildOf(workers.controller);
    if (!build || build === BUILD || ready) return;
    ready = true;
    // At most once per version, so a mistake here can't become a page that reloads forever.
    if (!touched && performance.now() < JUST_OPENED && host.mayReload() && sessionStorage.getItem(SWITCHED) !== build) {
      sessionStorage.setItem(SWITCHED, build);
      location.reload();
    } else host.onReady();
  };

  let first = !workers.controller;
  workers.addEventListener('controllerchange', () => {
    if (first) {
      first = false;
      keepEarlierSounds();
    }
    void compare();
  });

  // The address of sw.js must never change: browsers would keep the worker from the old one.
  const registration: ServiceWorkerRegistration | undefined = await workers.register('./sw.js', { updateViaCache: 'none' });
  // Where service workers are blocked, as in most browser tests, there may be nothing to work with.
  if (!registration) return;
  workers.controller?.postMessage({ type: 'tidy' });
  void compare();

  // Workers ask to take over by themselves, but Chrome can leave one waiting that arrived
  // just as the page was loading, until it is asked again.
  setInterval(() => registration.waiting?.postMessage({ type: 'take-over' }), 5000);

  // Opening the app makes the browser look by itself. An app left open has to be told to.
  let checked = Date.now();
  const check = () => {
    if (document.hidden || !navigator.onLine || Date.now() - checked < CHECK_EVERY) return;
    checked = Date.now();
    registration.update().catch(() => {});
  };
  setInterval(check, 60_000);
  document.addEventListener('visibilitychange', check);
  addEventListener('online', check);
}

/**
 * On a first visit sounds are loaded before there is a worker. Tell it which,
 * so it can store them after all. Includes downloads that are still under way.
 */
function keepEarlierSounds() {
  const now = performance.now();
  new PerformanceObserver((list) => {
    const urls = list
      .getEntries()
      .filter((r) => r.startTime <= now)
      .map((r) => r.name)
      .filter((url) => isSoundFile(url) || (isSoundList(url) && !url.startsWith(location.origin)));
    if (urls.length) navigator.serviceWorker.controller?.postMessage({ type: 'keep', urls: [...new Set(urls)] });
  }).observe({ type: 'resource', buffered: true });
}

/** Which build a worker belongs to. */
function buildOf(worker: ServiceWorker | null): Promise<string | undefined> {
  if (!worker) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data);
    worker.postMessage({ type: 'build' }, [port2]);
  });
}
