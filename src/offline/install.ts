import { el } from '../dom';
import { Popover } from '../share/popover';

/** Chrome's offer to install the app, kept until the button is pressed. */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** iPads say they are Macs, but Macs have no touch screen. */
const isApple = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);

/** "Install app" in the More menu of phones. Computers have a button for it in the address bar. */
export function offerInstall(button: HTMLButtonElement) {
  if (isInstalled()) {
    // Asks the browser not to clear songs and sounds when the device runs low on space.
    void navigator.storage?.persist?.();
    return;
  }
  if (isApple) {
    const steps = new Popover(button, 'Install the app');
    steps.root.append(
      el('p', '', "Open your browser's Share menu and choose Add to Home Screen. The app then opens full screen, also without a connection."),
      el('p', 'install-note', 'It starts with its own empty list of songs. To take a song along, copy its code here and paste it there.'),
    );
    button.addEventListener('click', () => (steps.isOpen ? steps.close() : steps.open()));
    button.hidden = false;
    return;
  }
  let offer: InstallPrompt | undefined;
  addEventListener('beforeinstallprompt', (e) => {
    offer = e as InstallPrompt;
    button.hidden = false;
  });
  addEventListener('appinstalled', () => (button.hidden = true));
  button.addEventListener('click', () => {
    void offer?.prompt();
    // Each offer can be used once; the browser makes a new one if it was turned down.
    offer = undefined;
    button.hidden = true;
  });
}
