/** Makes an element, with a class and text if given. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Changes the text of a button that may be pressed at that very moment. Safari
 * drops a click if the text under the finger was replaced since it went down,
 * which is what setting `textContent` does, even to the same words.
 */
export function relabel(e: HTMLElement, text: string) {
  const { firstChild } = e;
  if (e.childNodes.length !== 1 || !(firstChild instanceof Text)) e.textContent = text;
  else if (firstChild.data !== text) firstChild.data = text;
}
