/**
 * Incoming shield heuristics (EF-08, EF-09): no AI, always available.
 * Scores a page or email and explains the verdict in plain language.
 */

export interface LinkInfo {
  text: string; // what the user sees
  href: string; // where the link really goes
}

export interface PageSnapshot {
  url: string;
  title: string;
  text: string; // visible text (email body or page), analysed locally only
  links: LinkInfo[];
  sender?: { name: string; email: string }; // emails only
  hasPasswordField: boolean;
}

export type RiskLevel = 'safe' | 'suspicious' | 'dangerous';

export interface Signal {
  code: string;
  weight: number;
  reason: string; // plain-language sentence shown to the user
  domain?: string; // suspicious domain involved, if any
}

export interface Verdict {
  level: RiskLevel;
  score: number;
  reasons: string[]; // 2 to 4 short sentences (EF-08)
  signals: Signal[];
}

// ---------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------

/** Brands often impersonated, with their real domains. */
export const BRANDS: Record<string, string[]> = {
  paypal: ['paypal.com'],
  google: ['google.com', 'gmail.com', 'youtube.com', 'google.cd'],
  microsoft: ['microsoft.com', 'live.com', 'outlook.com', 'office.com'],
  apple: ['apple.com', 'icloud.com'],
  amazon: ['amazon.com', 'amazon.fr', 'amazon.co.uk'],
  facebook: ['facebook.com', 'meta.com'],
  instagram: ['instagram.com'],
  whatsapp: ['whatsapp.com'],
  netflix: ['netflix.com'],
  linkedin: ['linkedin.com'],
  dhl: ['dhl.com'],
  binance: ['binance.com'],
  coinbase: ['coinbase.com'],
  vodacom: ['vodacom.cd', 'vodacom.com'],
  airtel: ['airtel.com', 'airtel.cd'],
  rawbank: ['rawbank.com'],
};

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu']);

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** "login.paypal.co.uk" -> "paypal.co.uk" (good enough without a full suffix list). */
export function registrableDomain(host: string): string {
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const tld = parts[parts.length - 1];
  const sld = parts[parts.length - 2];
  const take = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return parts.slice(-take).join('.');
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/** Undo common visual tricks: paypa1 -> paypal, rnicrosoft -> microsoft. */
function unconfuse(label: string): string {
  return label
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/-/g, '');
}

const isOfficial = (domain: string) => Object.values(BRANDS).some((list) => list.includes(domain));

/** Returns the brand a host imitates, or null if it looks legitimate. */
export function lookalikeBrand(host: string): string | null {
  if (!host) return null;
  const domain = registrableDomain(host);
  if (isOfficial(domain)) return null;
  const label = domain.split('.')[0];
  const clean = unconfuse(label);
  for (const brand of Object.keys(BRANDS)) {
    if (clean === brand) return brand; // paypa1.com
    if (label.includes(brand) || clean.includes(brand)) return brand; // paypal-secure.xyz
    const dist = levenshtein(clean, brand);
    if (brand.length >= 6 && dist === 1) return brand; // micosoft.com
    if (brand.length >= 8 && dist === 2) return brand;
    // paypal.com.account-check.xyz: brand domain used as a subdomain
    if (BRANDS[brand].some((official) => host.startsWith(official + '.') || host.includes('.' + official + '.'))) {
      return brand;
    }
  }
  return null;
}

const IP_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const URL_LIKE = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:?#]\S*)?$/i;

// ---------------------------------------------------------------------------
// Text signals
// ---------------------------------------------------------------------------

const URGENCY =
  /\b(?:urgent|immediately|within (?:24|48) hours|account (?:will be )?(?:suspended|locked|closed|disabled)|final (?:notice|warning)|act now|verify now|last chance|immédiatement|suspendu|bloqué|dernier avertissement)\b/i;

