import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

// Sites where the outgoing shield watches input fields (EF-01).
// Kept explicit instead of <all_urls> to respect least privilege (ENF-04).
const PROTECTED_SITES = [
  'https://chatgpt.com/*',
  'https://gemini.google.com/*',
  'https://claude.ai/*',
  'https://mail.google.com/*',
];

export default defineManifest({
  manifest_version: 3,
  name: 'DualShield',
  description: 'Stops sensitive data leaks and flags phishing. Raw data stays on-device.',
  version: pkg.version,
  minimum_chrome_version: '139',
  icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
  action: {
    default_title: 'Open DualShield',
    default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' },
  },
  side_panel: { default_path: 'src/sidepanel/index.html' },
  background: { service_worker: 'src/background/service-worker.ts', type: 'module' },
  // activeTab + scripting: read the open page ONLY when the user asks for a scan.
  permissions: ['sidePanel', 'storage', 'activeTab', 'scripting'],
  host_permissions: PROTECTED_SITES,
  content_scripts: [
    {
      matches: PROTECTED_SITES,
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
});
