import { describe, expect, it } from 'vitest';
import { analyzePage, lookalikeBrand, registrableDomain, type PageSnapshot } from './phishing';

const page = (over: Partial<PageSnapshot>): PageSnapshot => ({
  url: 'https://example.com/',
  title: 'Test',
  text: '',
  links: [],
  hasPasswordField: false,
  ...over,
});

describe('domains', () => {
  it('extracts the registrable domain', () => {
    expect(registrableDomain('login.paypal.com')).toBe('paypal.com');
    expect(registrableDomain('shop.amazon.co.uk')).toBe('amazon.co.uk');
  });

  it('flags look-alike domains', () => {
    expect(lookalikeBrand('paypa1.com')).toBe('paypal');
    expect(lookalikeBrand('paypal-secure-login.xyz')).toBe('paypal');
    expect(lookalikeBrand('rnicrosoft.com')).toBe('microsoft');
    expect(lookalikeBrand('paypal.com.account-check.xyz')).toBe('paypal');
  });

  it('does not flag real domains', () => {
    expect(lookalikeBrand('www.paypal.com')).toBeNull();
    expect(lookalikeBrand('accounts.google.com')).toBeNull();
    expect(lookalikeBrand('wikipedia.org')).toBeNull();
  });
});

describe('verdicts', () => {
  it('rates a classic phishing email as dangerous with 2-4 reasons', () => {
    const v = analyzePage(
      page({
        url: 'chrome-extension://demo',
        text: 'URGENT: your account will be suspended within 24 hours. Verify your account and confirm your password.',
        links: [{ text: 'https://www.paypal.com/signin', href: 'http://paypa1-secure.xyz/login' }],
        sender: { name: 'PayPal Security', email: 'service@paypa1-secure.xyz' },
      }),
    );
    expect(v.level).toBe('dangerous');
    expect(v.reasons.length).toBeGreaterThanOrEqual(2);
    expect(v.reasons.length).toBeLessThanOrEqual(4);
    expect(v.signals.map((s) => s.code)).toContain('deceptive-link');
  });

  it('flags punycode domains', () => {
    const v = analyzePage(page({ links: [{ text: 'Log in', href: 'https://xn--pypal-4ve.com/' }] }));
    expect(v.signals.map((s) => s.code)).toContain('punycode');
  });

  it('rates a normal page as safe', () => {
    const v = analyzePage(
      page({
        url: 'https://en.wikipedia.org/wiki/Phishing',
        text: 'Phishing is a type of fraud.',
        links: [{ text: 'Main page', href: 'https://en.wikipedia.org/' }],
      }),
    );
    expect(v.level).toBe('safe');
    expect(v.reasons.length).toBe(2);
  });
});
