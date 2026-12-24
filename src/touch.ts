/** True on phones and tablets, where the main pointer is a finger. */
export const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** How to play, in words that fit the device: there is no Ctrl key on a phone. */
export const playKey = isTouch ? 'tap ▶' : 'Ctrl+Enter';

/** Put the cursor in the editor, except on touch, where focus would pop the keyboard up over the page. */
export function focusUnlessTouch(view: { focus(): void }) {
  if (!isTouch) view.focus();
}
