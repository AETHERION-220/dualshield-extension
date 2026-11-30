import type { Category, Finding } from './detectors';

/**
 * Assigns a stable token to each distinct sensitive value:
 * the same card twice becomes [CARD_1] both times, another card [CARD_2].
 * The map stays in memory on the device; it is never sent anywhere.
 */
export function assignTokens(findings: Finding[]): Map<string, string> {
  const tokens = new Map<string, string>();
  const counters = new Map<Category, number>();
  for (const f of findings) {
    if (tokens.has(f.value)) continue;
    const n = (counters.get(f.category) ?? 0) + 1;
    counters.set(f.category, n);
    tokens.set(f.value, `[${f.category}_${n}]`);
  }
  return tokens;
}

/** Replaces every finding with its token. Works from the end so offsets stay valid. */
export function redact(text: string, findings: Finding[]): { text: string; tokens: Map<string, string> } {
  const tokens = assignTokens(findings);
  let out = text;
  for (const f of [...findings].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, f.start) + tokens.get(f.value)! + out.slice(f.end);
  }
  return { text: out, tokens };
}
