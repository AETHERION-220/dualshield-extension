/**
 * Outgoing shield (EF-01..EF-04): watches what the user types or pastes into
 * chat boxes and email editors, highlights sensitive data, offers "Mask all".
 *
 * Privacy: the raw text is analysed here (rules) and, if Gemini Nano is ready,
 * by the side panel ONLY_ON_DEVICE. It is never sent to any server.
 */
import { detectWithRules, mergeFindings, type Finding } from '../rules/detectors';
import { assignTokens } from '../rules/redact';
import type { Engine } from '../ai/router';
import type { DetectContextualRequest, DetectContextualResponse } from '../shared/messages';
import { AlertWidget } from './widget';
import { isTextField, snapshot, type EditableElement } from './text-map';
import { DEFAULT_SETTINGS, SITES, enabledCategories, loadSettings, type Settings, type Site } from '../shared/settings';

const HIGHLIGHT_NAME = 'dualshield-sensitive';
const DEBOUNCE_MS = 250;

let current: { el: EditableElement; findings: Finding[]; engine: Engine } | null = null;
const ignored = new WeakMap<EditableElement, Set<string>>(); // values the user chose to keep
let timer: number | undefined;
let scanId = 0;
let aiBusy = false;
let aiPending: EditableElement | null = null;
let lastAiText = '';

/** Debounced scan: waits for a short pause in typing (keeps typing smooth, ENF-06). */
function schedule(el: EditableElement): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => scan(el).catch((e) => console.debug('[DualShield]', e)), DEBOUNCE_MS);
}

const widget = new AlertWidget({ onMask: maskAll, onIgnore: ignoreAll });

// Settings (EF-14): which sites are protected and which categories are active.
let settings: Settings = DEFAULT_SETTINGS;
void loadSettings().then((s) => (settings = s));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) void loadSettings().then((s) => (settings = s));
});

/** The demo page (an extension page) is always protected. */
function siteEnabled(): boolean {
  const site = (Object.keys(SITES) as Site[]).find((s) => location.hostname === s);
  return site ? settings.sites[site] : true;
}

// Highlight colour, applied without touching the site's DOM (CSS Custom Highlight API).
const style = document.createElement('style');
style.textContent = `::highlight(${HIGHLIGHT_NAME}) { background: #ffd54f; color: #000; text-decoration: underline wavy #b42318; }`;
document.documentElement.append(style);

/** Returns the editable field behind an input event, if any. */
function editableFrom(event: Event): EditableElement | null {
  const target = event.composedPath()[0];
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLElement && target.isContentEditable) {
    // Climb to the editing host (the root contenteditable element).
    let host: HTMLElement = target;
    while (host.parentElement?.isContentEditable) host = host.parentElement;
    return host;
  }
  return null;
}

function clearHighlights(): void {
  CSS.highlights?.delete(HIGHLIGHT_NAME);
}

function render(el: EditableElement, findings: Finding[], engine: Engine): void {
  current = { el, findings, engine };
  if (findings.length === 0) {
    clearHighlights();
    widget.hide();
    el.style.removeProperty('outline');
    return;
  }

  if (isTextField(el)) {
    // A <textarea> cannot highlight ranges: outline the whole field instead.
    el.style.outline = '3px solid #b42318';
  } else if (CSS.highlights) {
    const snap = snapshot(el);
    const ranges = findings.map((f) => snap.rangeFor(f.start, f.end)).filter((r): r is Range => !!r);
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
  }
  widget.show(el, findings, engine);
}

/** Rules first (instant), then Gemini Nano on-device if available (async). */
async function scan(el: EditableElement): Promise<void> {
  const id = ++scanId;
  if (!siteEnabled()) return render(el, [], 'rules-only');
  const { text } = snapshot(el);
  const skip = ignored.get(el);
  const active = enabledCategories(settings);
  const keep = (f: Finding) => !skip?.has(f.value) && active.has(f.category);

  const ruleFindings = detectWithRules(text, active).filter(keep);
  // Keep the last AI verdict on screen while the text has not changed.
  if (current?.el === el && current.engine !== 'rules-only' && lastAiText === text) return;
  render(el, ruleFindings, 'rules-only');

  if (text.trim().length < 20) return; // too short for contextual AI
  // One on-device request at a time: Gemini Nano can take several seconds.
  if (aiBusy) {
    aiPending = el;
    return;
  }
  aiBusy = true;
  const request: DetectContextualRequest = { type: 'detect-contextual', text };
  let response: DetectContextualResponse | undefined;
  try {
    response = await chrome.runtime.sendMessage(request);
  } catch {
    response = undefined; // side panel closed: stay in "Rules only" mode (ENF-07)
  } finally {
    aiBusy = false;
    if (aiPending) {
      const next = aiPending;
      aiPending = null;
      schedule(next);
    }
  }
  // Ignore stale answers: the text changed while the AI was thinking.
  if (id !== scanId || snapshot(el).text !== text || !response || response.engine === 'rules-only') return;
  lastAiText = text;
  // Defence in depth: never accept an AI finding that touches one of our tokens.
  const tokens = [...text.matchAll(/\[+[A-Z_]+_\d+\]+/g)].map((m) => [m.index!, m.index! + m[0].length]);
  const outsideTokens = (f: Finding) => !tokens.some(([a, b]) => f.start < b && a < f.end);
  const all = mergeFindings([...ruleFindings, ...response.findings.filter(keep).filter(outsideTokens)]);
  render(el, all, response.engine);
}

