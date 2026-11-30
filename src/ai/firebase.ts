import { initializeApp } from 'firebase/app';
import { initializeAppCheck, CustomProvider } from 'firebase/app-check';
import { getAI, GoogleAIBackend } from 'firebase/ai';

// Firebase web config: public identifiers, read from .env at build time.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseApp = initializeApp(firebaseConfig);

// App Check proves requests come from this extension (ENF-05).
// reCAPTCHA cannot load inside an extension (no remote scripts in MV3),
// so we use the debug provider, accepted for the hackathon. The debug token
// must be set on the global scope BEFORE initializeAppCheck is called.
const debugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
if (debugToken) {
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
}

initializeAppCheck(firebaseApp, {
  // Never used while the debug token is set; it only satisfies the API.
  provider: new CustomProvider({
    getToken: () => Promise.reject(new Error('No production App Check provider configured')),
  }),
  isTokenAutoRefreshEnabled: true,
});

// Firebase AI Logic with the free Gemini Developer API backend.
export const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
