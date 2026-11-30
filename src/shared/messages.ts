import type { Finding } from '../rules/detectors';
import type { Engine } from '../ai/router';

/**
 * Messages exchanged inside the extension (content script <-> side panel).
 * They never leave the browser: chrome.runtime messaging is local IPC.
 */
export interface DetectContextualRequest {
  type: 'detect-contextual';
  text: string; // raw text: only ever processed ONLY_ON_DEVICE
}

export interface DetectContextualResponse {
  engine: Engine;
  findings: Finding[];
}

export type ExtensionMessage = DetectContextualRequest;
