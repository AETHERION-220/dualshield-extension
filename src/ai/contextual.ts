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

  const findings: Finding[] = [];
  for (const item of parseItems(result.text)) {
    const category = item.category as Category;
    if (!AI_CATEGORIES.includes(category) || !item.text || item.text.length < 3) continue;
    // Map the AI's substring back to exact positions in the original text.
    let from = 0;
    let start: number;
    while ((start = text.indexOf(item.text, from)) !== -1) {
      findings.push({ category, start, end: start + item.text.length, value: item.text, source: 'ai' });
      from = start + item.text.length;
    }
  }
  return { engine: result.engine, findings };
}
