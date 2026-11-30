/**
 * Rules engine: regex + checksums, no AI, always available (even offline).
 * Runs on raw text locally; nothing here ever touches the network.
 */

export type Category =
  | 'API_KEY'
  | 'PASSWORD'
  | 'CARD'
  | 'IBAN'
  | 'EMAIL'
  | 'PHONE'
  // Contextual categories, found by Gemini Nano on-device (EF-03):
  | 'NAME'
  | 'ADDRESS'
  | 'INTERNAL';

export interface Finding {
  category: Category;
  start: number; // index of the first character in the text
  end: number; // index just after the last character
  value: string;
  source: 'rules' | 'ai';
}

/** Human-friendly labels for the UI. */
export const CATEGORY_LABEL: Record<Category, string> = {
  API_KEY: 'API key / token',
  PASSWORD: 'Password',
  CARD: 'Card number',
  IBAN: 'IBAN',
  EMAIL: 'Email',
  PHONE: 'Phone number',
  NAME: 'Person name',
  ADDRESS: 'Address',
  INTERNAL: 'Internal info',
};

// ---------------------------------------------------------------------------
// Checksums: they turn "looks like a number" into "is really a card / IBAN".
// ---------------------------------------------------------------------------

/** Luhn check: the checksum every real payment card number satisfies. */
export function isLuhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** IBAN mod-97 check (ISO 13616): valid IBANs give a remainder of 1. */
export function isIbanValid(iban: string): boolean {
  const compact = iban.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const n = ch >= 'A' ? (ch.charCodeAt(0) - 55).toString() : ch;
    for (const digit of n) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

// ---------------------------------------------------------------------------
// Patterns. Each rule returns the exact slice to mask (group 1 when present).
// ---------------------------------------------------------------------------

interface Rule {
  category: Category;
  pattern: RegExp; // must use the "g" flag
  /** Optional extra check on the matched value (e.g. a checksum). */
  validate?: (value: string) => boolean;
}

const RULES: Rule[] = [
  // --- API keys and tokens: well-known prefixes, then a generic "key = value".
  { category: 'API_KEY', pattern: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g }, // "sk-" style secret keys
  { category: 'API_KEY', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g }, // Google
  { category: 'API_KEY', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g }, // GitHub
  { category: 'API_KEY', pattern: /\bAKIA[0-9A-Z]{16}\b/g }, // AWS access key
  { category: 'API_KEY', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g }, // Slack
  { category: 'API_KEY', pattern: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g }, // Stripe
  { category: 'API_KEY', pattern: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g }, // JWT
  {
    category: 'API_KEY',
    pattern: /\b(?:api[_-]?key|access[_-]?token|secret|token|bearer)\b["']?\s*[:=]?\s*["']?([A-Za-z0-9_\-.]{16,})/gi,
  },

  // --- Passwords: only when introduced by a keyword, otherwise too ambiguous.
  {
    category: 'PASSWORD',
    pattern: /\b(?:password|passwd|pwd|passcode|mot de passe|mdp)\b\s*(?:is|est|:|=)\s*["']?([^\s"']{4,})/gi,
  },

  // --- Payment cards: 13-19 digits, optional spaces/dashes, Luhn-valid.
  {
    category: 'CARD',
    pattern: /\b\d(?:[ -]?\d){12,18}\b/g,
    validate: (v) => isLuhnValid(v.replace(/[ -]/g, '')),
  },

  // --- IBAN: country code + check digits + up to 30 characters, mod-97 valid.
  {
    category: 'IBAN',
    pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g,
    validate: isIbanValid,
  },

  // --- Email: local part, "@", domain, dot, extension of 2+ letters.
  { category: 'EMAIL', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },

  // --- Phone: international (+243 81 234 5678) or national (081 234 5678).
  {
    category: 'PHONE',
    pattern: /(?<![\w+])(?:\+\d{1,3}[ .-]?|0)\d{1,4}(?:[ .-]?\d{2,4}){2,4}(?!\w)/g,
    validate: (v) => {
      const digits = v.replace(/\D/g, '').length;
      return digits >= 9 && digits <= 15;
    },
  },
];

/** A redaction token we inserted ourselves, like [CARD_1]: never re-detect it. */
const TOKEN = /^\[[A-Z_]+_\d+\]$/;

/** When two findings overlap, the most specific category wins. */
const PRIORITY: Category[] = ['API_KEY', 'PASSWORD', 'CARD', 'IBAN', 'EMAIL', 'PHONE', 'NAME', 'ADDRESS', 'INTERNAL'];

/** Keeps findings sorted by position, dropping overlaps by priority. */
export function mergeFindings(findings: Finding[]): Finding[] {
  const byPriority = [...findings].sort(
    (a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category) || a.start - b.start,
  );
  const kept: Finding[] = [];
  for (const f of byPriority) {
    const overlaps = kept.some((k) => f.start < k.end && k.start < f.end);
    if (!overlaps) kept.push(f);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/** Finds sensitive data with rules only. Typically well under 5 ms. */
export function detectWithRules(text: string, enabled?: ReadonlySet<Category>): Finding[] {
  const findings: Finding[] = [];
  for (const rule of RULES) {
    if (enabled && !enabled.has(rule.category)) continue;
    for (const match of text.matchAll(rule.pattern)) {
      // Use the capture group if the rule has one (e.g. the value after "password:").
      const value = match[1] ?? match[0];
      const offset = match[1] ? match[0].indexOf(match[1]) : 0;
      if (rule.validate && !rule.validate(value)) continue;
      if (TOKEN.test(value)) continue; // already masked, e.g. "password: [PASSWORD_1]"
      const start = (match.index ?? 0) + offset;
      findings.push({ category: rule.category, start, end: start + value.length, value, source: 'rules' });
    }
  }
  return mergeFindings(findings);
}
