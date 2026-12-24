import { isSoundFile, isSoundList, overflow, type Shelf } from '../files.ts';

/*
 * The service worker: keeps the app and the sounds somebody used on their device.
 *
 * Versions. A worker belongs to one build of the app. It stores all files of
 * that build before it takes over, and from then on opening the app gives that
 * build, whole, without waiting for the network. A page that is already open
 * keeps running the build it started with, and the files of that build stay
 * until no page uses them. The browser looks for a newer sw.js by itself each
 * time the app is opened, before and apart from any code of the app, so a
 * broken release can always be replaced by the next one.
 *
 * Switching it off: see ../switch.ts.
 */

declare const self: ServiceWorkerGlobalScope & {
  /** Written into sw.js by scripts/offlinePlugin.ts. */
  app: { on: boolean; build: string; files: string[] };
};

const { on, build, files } = self.app;
/** Other sites on this domain have caches too, so ours are recognised by this. */
const OURS = 'smm:';
const APPS = `${OURS}app:`;
const APP = APPS + build;
const SOUNDS = `${OURS}sounds`;
const LISTS = `${OURS}lists`;

const MB = 1024 * 1024;
const MAX_SOUNDS = 200 * MB;
const MAX_ONE_SOUND = 25 * MB;
const MAX_LISTS = 40;
const DAY = 24 * 60 * 60 * 1000;

const inScope = (path: string) => new URL(path, self.registration.scope).href;
const INDEX = inScope('index.html');
const SHELF = inScope('stored-sounds.json');

