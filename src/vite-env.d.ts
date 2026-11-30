/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Minimal typing for Chrome's built-in Prompt API (Gemini Nano).
type LanguageModelAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
declare const LanguageModel:
  | {
      availability(options?: unknown): Promise<LanguageModelAvailability>;
    }
  | undefined;

// App Check reads this global to enable its debug provider.
declare var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
