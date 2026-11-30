# 🛡️ DualShield

**A Chrome extension that protects you in both directions, with hybrid AI that decides where your data may go based on how sensitive it is.**

- 📤 **Outgoing shield** stops you from leaking secrets: it detects and masks API keys, passwords, card numbers, IBANs, emails and phone numbers before you send them in Gemini or Gmail.
- 📥 **Incoming shield** spots phishing: it scans the open email or page and gives a clear verdict (Safe / Suspicious / Dangerous) with plain-language reasons.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference**: Gemini Nano on-device in Chrome, Gemini in the cloud as a fallback.

---

## Why hybrid AI is essential here

Most privacy tools create the very leak they want to prevent: to check whether your text is sensitive, they send it to a server.

DualShield's rule: **the choice between on-device and cloud depends on the sensitivity of the data, not on cost.**

| Data | Inference mode | What may reach the cloud | If Gemini Nano is unavailable |
|---|---|---|---|
| Raw text you type or paste | `ONLY_ON_DEVICE` | Nothing | Local rules (regex + checksums) only |
| Raw email / page content | `ONLY_ON_DEVICE` | Nothing | Local heuristics only |
| Already-masked text (`[CARD_1]`…) | `PREFER_ON_DEVICE` | The masked text only | Automatic cloud fallback |
| Phishing warning signs + domains | `PREFER_ON_DEVICE` | Our own reasons + domain names only | Automatic cloud fallback |

This whole policy lives in one file: [`src/ai/router.ts`](src/ai/router.ts). It also contains a **safety net**: any request that is allowed to reach the cloud is re-checked by the rules engine, and blocked if it still contains sensitive data.

The UI always shows which engine answered: **💻 On-device**, **☁️ Cloud** or **📏 Rules only**. The **🧾 Privacy receipts** panel lists every AI request and the exact characters that left the device.

## Features

| | |
|---|---|
| Outgoing detection | API keys and tokens (`sk-` keys, Google, GitHub, AWS, Slack, Stripe, JWT, generic), passwords, cards (Luhn check), IBAN (mod-97 check), emails, phone numbers |
| Contextual detection | Person names, addresses, internal company info, with Gemini Nano on-device |
| Mask all / Ignore | Replaces each item with a stable token like `[CARD_1]`, directly in the site's editor |
| Phishing heuristics | Look-alike domains (`paypa1.com`, `paypal-secure.xyz`), punycode, IP links, link text that lies about its destination, sender mismatch, urgency, credential requests |
| Explain this threat | Hybrid AI explanation of a verdict, using only the warning signs and domains |
| Rewrite safely | Hybrid AI rewrite of already-masked text |
| Works offline | Rules and heuristics need no network and no model |
| Cloud only with consent | Cloud fallback is **off by default**; the panel asks for an explicit OK the first time only the cloud can answer |
| Settings | Protected sites, active categories, cloud consent |
| Local only | Settings and stats in `chrome.storage.local`; nothing is stored remotely |

## Architecture (Manifest V3)

```
src/
├── ai/          firebase.ts (Firebase + App Check + AI Logic), router.ts (hybrid policy),
│                contextual.ts (EF-03), explain.ts (Explain / Rewrite)
├── rules/       detectors.ts (outgoing), phishing.ts (incoming), redact.ts, + unit tests
├── content/     content script: watches inputs, highlights, alert bubble, page extraction
├── sidepanel/   main UI; hosts Gemini Nano (needs a user click to initialise)
├── background/  service worker: opens the side panel
└── demo/        demo page with fake data
```

- The Firebase SDK is bundled with Vite (no remote code, as Manifest V3 requires). The content script does **not** include Firebase: it cannot reach the network.
- Permissions are minimal: `sidePanel`, `storage`, `activeTab` + `scripting` (to read a page **only when you click Scan**), and host access to the 2 protected sites (Gemini, Gmail).

---

## Install and run

### Requirements
- Chrome desktop **139+**
- Node.js 20.19+ and npm
- A free Firebase project (no credit card)

### 1. Firebase setup
1. In the [Firebase console](https://console.firebase.google.com), create a project and register a **Web app**.
2. Go to **AI Logic › Get started** and choose the **Gemini Developer API** (free tier).
3. Go to **App Check › Apps**, open the menu of your web app › **Manage debug tokens** › **Add debug token** › **Generate**, and copy the value.

### 2. Configure
```bash
git clone https://github.com/AETHERION-220/dualshield-extension.git
cd dualshield-extension
cp .env.example .env
```
Fill `.env` with your web app config (Project settings › Your apps) and the App Check debug token. `.env` is git-ignored: never commit it.

### 3. Build and load
```bash
npm install
npm run build
```
Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `dist/` folder.

> ⚠️ Avoid a `#` character in the project path: Vite and Vitest cannot resolve files under such paths.

### 4. Enable Gemini Nano (optional but recommended)
1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and relaunch Chrome.
2. Open the DualShield side panel and click **Enable / test on-device AI**. The model (a few GB) downloads once.
3. Hardware: 22 GB free disk, and a GPU with more than 4 GB VRAM or 16 GB RAM. Without it, DualShield still works with rules, and the cloud for masked data only.

## How to test
1. Click the DualShield icon, then **Open the demo page** at the bottom of the panel.
2. **Outgoing:** copy the fake text, paste it in a box, click **Mask all**, then **Rewrite safely** in the panel.
3. **Incoming:** choose **Phishing example**, click **Scan this page** (expected: ⛔ Dangerous), then **Explain this threat**.
4. Check **🧾 Privacy receipts**: raw content always shows *"stayed on this device"*.
5. Try it live on gemini.google.com: paste the fake text in the prompt box (do not send it).
6. Turn off Wi-Fi: detection and phishing heuristics keep working (**📏 Rules only**).

### Unit tests
```bash
npm test
```
30 tests: one positive and one negative case per detection category, checksums, redaction, phishing verdicts, and a performance check (< 50 ms).

## Privacy
- Raw typed text and raw page/email content are processed only on your device (rules, or Gemini Nano with `ONLY_ON_DEVICE`).
- Only masked text, or our own warning signs plus domain names, can reach Gemini in the cloud, through Firebase AI Logic protected by App Check — and only after you allow cloud fallback (off by default).
- No analytics, no remote storage.

## License
[Apache License 2.0](LICENSE)
