import { defineConfig } from 'vite';

// A relative base keeps the build working on GitHub Pages under /<repo>/
// as well as on a custom domain or any other static host.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
});
