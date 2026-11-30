/**
 * Hybrid AI router — the ONLY place that decides "on-device or cloud".
 *
 * Rule: the choice depends on how sensitive the data is, not on cost.
 * Raw user data (typed text, email/page content) never leaves the device.
 * Only already-redacted text or a bare URL may reach the cloud (ENF-01).
 */
import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  type GenerativeModel,
} from 'firebase/ai';
import { ai } from './firebase';
import { detectWithRules } from '../rules/detectors';

/** What kind of data is being sent to the AI. */
export type DataKind =
  | 'raw-outgoing' // text typed or pasted by the user (outgoing shield)
  | 'raw-incoming' // content of an email or a web page (incoming shield)
  | 'redacted-text' // text already masked with tokens like [CARD_1]
  | 'url-only'; // a single suspicious URL, sent only with user consent

/** Which engine actually produced the answer (shown in the UI, EF-11). */
export type Engine = 'on-device' | 'cloud' | 'rules-only';

/** The whole hybrid policy, readable in one minute. */
export const ROUTING_POLICY: Record<DataKind, InferenceMode> = {
  'raw-outgoing': InferenceMode.ONLY_ON_DEVICE, // nothing goes to the cloud
  'raw-incoming': InferenceMode.ONLY_ON_DEVICE, // nothing goes to the cloud
  'redacted-text': InferenceMode.PREFER_ON_DEVICE, // masked text may fall back to cloud
  'url-only': InferenceMode.PREFER_ON_DEVICE, // only the URL may fall back to cloud
};

export interface AIResult {
  text: string;
  engine: Engine;
}

/**
 * Privacy receipt: a record of what each AI request did with the data.
 * Kept in memory only and shown in the side panel, so anyone can verify
 * that raw data never leaves the device (ENF-01).
 */
export interface PrivacyReceipt {
  time: Date;
  kind: DataKind;
  mode: InferenceMode;
  outcome: Engine | 'blocked' | 'needs-consent' | 'error';
  destination: string;
  /** Exactly what left the device. Empty when nothing did. */
  sentToCloud: string;
  chars: number;
}

type ReceiptListener = (receipt: PrivacyReceipt) => void;
const receiptListeners = new Set<ReceiptListener>();

export function onPrivacyReceipt(listener: ReceiptListener): void {
  receiptListeners.add(listener);
}

function emitReceipt(kind: DataKind, mode: InferenceMode, outcome: PrivacyReceipt['outcome'], prompt: string): void {
  // Be honest: a failed cloud-capable request may still have reached the server.
  const toCloud = outcome === 'cloud' || (outcome === 'error' && mode !== InferenceMode.ONLY_ON_DEVICE);
  const receipt: PrivacyReceipt = {
    time: new Date(),
    kind,
    mode,
    outcome,
    destination:
      outcome === 'blocked'
        ? 'Blocked before sending: unmasked data found'
        : outcome === 'needs-consent'
          ? 'Not sent: cloud fallback needs your permission'
          : toCloud
          ? 'Gemini in the cloud (via Firebase AI Logic)'
          : 'Nowhere: stayed on this device',
    sentToCloud: toCloud ? prompt : '',
    chars: prompt.length,
  };
  receiptListeners.forEach((listener) => listener(receipt));
}

// One model instance per inference mode, created lazily.
const models = new Map<InferenceMode, GenerativeModel>();

function modelFor(mode: InferenceMode): GenerativeModel {
  let model = models.get(mode);
  if (!model) {
    model = getGenerativeModel(ai, {
      mode,
      onDeviceParams: {
        createOptions: {
          expectedInputs: [{ type: 'text', languages: ['en'] }],
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
        },
      },
    });
    models.set(mode, model);
  }
  return model;
}

/**
 * Runs a prompt through the engine allowed for this kind of data.
 * Returns null when raw data cannot be processed on-device: the caller
 * must then fall back to local rules ("Rules only"), never to the cloud.
 */
/** User choices that affect routing (from Settings). */
export interface AIOptions {
  allowCloud?: boolean;
  useOnDevice?: boolean;
}

/** Thrown when only the cloud could answer but the user has not allowed it. */
export class CloudConsentError extends Error {
  constructor() {
    super('Gemini Nano is not ready, and cloud fallback is turned off.');
  }
}

export async function runAI(
  kind: DataKind,
  prompt: string,
  options: AIOptions = {},
): Promise<AIResult | null> {
  let mode = ROUTING_POLICY[kind];
  const nanoReady = options.useOnDevice !== false && (await onDeviceStatus()) === 'available';
  // Explicit consent (EF-10, EF-14): without it, cloud-capable requests stay on-device.
  if (mode !== InferenceMode.ONLY_ON_DEVICE && options.allowCloud === false) {
    if (!nanoReady) {
      emitReceipt(kind, mode, 'needs-consent', prompt);
      throw new CloudConsentError();
    }
    mode = InferenceMode.ONLY_ON_DEVICE;
  }
  // On-device AI turned off by the user: masked data goes to the cloud directly.
  if (options.useOnDevice === false && mode === InferenceMode.PREFER_ON_DEVICE) {
    mode = InferenceMode.ONLY_IN_CLOUD;
  }
  // Safety net for ENF-01: data allowed to reach the cloud must already be clean.
  if (mode !== InferenceMode.ONLY_ON_DEVICE && detectWithRules(prompt).length > 0) {
    emitReceipt(kind, mode, 'blocked', prompt);
    throw new Error('Blocked: this text still contains sensitive data. Mask it first.');
  }
  // Raw data: if Gemini Nano is not ready, stop here (no waiting, no cloud).
  if (mode === InferenceMode.ONLY_ON_DEVICE && !nanoReady) {
    emitReceipt(kind, mode, 'rules-only', prompt);
    return null;
  }
  try {
    // The first on-device call loads Gemini Nano into memory: allow more time.
    const timeoutMs = nanoReady && mode !== InferenceMode.ONLY_IN_CLOUD ? 120_000 : 20_000;
    const result = await withTimeout(modelFor(mode).generateContent(prompt), timeoutMs);
    const engine: Engine =
      result.response.inferenceSource === InferenceSource.ON_DEVICE ? 'on-device' : 'cloud';
    emitReceipt(kind, mode, engine, prompt);
    return { text: result.response.text(), engine };
  } catch (err) {
    if (mode === InferenceMode.ONLY_ON_DEVICE) {
      emitReceipt(kind, mode, 'rules-only', prompt);
      console.warn('[DualShield] on-device model unavailable, using rules only', err);
      return null;
    }
    emitReceipt(kind, mode, 'error', prompt);
    throw err;
  }
}

/** Rejects if the AI takes too long, so the UI never freezes (ENF-06). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`AI timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

/**
 * Starts (or resumes) loading Gemini Nano. Chrome requires a user gesture,
 * so call this synchronously inside a click handler. Not awaited by callers:
 * while the model downloads, PREFER_ON_DEVICE requests fall back to the cloud.
 */
export function warmUpOnDevice(onProgress?: (fraction: number) => void): Promise<void> {
  const warmUps = [InferenceMode.PREFER_ON_DEVICE, InferenceMode.ONLY_ON_DEVICE].map((mode) =>
    modelFor(mode).initializeDeviceModel(onProgress),
  );
  return Promise.all(warmUps).then(() => undefined);
}

/** Chrome's own report on Gemini Nano: available, downloading, etc. */
export async function onDeviceStatus(): Promise<LanguageModelAvailability> {
  if (typeof LanguageModel === 'undefined') return 'unavailable';
  try {
    return await LanguageModel.availability({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
  } catch {
    return 'unavailable';
  }
}
