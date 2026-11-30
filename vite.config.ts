import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.ts';

// CRXJS bundles every extension entry point (side panel, service worker,
// content script) so no remote code is ever loaded (Manifest V3 rule).
export default defineConfig({
  plugins: [crx({ manifest })],
  build: { target: 'chrome139', sourcemap: false },
});
