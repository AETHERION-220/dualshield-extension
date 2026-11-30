import { runAI, onDeviceStatus, warmUpOnDevice, type Engine } from '../ai/router';
import { detectContextual } from '../ai/contextual';
import type { ExtensionMessage } from '../shared/messages';

const engineBadge = document.querySelector<HTMLSpanElement>('#engine')!;
const nanoStatus = document.querySelector<HTMLElement>('#nano-status')!;
const testButton = document.querySelector<HTMLButtonElement>('#test-ai')!;
const output = document.querySelector<HTMLPreElement>('#output')!;

const ENGINE_LABEL: Record<Engine, string> = {
  'on-device': '💻 On-device',
  cloud: '☁️ Cloud',
  'rules-only': '📏 Rules only',
};

/** Shows which engine handled the last request (EF-11). */
function showEngine(engine: Engine): void {
  engineBadge.dataset.engine = engine;
  engineBadge.textContent = `Engine: ${ENGINE_LABEL[engine]}`;
}

async function refreshNanoStatus(): Promise<void> {
  nanoStatus.textContent = await onDeviceStatus();
}

// A redacted sample: safe to send to the cloud if Gemini Nano is not ready.
const SAMPLE =
  'In one short sentence, explain why sharing [CARD_1] and [API_KEY_1] in a chat is risky.';

let warmUpStarted = false;

testButton.addEventListener('click', async () => {
  // Must run inside the click (user gesture) to allow the model download.
  if (!warmUpStarted) {
    warmUpStarted = true;
    warmUpOnDevice((fraction) => {
      nanoStatus.textContent = `downloading ${Math.round(fraction * 100)}%`;
    })
      .then(refreshNanoStatus)
      .catch((err) => {
        warmUpStarted = false;
        console.warn('[DualShield] Gemini Nano warm-up failed', err);
      });
  }

  testButton.disabled = true;
  output.textContent = 'Thinking…';
  const started = performance.now();
  try {
    const result = await runAI('redacted-text', SAMPLE);
    if (!result) throw new Error('No AI engine available');
    showEngine(result.engine);
    const ms = Math.round(performance.now() - started);
    output.textContent = `${result.text}\n\n(${ENGINE_LABEL[result.engine]} · ${ms} ms)`;
  } catch (err) {
    showEngine('rules-only');
    output.textContent = `AI error: ${(err as Error).message}`;
    console.error('[DualShield] AI test failed', err);
  } finally {
    testButton.disabled = false;
    void refreshNanoStatus();
  }
});

// Content scripts ask the side panel to run Gemini Nano on raw text (EF-03).
// The side panel hosts the model because it can receive the user's click.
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
