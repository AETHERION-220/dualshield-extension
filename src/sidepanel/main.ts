/**
 * Side panel: the main UI. It also hosts Gemini Nano, because the model must
 * be initialised after a user click, which only an extension page can receive.
 */
import {
  runAI,
  onDeviceStatus,
  warmUpOnDevice,
  onPrivacyReceipt,
  type Engine,
  type AIResult,
  type PrivacyReceipt,
} from '../ai/router';
import { detectContextual } from '../ai/contextual';
import { explainThreat, rewriteSafely } from '../ai/explain';
import { analyzePage, type PageSnapshot, type Verdict } from '../rules/phishing';
import { extractPage } from '../content/extract';
import type { ExtensionMessage, ExtractPageRequest } from '../shared/messages';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const ENGINE_LABEL: Record<Engine, string> = {
  'on-device': '💻 On-device',
  cloud: '☁️ Cloud',
  'rules-only': '📏 Rules only',
};

const LEVEL_LABEL = {
  safe: '✅ Safe',
  suspicious: '⚠️ Suspicious',
  dangerous: '⛔ Dangerous',
} as const;

/** Shows which engine handled the last request (EF-11). */
function showEngine(engine: Engine): void {
  const badge = $('#engine');
  badge.dataset.engine = engine;
  badge.textContent = `Engine: ${ENGINE_LABEL[engine]}`;
}

/** Runs an AI action on a button: disables it, shows result + engine + timing. */
async function runButton(button: HTMLButtonElement, out: HTMLElement, task: () => Promise<AIResult>): Promise<void> {
  button.disabled = true;
  out.textContent = 'Thinking…';
  const started = performance.now();
  try {
    const result = await task();
    showEngine(result.engine);
    out.textContent = `${result.text.trim()}\n\n(${ENGINE_LABEL[result.engine]} · ${Math.round(performance.now() - started)} ms)`;
  } catch (err) {
    out.textContent = `Could not get an answer: ${(err as Error).message}`;
    console.error('[DualShield]', err);
  } finally {
    button.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// On-device AI status and first-run setup (EF-12)
// ---------------------------------------------------------------------------

const NANO_HELP: Record<string, string> = {
  available: 'Ready. Raw text is analysed on this device and never leaves it.',
  downloadable: 'Click the button below to download Gemini Nano once (a few GB). Until then, DualShield uses rules, and the cloud only for masked data.',
  downloading: 'Downloading in the background. Meanwhile, rules protect you and the cloud handles masked data only.',
  unavailable: 'This device or browser cannot run Gemini Nano (needs Chrome 139+, 22 GB free disk, and a GPU with more than 4 GB or 16 GB RAM). DualShield still works with rules, and the cloud for masked data.',
};

async function refreshNanoStatus(): Promise<void> {
  const status = await onDeviceStatus();
  $('#nano-status').textContent = status;
  $('#nano-help').textContent = NANO_HELP[status] ?? '';
}

let warmUpStarted = false;
function startWarmUp(): void {
  // Must run inside a click handler (user gesture) to allow the download.
  if (warmUpStarted) return;
  warmUpStarted = true;
  warmUpOnDevice((fraction) => {
    $('#nano-status').textContent = `downloading ${Math.round(fraction * 100)}%`;
  })
    .then(refreshNanoStatus)
    .catch((err) => {
      warmUpStarted = false;
      console.warn('[DualShield] Gemini Nano warm-up failed', err);
    });
}

const SAMPLE = 'In one short sentence, explain why sharing [CARD_1] and [API_KEY_1] in a chat is risky.';

$<HTMLButtonElement>('#test-ai').addEventListener('click', (e) => {
  startWarmUp();
  void runButton(e.currentTarget as HTMLButtonElement, $('#output'), async () => {
    const r = await runAI('redacted-text', SAMPLE);
    if (!r) throw new Error('No AI engine available');
    return r;
  });
});

// ---------------------------------------------------------------------------
// Incoming shield (EF-07..EF-09, EF-16 "Explain this threat")
// ---------------------------------------------------------------------------

let lastVerdict: Verdict | null = null;

/** Gets the open page's content: our demo page answers by message, other tabs by injection. */
async function snapshotActiveTab(): Promise<PageSnapshot> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url) throw new Error('No open tab found.');
  if (tab.url.startsWith(chrome.runtime.getURL(''))) {
    const request: ExtractPageRequest = { type: 'extract-page', url: tab.url };
    return chrome.runtime.sendMessage(request);
  }
  if (!/^https?:/.test(tab.url)) throw new Error('This kind of page cannot be scanned.');
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPage });
  return injection.result as PageSnapshot;
}

/** Optional on-device second opinion. Raw content: ONLY_ON_DEVICE, else skipped. */
async function nanoOpinion(page: PageSnapshot): Promise<string | null> {
  const prompt = [
    'Is this message a phishing attempt? Answer with one line: "YES: <short reason>" or "NO".',
    `Sender: ${page.sender ? `${page.sender.name} <${page.sender.email}>` : 'unknown'}`,
    `Links: ${page.links.slice(0, 10).map((l) => `${l.text} -> ${l.href}`).join(' | ')}`,
    '---',
    page.text.slice(0, 3000),
  ].join('\n');
  const result = await runAI('raw-incoming', prompt).catch(() => null);
  if (!result) return null;
  const match = result.text.match(/YES:\s*(.+)/i);
  return match ? `On-device AI: ${match[1].trim()}` : null;
}

