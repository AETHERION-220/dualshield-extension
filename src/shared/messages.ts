import type { Finding } from '../rules/detectors';
import type { Engine } from '../ai/router';
import type { PageSnapshot } from '../rules/phishing';

/**
 * Messages exchanged inside the extension (content script / demo page <-> side panel).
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

/** Asks the demo page (an extension page) for its content. */
export interface ExtractPageRequest {
  type: 'extract-page';
  url: string; // only the tab showing this URL answers
}

export type ExtractPageResponse = PageSnapshot;

export type ExtensionMessage = DetectContextualRequest | ExtractPageRequest;
