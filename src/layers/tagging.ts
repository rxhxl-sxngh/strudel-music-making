import type { Layer } from './parseLayers.ts';
import { expressionIn, programOf } from './structure.ts';

/*
 * Marks what each layer plays while the code runs. Strudel tells where in the
 * code an event's strings are, but not which layer it is for: two layers can
 * share a string, and note(60) has none. So before the code runs, every
 * expression that makes a layer is wrapped in a call that tags its events. This
 * happens in Strudel's own transpiler, so offsets into the code still hold.
 */

type Node = any;

/** Global function that the wrapped code calls: (index of the layer, what its code gave). */
export const TAG = '__layer';

/** Wraps the layers' expressions in this syntax tree. */
export function wrapLayers(code: string, program: Node, layers: Layer[]): void {
  const wanted = new Map<string, number>();
  layers.forEach((l, i) => {
    const own = l.sites ? undefined : expressionIn(programOf(code)?.body, l.start, l.end);
    for (const [start, end] of l.sites ?? (own ? [[own.start, own.end]] : [])) wanted.set(`${start}-${end}`, i);
  });
  const walk = (node: Node) => {
    for (const key in node) {
      const value = node[key];
      if (!value || typeof value !== 'object') continue;
      if (Array.isArray(value)) value.forEach((n, i) => n && typeof n.type === 'string' && (value[i] = visit(n, node, key)));
      else if (typeof value.type === 'string') node[key] = visit(value, node, key);
    }
  };
  const visit = (node: Node, parent: Node, key: string): Node => {
    walk(node);
    const layer = wanted.get(`${node.start}-${node.end}`);
    // Other things can span the same stretch: a statement, a property such as `{ drums }`, and the names in it.
    const isValue = !/Statement|Declaration|Declarator|Property|SpreadElement|TemplateElement|Pattern$/.test(node.type) && !(parent.type === 'Property' && key === 'key');
    if (layer === undefined || !isValue) return node;
    if (parent.type === 'Property') parent.shorthand = false;
    return { type: 'CallExpression', callee: { type: 'Identifier', name: TAG }, arguments: [{ type: 'Literal', value: layer, raw: String(layer) }, node], optional: false };
  };
  walk(program);
}

/** A plugin for Strudel's transpiler. `current` gives the code about to run and its layers. */
export const taggingPlugin = (current: () => { code: string; layers: Layer[] } | null) => ({
  walk: ({ input }: { input: string }) => ({
    enter(node: Node) {
      if (node.type !== 'Program') return;
      const running = current();
      // Previews and quests run code of their own through the same transpiler.
      if (running?.code === input) wrapLayers(input, node, running.layers);
    },
  }),
});
