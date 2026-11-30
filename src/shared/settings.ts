/**
 * User settings (EF-14), stored in chrome.storage.local only (ENF-02).
 */
import type { Category } from '../rules/detectors';

export const SITES = {
  'chatgpt.com': 'ChatGPT',
  'gemini.google.com': 'Gemini',
  'claude.ai': 'Claude',
  'mail.google.com': 'Gmail',
} as const;
export type Site = keyof typeof SITES;

export const RULE_CATEGORIES: Category[] = ['API_KEY', 'PASSWORD', 'CARD', 'IBAN', 'EMAIL', 'PHONE'];

export interface Settings {
  sites: Record<Site, boolean>;
  categories: Record<Category, boolean>;
  /** Explicit consent for cloud fallback (masked text, warning signs, domains only). */
  allowCloud: boolean;
  /** Use Gemini Nano when available. Off = cloud for masked data, rules for raw data. */
  useOnDevice: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sites: { 'chatgpt.com': true, 'gemini.google.com': true, 'claude.ai': true, 'mail.google.com': true },
  categories: {
    API_KEY: true,
    PASSWORD: true,
    CARD: true,
    IBAN: true,
    EMAIL: true,
    PHONE: true,
    NAME: true,
    ADDRESS: true,
    INTERNAL: true,
  },
  allowCloud: false, // privacy by default: the user opts in
  useOnDevice: true,
};

export async function loadSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  const s = (settings ?? {}) as Partial<Settings>;
  return {
    sites: { ...DEFAULT_SETTINGS.sites, ...s.sites },
    categories: { ...DEFAULT_SETTINGS.categories, ...s.categories },
    allowCloud: s.allowCloud ?? DEFAULT_SETTINGS.allowCloud,
    useOnDevice: s.useOnDevice ?? DEFAULT_SETTINGS.useOnDevice,
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ settings });
}

export function enabledCategories(settings: Settings): Set<Category> {
  return new Set(
    (Object.entries(settings.categories) as [Category, boolean][]).filter(([, on]) => on).map(([c]) => c),
  );
}
