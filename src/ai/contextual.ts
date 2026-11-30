/**
 * EF-03: Gemini Nano finds what regex cannot — person names, addresses,
 * internal company info. Raw text, so it runs ONLY_ON_DEVICE via the router.
 */
import { runAI, type AIOptions } from './router';
import type { Category, Finding } from '../rules/detectors';
import type { DetectContextualResponse } from '../shared/messages';

const AI_CATEGORIES: Category[] = ['NAME', 'ADDRESS', 'INTERNAL'];

function buildPrompt(text: string): string {
  return [
    'You are a privacy filter. Find sensitive items in the text below.',
    'Only these categories: NAME (a real person name), ADDRESS (postal address),',
    'INTERNAL (confidential company info: project code names, internal URLs, revenue figures, client names).',
    'Answer ONLY with a JSON array, no prose, like:',
    '[{"category":"NAME","text":"exact substring"}]',
    'Return [] if nothing is sensitive.',
    '---',
    text,
  ].join('\n');
}

/** Extracts the JSON array even if the model wraps it in ``` fences. */
function parseItems(answer: string): { category: string; text: string }[] {
  const json = answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1);
  try {
    const items = JSON.parse(json);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function detectContextual(text: string, ai: AIOptions = {}): Promise<DetectContextualResponse> {
  const result = await runAI('raw-outgoing', buildPrompt(text), ai);
  if (!result) return { engine: 'rules-only', findings: [] };

  // Positions of tokens we already inserted ([CARD_1]…): the AI must never flag them.
  const tokenRanges = [...text.matchAll(/\[+[A-Z_]+_\d+\]+/g)].map((m) => [m.index!, m.index! + m[0].length]);
  const insideToken = (s: number, e: number) => tokenRanges.some(([a, b]) => s < b && a < e);

  const findings: Finding[] = [];
  for (const item of parseItems(result.text)) {
    const category = item.category as Category;
    if (!AI_CATEGORIES.includes(category) || typeof item.text !== 'string' || item.text.trim().length < 3) continue;
    if (/[[\]]|^[A-Z_]+_\d+$/.test(item.text)) continue; // looks like one of our tokens
    // Map the AI's substring back to exact positions in the original text.
    let from = 0;
    let start: number;
    while ((start = text.indexOf(item.text, from)) !== -1) {
      const end = start + item.text.length;
      if (!insideToken(start, end)) {
        findings.push({ category, start, end, value: item.text, source: 'ai' });
      }
      from = end;
    }
  }
  return { engine: result.engine, findings };
}
