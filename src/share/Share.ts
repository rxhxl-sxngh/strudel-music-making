import { decodeSong, encodeSong, hasSong, MAX_NAME, type SharedSong } from './link';
import { el, Popover } from './popover';
import { focusUnlessTouch, isTouch } from '../touch';

/*
 * Sharing: the Share button's panel, and what happens when someone opens a
 * link. A shared song is somebody else's code, so it is only put in the
 * editor; it runs when the visitor presses play. The song the visitor was
 * working on is set aside and can be brought back.
 */

const STORAGE = 'smm:shared';

export interface ShareHost {
  getCode(): string;
  setCode(code: string): void;
  /** Put somebody else's song in the editor, without running it. */
  setSharedCode(code: string): void;
  evaluate(): void;
  stop(): void;
  getView(): string;
  setView(view: string): void;
  /** Arrange's song mode is kept outside the code: a link can't carry it, and the visitor's own must not mute a shared song. */
  isSongMode(): boolean;
  leaveSongMode(): void;
}

/** The visitor's own song, set aside when a link was opened. */
interface Aside {
  own: string;
  shared: string;
  hidden?: boolean;
}

function readAside(): Aside | null {
  try {
    const a = JSON.parse(localStorage.getItem(STORAGE) ?? 'null');
    return a && typeof a.own === 'string' && typeof a.shared === 'string' ? a : null;
  } catch {
    return null;
  }
}

export type Opened = { song: SharedSong } | { broken: true } | null;

/**
 * Takes a song out of the page's URL. The URL is cleaned right away, so
 * reloading keeps the visitor's edits instead of loading the link again.
 */
