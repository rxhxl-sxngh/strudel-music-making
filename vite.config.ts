import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { offline } from './scripts/offlinePlugin.ts';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Leaves out the parts of Strudel's packages this app never uses.
 * Their published bundles are single files, so the bundler can't do it alone:
 * the entry points below go to the packages' own sources instead.
 */
function slimStrudel(): Plugin {
  const editor = at('./node_modules/@strudel/codemirror/');
  const entries: Record<string, string> = {
    '@strudel/codemirror': `${editor}codemirror.mjs`,
    // The instrument player, without the separate .sf2 file reader.
    '@strudel/soundfonts': at('./node_modules/@strudel/soundfonts/fontloader.mjs'),
    // Only loaded by the code generator when it is asked for source maps, which Strudel never does.
    'source-map': '\0empty',
  };
  const unusedParts = /^\.\/(autocomplete|tooltip|keybindings)\.mjs$/;
  const otherThemes = /^\.\/themes\/(?!strudel-theme|theme-helper)/;
  return {
    name: 'slim-strudel',
    enforce: 'pre',
    resolveId(id, importer) {
      if (entries[id]) return entries[id];
      if (!importer?.replaceAll('\\', '/').includes('/@strudel/codemirror/')) return;
      if (unusedParts.test(id)) return at('./src/slimEditor.ts');
      if (otherThemes.test(id)) return `${editor}themes/strudel-theme.mjs`;
    },
    load: (id) => (id === '\0empty' ? 'export {}' : undefined),
  };
}

// A relative base keeps the build working on GitHub Pages under /<repo>/
// as well as on a custom domain or any other static host.
export default defineConfig({
  base: './',
  plugins: [slimStrudel(), offline()],
  // The dev server bundles packages ahead of time without the plugin above, so keep these out of that.
  optimizeDeps: { exclude: ['@strudel/codemirror', '@strudel/soundfonts'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
});
