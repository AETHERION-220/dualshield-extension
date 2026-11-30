/**
 * Demo page (EF-13): fake data to test and film both shields.
 * Content scripts cannot run on extension pages, so we load the outgoing
 * shield directly as a module, and answer the side panel's scan request here.
 */
import '../content/index';
import { extractPage } from '../content/extract';
import type { ExtensionMessage } from '../shared/messages';

interface DemoEmail {
  senderName: string;
  senderEmail: string;
  subject: string;
  html: string; // static, written by us — never user input
}

// FAKE phishing email. Links are disabled below so nothing is ever opened.
const PHISHING: DemoEmail = {
  senderName: 'Google Account Security',
  senderEmail: 'no-reply@g00gle-security.com',
  subject: 'URGENT: your account will be suspended',
  html: `
    <p>Dear user,</p>
    <p>We noticed unusual sign-in activity. <strong>Your account will be suspended within 24 hours</strong>
    unless you verify your account immediately.</p>
    <p>Please sign in and confirm your password and card number here:</p>
    <p><a href="http://g00gle-account-verify.xyz/login">https://accounts.google.com/signin</a></p>
    <p>Thank you,<br>The Account Security Team</p>
    <p class="footer"><a href="http://g00gle-account-verify.xyz/unsubscribe">Unsubscribe</a></p>`,
};

const SAFE: DemoEmail = {
  senderName: 'Amina (colleague)',
  senderEmail: 'amina@example.org',
  subject: 'Notes from today’s meeting',
  html: `
    <p>Hi,</p>
    <p>Thanks for the meeting today. As promised, here is the article about phishing we discussed:</p>
    <p><a href="https://en.wikipedia.org/wiki/Phishing">https://en.wikipedia.org/wiki/Phishing</a></p>
    <p>See you Thursday,<br>Amina</p>`,
};

const emailEl = document.querySelector<HTMLElement>('#email')!;

function showEmail(email: DemoEmail): void {
  emailEl.dataset.senderName = email.senderName;
  emailEl.dataset.senderEmail = email.senderEmail;
  emailEl.innerHTML = `
    <header>
      <p class="from"><strong>${email.senderName}</strong> &lt;${email.senderEmail}&gt;</p>
      <p class="subject">${email.subject}</p>
    </header>
    <div class="body">${email.html}</div>`;
  document.querySelector('#show-phish')!.setAttribute('aria-pressed', String(email === PHISHING));
  document.querySelector('#show-safe')!.setAttribute('aria-pressed', String(email === SAFE));
}

// Never follow demo links: show where they really go instead.
emailEl.addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest('a');
  if (!link) return;
  e.preventDefault();
  link.title = `Demo link (disabled). Real destination: ${link.href}`;
});

document.querySelector('#show-phish')!.addEventListener('click', () => showEmail(PHISHING));
document.querySelector('#show-safe')!.addEventListener('click', () => showEmail(SAFE));
showEmail(PHISHING);

document.querySelector('#copy')!.addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.querySelector('#sample-text')!.textContent ?? '');
  document.querySelector('#copied')!.textContent = 'Copied! Now paste it below.';
});

// The side panel asks this tab for its content when "Scan this page" is clicked.
chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message?.type !== 'extract-page' || message.url !== location.href) return false;
  sendResponse(extractPage());
  return false;
});
