import type { PageSnapshot } from '../rules/phishing';

/**
 * Collects what the incoming shield needs from the open page or email.
 *
 * IMPORTANT: this function is injected with chrome.scripting.executeScript,
 * which serialises it. It must be self-contained: no imports, no outer variables.
 */
export function extractPage(): PageSnapshot {
  const MAX_TEXT = 20_000;
  const MAX_LINKS = 200;

  // Pick the most specific container: our demo email, an open Gmail message, or the page.
  const demo = document.querySelector<HTMLElement>('[data-dualshield-email]');
  const gmailBodies = document.querySelectorAll<HTMLElement>('.a3s');
  const gmail = gmailBodies.length ? gmailBodies[gmailBodies.length - 1] : null;
  const root: HTMLElement = demo ?? gmail ?? document.body;

  let sender: { name: string; email: string } | undefined;
  if (demo) {
    sender = { name: demo.dataset.senderName ?? '', email: demo.dataset.senderEmail ?? '' };
  } else if (gmail) {
    const all = document.querySelectorAll<HTMLElement>('.gD[email]');
    const el = all.length ? all[all.length - 1] : null;
    if (el) sender = { name: el.getAttribute('name') ?? el.textContent ?? '', email: el.getAttribute('email') ?? '' };
  }

  const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .slice(0, MAX_LINKS)
    .map((a) => ({ text: (a.textContent ?? '').trim().slice(0, 200), href: a.href }));

  return {
    url: location.href,
    title: document.title,
    text: (root.innerText ?? '').slice(0, MAX_TEXT),
    links,
    sender,
    hasPasswordField: !!root.querySelector('input[type="password"]'),
  };
}
