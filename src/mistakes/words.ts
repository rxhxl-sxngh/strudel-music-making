/** A message as elements: what is between `backticks` is shown as code. */
export function inWords(text: string): (string | HTMLElement)[] {
  return text.split(/`([^`]+)`/).map((part, i) => {
    if (i % 2 === 0) return part;
    const code = document.createElement('code');
    code.textContent = part;
    return code;
  });
}

/** The same message where only plain text fits. */
export const plainWords = (text: string) => text.replace(/`([^`]+)`/g, '$1');
