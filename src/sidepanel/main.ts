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
  type AIOptions,
} from '../ai/router';
import { CloudConsentError } from '../ai/router';
import { detectContextual } from '../ai/contextual';
import { CATEGORY_LABEL } from '../rules/detectors';
import { SITES, RULE_CATEGORIES, loadSettings, saveSettings, type Settings, type Site } from '../shared/settings';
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

/**
 * Small on-device models sometimes add a long commentary after the answer
 * ("**Explanation:** …", "Note: …"). Keep only the answer itself.
 */
function tidyAnswer(text: string): string {
  const cleaned = text
    .trim()
    .replace(/^\*\*[^*\n]{0,40}:\*\*\s*/, '') // leading "**Rewritten message:**"
    .split(/\n\s*\n\s*(?=\*\*|#{1,3}\s|---|\*\s|Note\b|Important\b|Explanation\b|Here(?:'s| is)\b)/i)[0];
  return cleaned.trim();
}

/**
 * Runs an AI action on a button: disables it, shows result + engine + timing.
 * If only the cloud could answer and the user has not allowed it, asks for
 * explicit consent right there (EF-10), then retries.
 */
async function runButton(
  button: HTMLButtonElement,
  out: HTMLElement,
  task: (ai: AIOptions) => Promise<AIResult>,
): Promise<void> {
  button.disabled = true;
  out.textContent =
    (await onDeviceStatus()) === 'available'
      ? 'Thinking on this device… (the first time, loading Gemini Nano can take up to a minute)'
      : 'Thinking…';
  const started = performance.now();
  try {
    const { allowCloud, useOnDevice } = await loadSettings();
    const result = await task({ allowCloud, useOnDevice });
    showEngine(result.engine);
    out.textContent = `${tidyAnswer(result.text)}\n\n(${ENGINE_LABEL[result.engine]} · ${Math.round(performance.now() - started)} ms)`;
  } catch (err) {
    if (err instanceof CloudConsentError) {
      out.textContent = `${err.message} Allow the cloud to answer? Only masked text or warning signs are sent, never raw content.\n`;
      const allow = document.createElement('button');
      allow.type = 'button';
      allow.className = 'secondary';
      allow.textContent = 'Allow cloud fallback and retry';
      allow.onclick = async () => {
        await saveSettings({ ...(await loadSettings()), allowCloud: true });
        void runButton(button, out, task);
      };
      out.append(allow);
    } else {
      out.textContent = `Could not get an answer: ${(err as Error).message}`;
      console.error('[DualShield]', err);
    }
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
  void runButton(e.currentTarget as HTMLButtonElement, $('#output'), async (ai) => {
    const r = await runAI('redacted-text', SAMPLE, ai);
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
  const result = await runAI('raw-incoming', prompt, { useOnDevice: (await loadSettings()).useOnDevice }).catch(() => null);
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
  void runButton(e.currentTarget as HTMLButtonElement, $('#explain-output'), (ai) => explainThreat(verdict, ai));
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
  void runButton(e.currentTarget as HTMLButtonElement, $('#rewrite-output'), (ai) => rewriteSafely(lastMaskedText, ai));
});

// ---------------------------------------------------------------------------
// Privacy receipts (proposal B): what left the device, for every AI request
// ---------------------------------------------------------------------------

const OUTCOME_LABEL: Record<PrivacyReceipt['outcome'], string> = {
  'on-device': '💻 On-device',
  cloud: '☁️ Cloud',
  'rules-only': '📏 Rules only',
  blocked: '🛑 Blocked',
  'needs-consent': '✋ Waiting for your OK',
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
// Settings (EF-14): protected sites, active categories, cloud consent
// ---------------------------------------------------------------------------

function checkbox(label: string, checked: boolean, onChange: (on: boolean) => void): HTMLLabelElement {
  const wrap = document.createElement('label');
  wrap.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  wrap.append(input, ` ${label}`);
  return wrap;
}

async function renderSettings(): Promise<void> {
  const s = await loadSettings();
  const update = async (change: (draft: Settings) => void) => {
    const draft = await loadSettings();
    change(draft);
    await saveSettings(draft);
  };

  $('#set-cloud').replaceChildren(
    checkbox('Use on-device AI (Gemini Nano) when available', s.useOnDevice, (on) =>
      update((d) => (d.useOnDevice = on)),
    ),
    checkbox('Allow cloud fallback (masked text, warning signs and domains only)', s.allowCloud, (on) =>
      update((d) => (d.allowCloud = on)),
    ),
  );
  $('#set-sites').replaceChildren(
    ...(Object.keys(SITES) as Site[]).map((site) =>
      checkbox(SITES[site], s.sites[site], (on) => update((d) => (d.sites[site] = on))),
    ),
  );
  $('#set-categories').replaceChildren(
    ...RULE_CATEGORIES.map((c) =>
      checkbox(CATEGORY_LABEL[c], s.categories[c], (on) => update((d) => (d.categories[c] = on))),
    ),
    checkbox('Names, addresses, internal info (on-device AI)', s.categories.NAME, (on) =>
      update((d) => (d.categories.NAME = d.categories.ADDRESS = d.categories.INTERNAL = on)),
    ),
  );
}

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

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  void refreshStorageViews();
  if (changes.settings) void renderSettings();
});

$<HTMLButtonElement>('#open-demo').addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('src/demo/index.html') });
});

// ---------------------------------------------------------------------------
// Messages from content scripts: Gemini Nano on raw text (EF-03)
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message?.type !== 'detect-contextual') return false;
  loadSettings()
    .then((s) => detectContextual(message.text, { useOnDevice: s.useOnDevice }))
    .then((response) => {
      if (response.engine !== 'rules-only') showEngine(response.engine);
      sendResponse(response);
    })
    .catch(() => sendResponse({ engine: 'rules-only', findings: [] }));
  return true; // keep the channel open for the async answer
});

void refreshNanoStatus();
void refreshStorageViews();
void renderSettings();