const CREDENTIALS =
  /\b(?:password|passcode|pin code|login details|sign in to (?:verify|confirm)|verify your (?:account|identity)|confirm your (?:account|identity|details|payment)|card number|cvv|security code|mot de passe|identifiants|vérifiez votre compte)\b/i;

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export function analyzePage(page: PageSnapshot): Verdict {
  const signals: Signal[] = [];
  const add = (s: Signal) => {
    if (!signals.some((x) => x.code === s.code && x.domain === s.domain)) signals.push(s);
  };

  // 1. The page itself, and every link: punycode, IP address, lookalike.
  const hosts = new Set<string>();
  const pageHost = page.url.startsWith('http') ? hostnameOf(page.url) : '';
  if (pageHost) hosts.add(pageHost);
  for (const link of page.links) {
    const h = hostnameOf(link.href);
    if (h) hosts.add(h);
  }
  for (const h of hosts) {
    if (h.split('.').some((label) => label.startsWith('xn--'))) {
      add({ code: 'punycode', weight: 3, domain: h, reason: `The address ${h} uses look-alike letters from another alphabet.` });
    }
    if (IP_HOST.test(h)) {
      add({ code: 'ip-link', weight: 2, domain: h, reason: `A link points to a bare number (${h}) instead of a normal website name.` });
    }
    const brand = lookalikeBrand(h);
    if (brand) {
      add({ code: 'lookalike', weight: 3, domain: h, reason: `${h} pretends to be ${brand[0].toUpperCase() + brand.slice(1)} but is not its real website.` });
    }
  }

  // 2. Deceptive links: the visible text shows one site, the link goes elsewhere.
  for (const link of page.links) {
    const shown = link.text.trim();
    if (!URL_LIKE.test(shown)) continue;
    const shownHost = hostnameOf(shown.startsWith('http') ? shown : `https://${shown}`);
    const realHost = hostnameOf(link.href);
    if (shownHost && realHost && registrableDomain(shownHost) !== registrableDomain(realHost)) {
      add({ code: 'deceptive-link', weight: 3, domain: realHost, reason: `A link shows "${shownHost}" but really opens ${realHost}.` });
    }
  }

  // 3. Sender: a brand name in the display name, but an unrelated email domain.
  if (page.sender?.email) {
    const senderDomain = registrableDomain(page.sender.email.split('@')[1]?.toLowerCase() ?? '');
    const lookalike = lookalikeBrand(senderDomain);
    const claimed = Object.keys(BRANDS).find((b) => page.sender!.name.toLowerCase().includes(b));
    if (lookalike) {
      add({ code: 'sender-lookalike', weight: 3, domain: senderDomain, reason: `The sender's address (${senderDomain}) imitates ${lookalike}.` });
    } else if (claimed && !BRANDS[claimed].includes(senderDomain)) {
      add({ code: 'sender-mismatch', weight: 2, domain: senderDomain, reason: `The sender claims to be ${page.sender.name} but writes from ${senderDomain}.` });
    }
  }

  // 4. Pressure and credential requests in the text.
  if (URGENCY.test(page.text)) {
    add({ code: 'urgency', weight: 1, reason: 'The message pushes you to act fast, a classic pressure trick.' });
  }
  if (CREDENTIALS.test(page.text) || page.hasPasswordField) {
    const dangerousContext = signals.some((s) => s.weight >= 3);
    add({
      code: 'credentials',
      weight: dangerousContext ? 3 : 1,
      reason: 'It asks for your password, card or personal details.',
    });
  }

  const score = signals.reduce((sum, s) => sum + s.weight, 0);
  const level: RiskLevel = score >= 5 ? 'dangerous' : score >= 2 ? 'suspicious' : 'safe';

  const reasons = [...signals].sort((a, b) => b.weight - a.weight).slice(0, 4).map((s) => s.reason);
  if (reasons.length < 2) {
    const reassurance = [
      'No look-alike website addresses were found.',
      'Links go where they say they go.',
    ];
    reasons.push(...reassurance.slice(0, 2 - reasons.length));
  }
  return { level, score, reasons, signals };
}