/** Replaces the selected range or textarea slice in a way the site's editor understands. */
function replaceSlice(el: EditableElement, start: number, end: number, token: string): boolean {
  if (isTextField(el)) {
    el.focus();
    el.setSelectionRange(start, end);
    return document.execCommand('insertText', false, token) || setNativeValue(el, start, end, token);
  }
  const range = snapshot(el).rangeFor(start, end);
  if (!range) return false;
  el.focus();
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  return document.execCommand('insertText', false, token);
}

/** Fallback for textareas controlled by React: set value + fire "input". */
function setNativeValue(el: HTMLTextAreaElement | HTMLInputElement, start: number, end: number, token: string): boolean {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, el.value.slice(0, start) + token + el.value.slice(end));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

function maskAll(): void {
  if (!current) return;
  const { el, findings } = current;
  const tokens = assignTokens(findings);
  let masked = 0;
  // Each detected occurrence is replaced exactly once (never a token itself).
  const budget = new Map<string, number>();
  for (const f of findings) budget.set(f.value, (budget.get(f.value) ?? 0) + 1);

  // Replace one item at a time, from the end, re-reading the text each time:
  // rich editors may rebuild their DOM after every edit.
  for (let guard = 0; guard < 100; guard++) {
    const { text } = snapshot(el);
    const remaining = [...budget]
      .filter(([, n]) => n > 0)
      .map(([value]) => ({ value, start: lastOutsideTokens(text, value) }))
      .filter((x) => x.start !== -1)
      .sort((a, b) => b.start - a.start);
    if (remaining.length === 0) break;
    const { value, start } = remaining[0];
    if (!replaceSlice(el, start, start + value.length, tokens.get(value)!)) break;
    budget.set(value, budget.get(value)! - 1);
    masked++;
  }
  void addToStat('leaksPrevented', masked);
  // Keep the masked version (tokens only, no raw values) for "Rewrite safely".
  if (masked > 0) void chrome.storage.local.set({ lastMaskedText: snapshot(el).text.slice(0, 4000) });
  clearHighlights();
  widget.hide();
  el.style.removeProperty('outline');
  current = null;
}

/** Last position of `value` that is not inside a token like [CARD_1]. */
function lastOutsideTokens(text: string, value: string): number {
  const tokens = [...text.matchAll(/\[+[A-Z_]+_\d+\]+/g)].map((m) => [m.index!, m.index! + m[0].length]);
  for (let i = text.lastIndexOf(value); i !== -1; i = i > 0 ? text.lastIndexOf(value, i - 1) : -1) {
    const end = i + value.length;
    if (!tokens.some(([a, b]) => i < b && a < end)) return i;
  }
  return -1;
}

function ignoreAll(): void {
  if (!current) return;
  const set = ignored.get(current.el) ?? new Set<string>();
  current.findings.forEach((f) => set.add(f.value));
  ignored.set(current.el, set);
  render(current.el, [], 'rules-only');
}

/** Local statistics only (ENF-02): chrome.storage.local, never synced. */
async function addToStat(key: string, n: number): Promise<void> {
  if (n <= 0) return;
  const stored = await chrome.storage.local.get(key);
  await chrome.storage.local.set({ [key]: ((stored[key] as number) ?? 0) + n });
}

// Typing: wait for a short pause before scanning (keeps typing smooth, ENF-06).
document.addEventListener(
  'input',
  (event) => {
    const el = editableFrom(event);
    if (el) schedule(el);
  },
  true,
);

// Pasting (EF-05): some editors insert pasted text later and silently,
// so check shortly after the paste as well.
document.addEventListener(
  'paste',
  (event) => {
    const el = editableFrom(event);
    if (!el) return;
    setTimeout(() => schedule(el), 50);
    setTimeout(() => schedule(el), 400);
  },
  true,
);

// Rich editors (e.g. Gemini) can change their content without firing "input".
// Watch the focused field's DOM directly, so detection never depends on luck.
let observed: EditableElement | null = null;
const observer = new MutationObserver(() => observed && schedule(observed));
document.addEventListener(
  'focusin',
  (event) => {
    const el = editableFrom(event);
    if (!el || el === observed || isTextField(el)) return;
    observer.disconnect();
    observed = el;
    observer.observe(el, { childList: true, subtree: true, characterData: true });
  },
  true,
);

console.info('[DualShield] outgoing shield active on', location.hostname);

// Keep the bubble next to its field when the page scrolls or resizes.
window.addEventListener('resize', () => current && render(current.el, current.findings, current.engine));
