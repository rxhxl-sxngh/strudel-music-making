import { el } from '../share/popover';
import './offline.css';

/*
 * A strip above the status line for the two things that can come up while
 * offline support does its work: sounds that can't be loaded, and a new
 * version that is ready.
 */

export interface AppNotesHost {
  /** Why the page can't be reloaded right now, or nothing. */
  blocked(): string | undefined;
  save(): void;
}

export class AppNotes {
  private sounds = el('p', 'app-note');
  private version = el('div', 'app-note');
  private text = el('span', '', 'A new version is ready. Switching keeps your song and stops the music.');

  constructor(host: AppNotesHost) {
    this.sounds.dataset.test = 'missing-sounds';
    this.version.dataset.test = 'new-version';
    const now = el('button', 'small primary', 'Switch now');
    now.dataset.test = 'switch-version';
    now.addEventListener('click', () => {
      const why = host.blocked();
      if (why) return void (this.text.textContent = why);
      host.save();
      location.reload();
    });
    const later = el('button', 'small', 'Later');
    later.title = 'You get the new version the next time you open the app';
    later.addEventListener('click', () => (this.version.hidden = true));
    this.version.append(this.text, now, later);
    this.sounds.hidden = this.version.hidden = true;

    const strip = el('div', 'app-notes');
    strip.setAttribute('role', 'status');
    strip.append(this.sounds, this.version);
    document.querySelector('.statusbar')!.before(strip);
  }

  showMissing(text: string | null) {
    this.sounds.hidden = !text;
    if (text && this.sounds.textContent !== text) this.sounds.textContent = text;
  }

  showNewVersion() {
    this.version.hidden = false;
  }
}
