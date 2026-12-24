import './sounds.css';
import { samples, soundMap } from '@strudel/webaudio';
import { buildMachines, buildSounds, categories, matches, type CategoryId, type Machine, type Sound } from './catalog';
import type { Key } from '../key';
import { planKit, planSound, type Plan } from './insert';
import { previewKit, previewSound } from './preview';

/**
 * Sounds: hear every drum machine, sample and synth, and put one in the song.
 *
 * Clicking a sound plays it and picks it up. The bar at the bottom then says
 * exactly what inserting it will do at the cursor's current spot in the code.
 */

const PACKS = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';
const STORAGE = 'smm:sounds';

let machineMap: Record<string, unknown> = {};

/** Registers the drum machines (for .bank("RolandTR909") and friends) and a piano. */
export async function loadSoundPacks(): Promise<void> {
  const fetchMap = async (file: string) => {
    const res = await fetch(`${PACKS}/${file}`);
    if (!res.ok) throw new Error(`${file}: ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  };
  await Promise.all([
    fetchMap('tidal-drum-machines.json').then(async (map) => {
      await samples(map);
      const { _base, ...rest } = map;
      machineMap = rest;
    }),
    fetchMap('piano.json').then((map) => samples(map)),
  ]);
}

export interface SoundBrowserHost {
  getCode(): string;
  getCaret(): number;
  isPlaying(): boolean;
  /** The key picked for the song, if any, for new melodies in code that names no scale. */
  getKey(): Key | undefined;
  /** Apply the plan's edits to the editor as one undoable step, and play them if the song is playing. */
  apply(plan: Plan): void;
}

type Picked = { kind: 'sound'; sound: Sound; variation: number } | { kind: 'kit'; machine: Machine };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export class SoundBrowser {
  readonly root = el('div', 'snd');
  private search = document.createElement('input');
  private tabs = el('div', 'snd-cats');
  private about = el('p', 'snd-about');
  private listEl = el('div', 'snd-list');
  private tray = el('div', 'snd-tray');
  private trayName = el('div', 'snd-tray-name');
  private stepper = el('div', 'snd-stepper');
  private stepText = el('span', 'snd-step');
  private insertBtn = el('button', 'primary small snd-insert');
  private note = el('span', 'snd-note');

  private category: CategoryId = 'kits';
  private sounds: Sound[] = [];
  private machines: Machine[] = [];
  private registrySize = -1;
  private picked: Picked | null = null;
  private pickedEl: HTMLElement | null = null;
  private plan: Plan | null = null;
  private planKey = '';
  /** Remembers the variation you stopped on for each sound. */
  private variations = new Map<string, number>();

  constructor(private host: SoundBrowserHost) {
    const saved = localStorage.getItem(STORAGE) as CategoryId | null;
    if (saved && categories.some((c) => c.id === saved)) this.category = saved;

    this.search.type = 'search';
    this.search.placeholder = 'Search all sounds: 808, clap, violin…';
    this.search.setAttribute('aria-label', 'Search all sounds');
    this.search.addEventListener('input', () => this.render());
    const surprise = el('button', 'small', 'Surprise me');
    surprise.title = 'Play a random sound';
    surprise.addEventListener('click', () => this.surprise());
    const bar = el('div', 'snd-bar');
    bar.append(this.search, surprise);

    for (const c of categories) {
      const b = el('button', 'snd-cat', c.label);
      b.dataset.cat = c.id;
      b.addEventListener('click', () => {
        this.category = c.id;
        this.search.value = '';
        localStorage.setItem(STORAGE, c.id);
        this.render();
        this.listEl.scrollTop = 0;
      });
      this.tabs.append(b);
    }

    const prev = el('button', 'tiny', '‹');
    prev.title = 'Previous variation';
    prev.setAttribute('aria-label', prev.title);
    prev.addEventListener('click', () => this.vary(-1));
    const next = el('button', 'tiny', '›');
    next.title = 'Next variation';
    next.setAttribute('aria-label', next.title);
    next.addEventListener('click', () => this.vary(1));
    this.stepper.append(prev, this.stepText, next);
    this.insertBtn.addEventListener('click', () => this.insert());
    this.tray.append(this.trayName, this.stepper, this.insertBtn, this.note);
    this.tray.setAttribute('aria-live', 'polite');

    this.listEl.addEventListener('keydown', (e) => this.arrowKeys(e));
    this.root.append(bar, this.tabs, this.about, this.listEl, this.tray);
    this.refreshTray();

    // The registry fills in as packs load, and grows when code calls samples().
    let queued = false;
    const refresh = () => {
      queued = false;
      const size = Object.keys(soundMap.get()).length;
      if (size === this.registrySize) return;
      this.registrySize = size;
      this.machines = buildMachines(machineMap);
      const keys = new Set(Object.keys(machineMap).map((k) => k.toLowerCase()));
      this.sounds = buildSounds(soundMap.get(), keys);
      this.render();
    };
    const queue = () => {
      if (queued) return;
      queued = true;
      setTimeout(refresh, 150);
    };
    soundMap.listen(queue);
    queue();

    // The insert button describes what it would do where the cursor is now.
    setInterval(() => {
      if (this.root.isConnected && this.picked) this.refreshPlan();
    }, 200);
  }

  private render() {
    const query = this.search.value.trim();
    for (const b of this.tabs.children as Iterable<HTMLElement> & HTMLCollection) {
      b.classList.toggle('on', !query && (b as HTMLElement).dataset.cat === this.category);
      b.setAttribute('aria-pressed', String(!query && (b as HTMLElement).dataset.cat === this.category));
    }
    const scroll = this.listEl.scrollTop;
    this.pickedEl = null;
    this.listEl.replaceChildren();
    const info = categories.find((c) => c.id === this.category)!;

    const machines = query ? this.machines.filter((m) => this.kitMatches(m, query)) : this.category === 'kits' ? this.machines : [];
    const sounds = this.sounds.filter((s) =>
      query ? matches(query, s.name, s.title, s.about, categories.find((c) => c.id === s.category)!.label) : s.category === this.category,
    );
    this.about.textContent = query ? `${sounds.length + machines.length} found` : info.about;

    if (sounds.length && query) this.listEl.append(this.grid(sounds.slice(0, 120)));
    for (const m of machines.slice(0, query ? 30 : undefined)) this.listEl.append(this.kitRow(m, query));
    if (sounds.length && !query) this.listEl.append(this.grid(sounds));
    if (!sounds.length && !machines.length) {
      const loading = !query && this.registrySize < 100;
      this.listEl.append(el('p', 'snd-empty', loading ? 'Loading sounds…' : query ? 'Nothing by that name. Try kick, snare, hat, bass, piano or a machine like 808.' : 'Nothing here. The sounds may not have loaded; check your connection and reload.'));
    }
    this.listEl.scrollTop = scroll;
  }

  private kitMatches(m: Machine, query: string) {
    return matches(query, m.id, m.title, m.about, ...m.parts.map((p) => `${p.part} ${p.title}`));
  }

  private grid(sounds: Sound[]) {
    const g = el('div', 'snd-grid');
    for (const s of sounds) {
      const b = el('button', 'snd-card');
      b.dataset.name = s.name;
      const top = el('span', 'snd-card-top');
      top.append(el('code', '', s.name));
      if (s.count > 1) top.append(el('small', '', `×${s.count}`));
      b.append(top);
      const text = s.title !== s.name ? (s.about ? `${s.title}: ${s.about}` : s.title) : s.about;
      if (text) b.append(el('span', 'snd-card-about', text));
      b.title = text || s.name;
      b.addEventListener('click', () => this.pickSound(s, b));
      this.markIfPicked(b, s.name);
      g.append(b);
    }
    return g;
  }

  private kitRow(m: Machine, query: string) {
    const row = el('div', 'snd-kit');
    const head = el('div', 'snd-kit-head');
    const play = el('button', 'small snd-kit-play', '▶ Beat');
    play.title = `Hear a bar on the ${m.title}, and pick the whole kit`;
    play.dataset.name = `kit:${m.id}`;
    play.addEventListener('click', () => {
      this.pick({ kind: 'kit', machine: m }, play);
      void this.playing(play, previewKit(m));
    });
    this.markIfPicked(play, `kit:${m.id}`);
    const name = el('div', 'snd-kit-name');
    name.append(el('strong', '', m.title));
    if (m.about) name.append(el('span', '', m.about));
    head.append(play, name);
    const pads = el('div', 'snd-pads');
    for (const p of m.parts) {
      const b = el('button', 'snd-pad');
      b.dataset.name = p.name;
      b.dataset.role = p.role;
      b.append(el('code', '', p.part), el('small', '', p.title));
      b.title = `${p.title}: ${p.about}${p.count > 1 ? ` (${p.count} variations)` : ''}`;
      // When searching "909 clap", point at the clap.
      if (query && matches(query, m.id, m.title, p.part!, p.title) && !matches(query, m.id, m.title, m.about)) b.classList.add('found');
      b.addEventListener('click', () => this.pickSound(p, b));
      this.markIfPicked(b, p.name);
      pads.append(b);
    }
    row.append(head, pads);
    return row;
  }

  private markIfPicked(b: HTMLElement, name: string) {
    const p = this.picked;
    if (!p || name !== (p.kind === 'kit' ? `kit:${p.machine.id}` : p.sound.name)) return;
    b.classList.add('picked');
    this.pickedEl = b;
  }

  private pickSound(sound: Sound, b: HTMLElement) {
    const variation = this.variations.get(sound.name) ?? 0;
    this.pick({ kind: 'sound', sound, variation }, b);
    void this.playing(b, previewSound(sound, variation));
  }

  private pick(picked: Picked, b: HTMLElement | null) {
    this.pickedEl?.classList.remove('picked');
    this.picked = picked;
    this.pickedEl = b;
    b?.classList.add('picked');
    this.refreshTray();
  }

  /** Show that a sound is still downloading, and say so if it never arrives. */
  private async playing(b: HTMLElement, sound: Promise<void>) {
    b.classList.remove('failed');
    const slow = setTimeout(() => b.classList.add('loading'), 120);
    try {
      await sound;
    } catch (e) {
      console.warn('sound preview', e);
      b.classList.add('failed');
      if (b === this.pickedEl) this.note.textContent = "Couldn't load this sound. Check your connection.";
    } finally {
      clearTimeout(slow);
      b.classList.remove('loading');
    }
  }

  private vary(by: number) {
    const p = this.picked;
    if (p?.kind !== 'sound') return;
    p.variation = (p.variation + by + p.sound.count) % p.sound.count;
    this.variations.set(p.sound.name, p.variation);
    this.refreshTray();
    void this.playing(this.pickedEl ?? this.trayName, previewSound(p.sound, p.variation));
  }

  private surprise() {
    const pool = [...this.sounds.filter((s) => !/^gabba|^hardkick/.test(s.name)), ...this.machines.flatMap((m) => m.parts)];
    if (!pool.length) return;
    const sound = pool[Math.floor(Math.random() * pool.length)];
    this.category = sound.category;
    this.search.value = '';
    this.variations.set(sound.name, Math.floor(Math.random() * sound.count));
    this.render();
    const b = this.listEl.querySelector<HTMLElement>(`[data-name="${CSS.escape(sound.name)}"]`);
    if (!b) return;
    b.scrollIntoView({ block: 'nearest' });
    this.pickSound(sound, b);
  }

  private refreshTray() {
    const p = this.picked;
    this.tray.classList.toggle('empty', !p);
    this.planKey = '';
    if (!p) {
      this.trayName.textContent = 'Click a sound to hear it, then add it to your song.';
      this.stepper.hidden = true;
      this.insertBtn.hidden = true;
      this.note.textContent = '';
      return;
    }
    const code = p.kind === 'kit' ? p.machine.id : p.sound.name + (p.variation ? `:${p.variation}` : '');
    this.trayName.replaceChildren(el('code', '', code));
    const many = p.kind === 'sound' && p.sound.count > 1;
    this.stepper.hidden = !many;
    if (many) this.stepText.textContent = `${p.variation + 1} of ${p.sound.count}`;
    this.insertBtn.hidden = false;
    this.refreshPlan();
  }

  private refreshPlan() {
    const p = this.picked;
    if (!p) return;
    const code = this.host.getCode();
    const caret = this.host.getCaret();
    const key = `${caret}\u0000${code}`;
    if (key === this.planKey) return;
    this.planKey = key;
    this.plan = p.kind === 'kit' ? planKit(code, caret, p.machine) : planSound(code, caret, p.sound, p.variation, this.host.getKey());
    this.insertBtn.textContent = this.plan.label;
    this.note.textContent = this.plan.note ?? '';
  }

  private insert() {
    this.planKey = '';
    this.refreshPlan();
    if (!this.plan) return;
    const { note } = this.plan;
    this.host.apply(this.plan);
    this.planKey = '';
    this.refreshPlan();
    this.note.textContent = [this.host.isPlaying() ? 'Done, listen for it.' : 'Done. Press Play to hear it.', note].filter(Boolean).join(' ');
  }

  /** Arrow keys walk through the sounds and play each one, for quick auditioning. */
  private arrowKeys(e: KeyboardEvent) {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    const buttons = [...this.listEl.querySelectorAll<HTMLButtonElement>('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const cur = buttons[at];
    if (!cur) return;
    e.preventDefault();
    let next: HTMLButtonElement | undefined = buttons[at + dir];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // Nearest button on the next row in that direction.
      const from = cur.getBoundingClientRect();
      const rows = buttons
        .map((b) => ({ b, r: b.getBoundingClientRect() }))
        .filter(({ r }) => (dir > 0 ? r.top >= from.bottom - 1 : r.bottom <= from.top + 1));
      rows.sort((a, b) => Math.abs(a.r.top - from.top) - Math.abs(b.r.top - from.top) || Math.abs(a.r.left - from.left) - Math.abs(b.r.left - from.left));
      next = rows[0]?.b;
    }
    if (!next) return;
    next.focus();
    next.click();
  }
}