function renderVerdict(verdict: Verdict): void {
  const box = $('#verdict');
  box.hidden = false;
  box.dataset.level = verdict.level;
  $('#verdict-level').textContent = LEVEL_LABEL[verdict.level];
  const list = $('#verdict-reasons');
  list.replaceChildren(
    ...verdict.reasons.map((r) => {
      const li = document.createElement('li');
      li.textContent = r; // textContent: never interpret page text as HTML
      return li;
    }),
  );
  $<HTMLButtonElement>('#explain').hidden = verdict.level === 'safe';
  $('#explain-sent').textContent = '';
  $('#explain-output').textContent = '';
}

$<HTMLButtonElement>('#scan').addEventListener('click', async (e) => {
  const button = e.currentTarget as HTMLButtonElement;
  startWarmUp();
  button.disabled = true;
  try {
    const page = await snapshotActiveTab();
    const verdict = analyzePage(page);
    renderVerdict(verdict);
    showEngine('rules-only');
    lastVerdict = verdict;
    void addToStat('pagesScanned', 1);

    const opinion = await nanoOpinion(page);
    if (opinion && verdict.reasons.length < 4) {
      verdict.reasons.push(opinion);
      renderVerdict(verdict);
      showEngine('on-device');
    }
  } catch (err) {
    $('#verdict').hidden = false;
    $('#verdict-level').textContent = 'Could not scan this page';
    $('#verdict-reasons').replaceChildren(
      Object.assign(document.createElement('li'), {
        textContent: `${(err as Error).message} Tip: click the DualShield icon while on this tab, then scan again.`,
      }),
    );
  } finally {
    button.disabled = false;
  }
});

$<HTMLButtonElement>('#explain').addEventListener('click', (e) => {
  if (!lastVerdict) return;
  const verdict = lastVerdict;
  $('#explain-sent').textContent = 'Sent to the AI: only the warning signs above and the suspicious domain names. Never the email itself.';
  void runButton(e.currentTarget as HTMLButtonElement, $('#explain-output'), () => explainThreat(verdict));
});

// ---------------------------------------------------------------------------
// Outgoing shield: "Rewrite safely" on already-masked text (EF-16)
// ---------------------------------------------------------------------------

function showMasked(text: string | undefined): void {
  $('#masked').textContent = text || 'Nothing masked yet.';
  $<HTMLButtonElement>('#rewrite').disabled = !text;
}

$<HTMLButtonElement>('#rewrite').addEventListener('click', async (e) => {
  startWarmUp();
  const { lastMaskedText } = await chrome.storage.local.get('lastMaskedText');
  if (typeof lastMaskedText !== 'string') return;
  void runButton(e.currentTarget as HTMLButtonElement, $('#rewrite-output'), () => rewriteSafely(lastMaskedText));
});

// ---------------------------------------------------------------------------
// Privacy receipts (proposal B): what left the device, for every AI request
// ---------------------------------------------------------------------------

const OUTCOME_LABEL: Record<PrivacyReceipt['outcome'], string> = {
  'on-device': '💻 On-device',
  cloud: '☁️ Cloud',
  'rules-only': '📏 Rules only',
  blocked: '🛑 Blocked',
  error: '⚠️ Failed',
};

const KIND_LABEL: Record<PrivacyReceipt['kind'], string> = {
  'raw-outgoing': 'Text you typed (raw)',
  'raw-incoming': 'Page or email content (raw)',
  'redacted-text': 'Masked text',
  'url-only': 'Warning signs and domains only',
};

const MAX_RECEIPTS = 6;

onPrivacyReceipt((r) => {
  const list = $('#receipts');
  list.querySelector('.hint')?.remove();

  const li = document.createElement('li');
  const head = document.createElement('div');
  const outcome = document.createElement('span');
  outcome.className = 'outcome';
  outcome.textContent = OUTCOME_LABEL[r.outcome];
  head.append(outcome, ` · ${KIND_LABEL[r.kind]} · ${r.time.toLocaleTimeString()}`);

  const dest = document.createElement('div');
  dest.className = 'hint small';
  dest.textContent = `Sent to: ${r.destination}`;
  li.append(head, dest);

  // Show the exact payload only when something actually left the device.
  if (r.sentToCloud) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = `See the ${r.chars} characters that were sent`;
    const pre = document.createElement('pre');
    pre.textContent = r.sentToCloud;
    details.append(summary, pre);
    li.append(details);
  }

  list.prepend(li);
  while (list.children.length > MAX_RECEIPTS) list.lastElementChild?.remove();
});

// ---------------------------------------------------------------------------
// Local statistics (EF-15) — chrome.storage.local only (ENF-02)
// ---------------------------------------------------------------------------

async function addToStat(key: string, n: number): Promise<void> {
  const stored = await chrome.storage.local.get(key);
  await chrome.storage.local.set({ [key]: ((stored[key] as number) ?? 0) + n });
}

async function refreshStorageViews(): Promise<void> {
  const s = await chrome.storage.local.get(['leaksPrevented', 'pagesScanned', 'lastMaskedText']);
  $('#stat-leaks').textContent = String(s.leaksPrevented ?? 0);
  $('#stat-pages').textContent = String(s.pagesScanned ?? 0);
  showMasked(s.lastMaskedText as string | undefined);
}

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') void refreshStorageViews();
});

$<HTMLButtonElement>('#open-demo').addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('src/demo/index.html') });
});

// ---------------------------------------------------------------------------
// Messages from content scripts: Gemini Nano on raw text (EF-03)
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message?.type !== 'detect-contextual') return false;
  detectContextual(message.text)
    .then((response) => {
      if (response.engine !== 'rules-only') showEngine(response.engine);
      sendResponse(response);
    })
    .catch(() => sendResponse({ engine: 'rules-only', findings: [] }));
  return true; // keep the channel open for the async answer
});

void refreshNanoStatus();
void refreshStorageViews();