export async function takeSharedSong(): Promise<Opened> {
  if (!hasSong(location.hash)) return null;
  const song = await decodeSong(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  return song ? { song } : { broken: true };
}

/** Remember the visitor's own song before a shared one takes its place. */
export function setAside(own: string | null, shared: string) {
  const prev = readAside();
  // Opening a second link straight after a first: the first one isn't the visitor's work.
  if (prev && own === prev.shared) own = prev.own;
  if (own && own !== shared) localStorage.setItem(STORAGE, JSON.stringify({ own, shared } satisfies Aside));
  else localStorage.removeItem(STORAGE);
}

export class Share {
  private banner = el('div', 'shared-banner');
  private popover: Popover;
  private name = el('input', 'share-name');
  private url = el('input', 'share-url');
  private copy = el('button', 'primary', 'Copy link');
  private send = el('button', '', 'Send…');
  private note = el('p', 'share-note');
  private restore = el('button', 'small', 'Back to my own song');
  private unplayed = false;
  /** Counts refreshes, so a slower earlier one can't overwrite the newest link. */
  private turn = 0;

  constructor(
    private host: ShareHost,
    private button: HTMLButtonElement,
    editorPane: HTMLElement,
    opened: Opened,
  ) {
    this.popover = new Popover(button, 'Share this song');
    this.buildPopover();
    editorPane.prepend(this.banner);
    this.banner.hidden = true;
    if (opened) this.arrived(opened);
    else if (readAside() && !readAside()!.hidden) this.showBanner(null);
    addEventListener('hashchange', () => void this.onHashChange());
  }

  /** True while a shared song sits in the editor that the visitor hasn't played yet. */
  get isUnplayed() {
    return this.unplayed;
  }

  /** The name typed in the share panel, or the one that came with the link. */
  get songName() {
    return this.name.value.trim();
  }

  /** Another song took the editor's place, so there is no shared code left to hold back. */
  songReplaced() {
    this.afterEval();
  }

  afterEval() {
    if (!this.unplayed) return;
    this.unplayed = false;
    if (readAside()) this.showBanner(null);
    else this.banner.hidden = true;
  }

  // ---- opening a link

  /** A link opened in a tab where the app is already running only changes the hash. */
  private async onHashChange() {
    const opened = await takeSharedSong();
    if (!opened) return;
    if ('song' in opened) {
      // Stop first: nothing may re-run the editor's code while it holds somebody else's song.
      this.host.stop();
      setAside(this.host.getCode(), opened.song.code);
      this.host.setSharedCode(opened.song.code);
    }
    this.arrived(opened);
  }

  private arrived(opened: NonNullable<Opened>) {
    if ('broken' in opened) {
      this.fillBanner([el('span', '', 'That share link is damaged or was cut off, so there was no song to load. Ask for it again.')]);
      return;
    }
    const { name, view } = opened.song;
    this.name.value = name;
    if (view) this.host.setView(view);
    this.host.leaveSongMode();
    this.unplayed = true;
    this.showBanner(name);
  }

  private showBanner(name: string | null) {
    const text = el('span');
    const parts: HTMLElement[] = [text];
    if (this.unplayed) {
      text.append('Someone shared ', name ? el('b', '', name) : 'this song', ' with you. It is code and has not run yet, so have a look, then play it.');
      const play = el('button', 'small primary', '▶ Play it');
      play.dataset.test = 'shared-play';
      play.addEventListener('click', () => this.host.evaluate());
      parts.push(play);
    } else {
      text.textContent = 'You opened a shared song. Your own is set aside.';
    }
    if (readAside()) parts.push(this.backButton());
    this.fillBanner(parts);
  }

  private backButton() {
    const back = el('button', 'small', 'Back to my own song');
    back.dataset.test = 'own-song';
    back.addEventListener('click', () => this.goBack());
    return back;
  }

  private fillBanner(parts: HTMLElement[]) {
    const close = el('button', 'tiny', '✕');
    close.title = 'Hide this. Your own song stays available under Share';
    close.addEventListener('click', () => {
      this.banner.hidden = true;
      const a = readAside();
      if (a) localStorage.setItem(STORAGE, JSON.stringify({ ...a, hidden: true }));
    });
    this.banner.replaceChildren(...parts, close);
    this.banner.hidden = false;
  }

  private goBack() {
    const a = readAside();
    if (!a) return;
    this.host.stop();
    this.host.setCode(a.own);
    this.name.value = '';
    localStorage.removeItem(STORAGE);
    this.unplayed = false;
    this.banner.hidden = true;
    this.popover.close();
  }

  // ---- making a link

  private buildPopover() {
    const field = el('label', 'share-field');
    this.name.maxLength = MAX_NAME;
    this.name.placeholder = 'Untitled';
    field.append(el('span', '', 'Song name'), this.name);
    this.url.readOnly = true;
    this.url.setAttribute('aria-label', 'Share link');
    this.url.addEventListener('focus', () => this.url.select());
    const row = el('div', 'share-actions');
    row.append(this.copy, this.send, this.restore);
    this.send.hidden = typeof navigator.share !== 'function';
    this.popover.root.append(field, this.url, row, this.note);

    this.button.addEventListener('click', () => {
      if (this.popover.isOpen) return this.popover.close();
      this.restore.hidden = !readAside();
      this.copy.textContent = 'Copy link';
      this.url.value = '';
      this.popover.open();
      void this.refresh();
      focusUnlessTouch(this.name);
    });
    this.name.addEventListener('input', () => void this.refresh());
    this.name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.copy.click();
    });
    this.copy.addEventListener('click', async () => {
      // The link is kept up to date already; Safari only allows copying straight from the click.
      if (!this.url.value) await this.refresh();
      try {
        await navigator.clipboard.writeText(this.url.value);
        this.copy.textContent = 'Copied ✓';
        setTimeout(() => (this.copy.textContent = 'Copy link'), 1600);
      } catch {
        this.url.focus();
        this.copy.textContent = isTouch ? 'Hold the link to copy' : `Press ${/Mac/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'} to copy`;
      }
    });
    this.send.addEventListener('click', () => {
      // The person may close the share sheet, which rejects.
      navigator.share({ title: this.songName || 'A Strudel song', url: this.url.value }).catch(() => {});
    });
    this.restore.addEventListener('click', () => this.goBack());
  }

  private async refresh() {
    const turn = ++this.turn;
    const hash = await encodeSong({ code: this.host.getCode(), name: this.name.value, view: this.host.getView() });
    if (turn !== this.turn) return;
    this.url.value = `${location.origin}${location.pathname}#${hash}`;
    const notes = ['The link holds the song itself. Nothing is uploaded, and later edits need a new link.'];
    if (this.url.value.length > 2000) notes.push(`It is ${this.url.value.length.toLocaleString()} characters long, which some chat apps cut off.`);
    if (this.host.isSongMode()) notes.push('Song mode is not part of the code. Press "Write into code" in Arrange first to share the arrangement.');
    this.note.textContent = notes.join(' ');
  }
}
