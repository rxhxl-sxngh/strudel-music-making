/**
 * Keyboard for a row of tabs: one Tab stop, arrow keys, Home and End move along
 * it, Enter opens. Returns what to call when the open tab or the tabs on show change.
 */
export function arrowTabs(tabs: HTMLElement[]): () => void {
  const shown = () => tabs.filter((t) => !t.hidden);
  const stopAt = (tab: HTMLElement | undefined) => {
    for (const t of tabs) t.tabIndex = t === tab ? 0 : -1;
  };
  for (const tab of tabs) {
    tab.addEventListener('focus', () => stopAt(tab));
    tab.addEventListener('keydown', (e) => {
      const all = shown();
      const i = all.indexOf(tab);
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      all[(to + all.length) % all.length].focus();
    });
  }
  return () => stopAt(shown().find((t) => t === document.activeElement) ?? shown().find((t) => t.getAttribute('aria-selected') === 'true') ?? shown()[0]);
}
