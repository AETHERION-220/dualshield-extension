/**
 * EF-16 — the visible hybrid features. Both run PREFER_ON_DEVICE: Gemini Nano
 * when ready, otherwise the cloud. They only ever receive minimal or masked data.
 */
import { runAI, type AIResult } from './router';
import type { Verdict } from '../rules/phishing';

/**
 * Builds the ONLY text "Explain this threat" may send: our own plain-language
 * reasons and the suspicious domains. Never the email or page content.
 */
export function explainPayload(verdict: Verdict): string {
  const domains = [...new Set(verdict.signals.map((s) => s.domain).filter(Boolean))];
  return [
    `Risk level: ${verdict.level}.`,
    `Warning signs found by local checks:`,
    ...verdict.reasons.map((r) => `- ${r}`),
    domains.length ? `Suspicious domains: ${domains.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function explainThreat(verdict: Verdict, allowCloud: boolean): Promise<AIResult & { sent: string }> {
  const sent = explainPayload(verdict);
  const prompt = [
    'You help non-technical people stay safe online.',
    'Based only on these warning signs, explain in 3 short sentences what the danger is,',
    'then give 2 concrete things to do now. Plain English, no jargon.',
    '---',
    sent,
  ].join('\n');
  const result = await runAI('url-only', prompt, { allowCloud });
  if (!result) throw new Error('No AI engine available');
  return { ...result, sent };
}

/** "Rewrite safely": rephrases text that is ALREADY masked ([CARD_1] tokens kept). */
export async function rewriteSafely(maskedText: string, allowCloud: boolean): Promise<AIResult & { sent: string }> {
  const prompt = [
    'Rewrite the message below so it can be shared safely and still makes sense.',
    'Keep every token in square brackets exactly as is (for example [CARD_1]).',
    'Return only the rewritten message.',
    '---',
    maskedText,
  ].join('\n');
  const result = await runAI('redacted-text', prompt, { allowCloud });
  if (!result) throw new Error('No AI engine available');
  return { ...result, sent: maskedText };
}
