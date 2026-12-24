import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** Names the editor for screen readers, with the keys that everybody else finds as buttons or by dragging. */
export function describeEditor(view: EditorView) {
  const attributes = EditorView.contentAttributes.of({
    'aria-label': 'Code of your song',
    'aria-description':
      'Control Enter plays it, Control period stops it. On a number, Alt equals and Alt minus change it. F1 explains the function at the cursor. Tab leaves the editor.',
  });
  view.dispatch({ effects: StateEffect.appendConfig.of(attributes) });
}
