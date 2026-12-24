import { defaultKeymap } from '@codemirror/commands';
import { Facet, Prec, type Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';

/*
 * Stands in for the parts of @strudel/codemirror this app never turns on: the
 * function reference behind autocomplete and tooltips, and the Vim, Emacs and
 * VS Code key maps. Those are most of the package's download.
 * vite.config.ts swaps this file in. To offer one of them, take it off the list there.
 */

interface Actions {
  onEvaluate?: () => void;
  onStop?: () => void;
}

export const editorActions = Facet.define<Actions, Actions>({ combine: (values) => values[0] ?? {} });

export const keybindings = (): Extension => Prec.high(keymap.of(defaultKeymap));

export const isAutoCompletionEnabled = (): Extension => [];
export const isTooltipEnabled = (): Extension => [];
