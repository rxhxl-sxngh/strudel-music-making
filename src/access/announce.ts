/*
 * Says things to screen readers that everybody else sees happen: a test turning
 * green, a number changing. One region for the whole app, on the page from the
 * start, because a region that is added or shown together with its text often
 * isn't read out.
 */

/** Messages that come this close together are read as one. */
const TOGETHER_MS = 250;

const region = document.createElement('div');
region.className = 'for-screen-readers';
region.setAttribute('role', 'status');
region.dataset.test = 'announcer';
document.body.append(region);

const waiting = new Map<string, string>();
let timer: number | undefined;

/** `about` is the subject: a newer message about the same thing takes the place of one not read yet. */
export function announce(about: string, text: string) {
  waiting.set(about, text);
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    // The same words twice in a row are only news to a screen reader if the text differs.
    const said = [...waiting.values()].join(' ');
    region.textContent = said === region.textContent ? `${said}\u00a0` : said;
    waiting.clear();
  }, TOGETHER_MS);
}
