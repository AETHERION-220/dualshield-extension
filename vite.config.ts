import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.ts';

// CRXJS bundles every extension entry point (side panel, service worker,
// content script) so no remote code is ever loaded (Manifest V3 rule).
export default defineConfig({
  plugins: [crx({ manifest })],
  build: {
    target: 'chrome139',
    sourcemap: false,
    // The demo page is not referenced by the manifest, so declare it explicitly.
    rollupOptions: {
      input: { demo: 'src/demo/index.html' },
      // Stable file names (no hashes): a rebuild never breaks the extension
      // already loaded in Chrome, which keeps referring to the same files.
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