self.addEventListener('install', (e) => {
  // Not waiting is safe while pages of the previous build are open: their files are kept.
  e.waitUntil((on ? storeApp() : Promise.resolve()).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => e.waitUntil(on ? self.clients.claim() : retire()));

async function retire() {
  for (const name of await caches.keys()) if (name.startsWith(OURS)) await caches.delete(name);
  await self.registration.unregister();
}

self.addEventListener('message', (e) => {
  const { type, urls } = e.data ?? {};
  if (type === 'build') e.ports[0]?.postMessage(build);
  if (type === 'take-over') e.waitUntil(self.skipWaiting());
  if (!on) return;
  if (type === 'tidy') e.waitUntil(tidy());
  if (type === 'keep') e.waitUntil(keepUsed(urls));
});

if (on) {
  self.addEventListener('fetch', (e) => {
    const { request } = e;
    if (request.method !== 'GET' || request.headers.has('range')) return;
    const url = new URL(request.url);
    if (url.origin === self.location.origin && url.href.startsWith(self.registration.scope)) {
      const address = url.origin + url.pathname;
      if (request.mode === 'navigate') {
        if (address === self.registration.scope || address === INDEX) e.respondWith(openApp(e));
      } else if (address.startsWith(inScope('assets/')) || files.some((f) => inScope(f) === address)) {
        e.respondWith(appFile(request, address));
      }
    } else if (isSoundFile(url.href)) e.respondWith(sound(e, url.href));
    else if (isSoundList(url.href)) e.respondWith(list(e, url.href));
  });
}

// ---- the app

/**
 * Stores every file of this build. If one fails, the version before stays in charge.
 *
 * index.html goes in last, so where it is, the rest is too. What a failed try leaves
 * behind is no harm without it, and is a head start for the next try. It must not be
 * deleted here: browsers sometimes install the same build again, and a failure then
 * would take away the files that are in use.
 */
async function storeApp() {
  if (await caches.match(INDEX, { cacheName: APP })) return;
  const cache = await caches.open(APP);
  const store = async (address: string, lasting: boolean) => {
    // The names of built files change with what is in them, so one stored before, also for another build, is as good.
    const stored = lasting && (await findAppFile(address));
    const res = stored || (await fetch(address, { cache: lasting ? 'default' : 'reload' }));
    if (!res.ok) throw new Error(`${address}: ${res.status}`);
    // Right after a release a server can still hand out the page from before it.
    if (address === INDEX && !(await res.clone().text()).includes(build)) throw new Error('index.html is of another build');
    await cache.put(address, res);
  };
  await Promise.all(files.map(async (file) => inScope(file) !== INDEX && store(inScope(file), file.startsWith('assets/'))));
  await store(INDEX, false);
}

/** A file of the app from this build, or else from one an open page still uses. */
async function findAppFile(address: string): Promise<Response | undefined> {
  const names = (await caches.keys()).filter((name) => name.startsWith(APPS));
  for (const cacheName of [APP, ...names.filter((name) => name !== APP)]) {
    const hit = await caches.match(address, { cacheName, ignoreVary: true });
    if (hit) return hit;
  }
}

async function openApp(e: FetchEvent): Promise<Response> {
  // Whatever goes wrong with the storage, the network can still open the app.
  const hit = await caches.match(INDEX, { cacheName: APP, ignoreVary: true }).catch(() => undefined);
  if (hit) return hit;
  e.waitUntil(storeApp().catch(() => {}));
  return fetch(e.request);
}

async function appFile(request: Request, address: string): Promise<Response> {
  return (await findAppFile(address).catch(() => undefined)) ?? fetch(request);
}

/**
 * Deletes builds no open page runs. Every page holds a lock with the name of its build.
 * Pages ask for this once they have started. Doing it when a worker takes over would be
 * too early, since a page that is just opening may not hold its lock yet.
 */
async function tidy() {
  const held = new Set((await self.navigator.locks?.query())?.held?.map((lock) => lock.name));
  const names = await caches.keys();
  // A build nobody runs may also be the next one, being stored right now. That one does the tidying then.
  const { installing, waiting } = self.registration;
  const replaced = self.serviceWorker?.state === 'redundant';
  if (!installing && !waiting && !replaced) {
    for (const name of names) if (name.startsWith(APPS) && name !== APP && !held.has(name)) await caches.delete(name);
  }
  await shelfWork(async () => {
    const cache = await caches.open(SOUNDS);
    const shelf = await readShelf(cache);
    for (const { url } of await cache.keys()) if (url !== SHELF && !shelf[url]) await cache.delete(url);
  });
}

// ---- sounds: stored when they are first used, and good forever, since a recording never changes

async function sound(e: FetchEvent, url: string): Promise<Response> {
  const hit = await caches.match(url, { cacheName: SOUNDS, ignoreVary: true }).catch(() => undefined);
  if (hit) {
    e.waitUntil(markUsed(url).catch(() => {}));
    return hit;
  }
  const res = await fetch(e.request);
  if (isKeepable(res)) e.waitUntil(storeSound(url, res.clone()).catch(() => {}));
  return res;
}

/** Not an error, and not the login page of a hotel's wifi. */
const isKeepable = (res: Response) => res.status === 200 && res.type !== 'opaque' && !res.headers.get('content-type')?.includes('text/html');

let working: Promise<unknown> = Promise.resolve();
/** One at a time, or two sounds arriving together would lose one's entry in the shelf. */
function shelfWork<T>(work: () => Promise<T>): Promise<T> {
  const done = working.then(work);
  working = done.catch(() => {});
  return done;
}

async function readShelf(cache: Cache): Promise<Shelf> {
  try {
    return (await (await cache.match(SHELF))?.json()) ?? {};
  } catch {
    return {};
  }
}

const writeShelf = (cache: Cache, shelf: Shelf) => cache.put(SHELF, new Response(JSON.stringify(shelf)));

async function storeSound(url: string, res: Response) {
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_ONE_SOUND) return;
  const type = res.headers.get('content-type') ?? 'application/octet-stream';
  await shelfWork(async () => {
    const cache = await caches.open(SOUNDS);
    const shelf = await readShelf(cache);
    const { quota = Infinity } = (await self.navigator.storage?.estimate?.()) ?? {};
    const drop = async (urls: string[]) => {
      for (const old of urls) {
        await cache.delete(old);
        delete shelf[old];
      }
    };
    await drop(overflow(shelf, Math.min(MAX_SOUNDS, quota / 5) - body.byteLength));
    const put = () => cache.put(url, new Response(body, { headers: { 'content-type': type } }));
    try {
      await put();
    } catch {
      // The device is fuller than it said. Give half back, and try once more.
      const total = Object.values(shelf).reduce((sum, { size }) => sum + size, 0);
      await drop(overflow(shelf, total / 2));
      await writeShelf(cache, shelf);
      await put();
    }
    shelf[url] = { size: body.byteLength, used: Date.now() };
    await writeShelf(cache, shelf);
  });
}

const markUsed = (url: string) =>
  shelfWork(async () => {
    const cache = await caches.open(SOUNDS);
    const shelf = await readShelf(cache);
    // To the day is close enough, and saves a write per sound per visit.
    if (!shelf[url] || Date.now() - shelf[url].used < DAY) return;
    shelf[url].used = Date.now();
    await writeShelf(cache, shelf);
  });

// ---- lists of sounds: the stored one at once, and a fresh one for next time

async function list(e: FetchEvent, url: string): Promise<Response> {
  const hit = await caches.match(url, { cacheName: LISTS, ignoreVary: true }).catch(() => undefined);
  const fresh = fetch(e.request).then((res) => {
    if (isKeepable(res)) e.waitUntil(storeList(url, res.clone()).catch(() => {}));
    return res;
  });
  if (!hit) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  return hit;
}

async function storeList(url: string, res: Response) {
  const cache = await caches.open(LISTS);
  await cache.put(url, res);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_LISTS))) if (old.url !== url) await cache.delete(old);
}

/** On a first visit the page loads its sounds before there is a worker. It names them afterwards. */
async function keepUsed(urls: string[]) {
  // Side by side, so one slow answer doesn't hold up the rest.
  await Promise.allSettled(
    urls.map(async (url) => {
      const cacheName = isSoundFile(url) ? SOUNDS : LISTS;
      if (await caches.match(url, { cacheName, ignoreVary: true })) return;
      const res = await fetch(url);
      if (isKeepable(res)) await (cacheName === SOUNDS ? storeSound : storeList)(url, res);
    }),
  );
}
