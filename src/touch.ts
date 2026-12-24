/** True on phones and tablets, where the main pointer is a finger. */
export const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** How to play, in words that fit the device: there is no Ctrl key on a phone. */
export const playKey = isTouch ? 'tap ▶' : 'Ctrl+Enter';

/** The same, as the instruction in the middle of a sentence. */
export const pressPlay = isTouch ? 'tap ▶' : 'press Ctrl+Enter';

/** The one-column layout. Keep in step with the phone section of style.css. */
export const phoneLayout =
  typeof matchMedia === 'function' ? matchMedia('(max-width: 800px), (max-height: 500px)') : undefined;

/** Put the cursor in the editor, except on touch, where focus would pop the keyboard up over the page. */
export function focusUnlessTouch(view: { focus(): void }) {
  if (!isTouch) view.focus();
}
