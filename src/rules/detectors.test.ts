import { describe, expect, it } from 'vitest';
import { detectWithRules, isIbanValid, isLuhnValid, type Category } from './detectors';
import { redact } from './redact';

/** Categories found in a text, in order. */
const found = (text: string): Category[] => detectWithRules(text).map((f) => f.category);

// All values below are fake / public test values.
describe('rules engine — one positive and one negative case per category', () => {
  const cases: [Category, string, string][] = [
    ['API_KEY', 'my key is sk-proj-abcdefghijklmnopqrstuvwx1234', 'I use the sk- prefix in docs'],
    ['API_KEY', 'AIzaSyA1234567890abcdefghijklmnopqrstuv', 'AIza is how Google keys start'],
    ['API_KEY', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'push to github please'],
    ['API_KEY', 'token: 9f8e7d6c5b4a39281706f5e4', 'the token was rejected'],
    ['PASSWORD', 'my password is Hunter2!', 'I forgot my password yesterday'],
    ['PASSWORD', 'mdp: Kinshasa2026', 'quel est ton mot de passe ?'],
    ['CARD', 'card 4242 4242 4242 4242 exp 12/28', 'order 4242 4242 4242 4241 shipped'],
    ['IBAN', 'IBAN GB82 WEST 1234 5698 7654 32', 'ref GB82 WEST 1234 5698 7654 33'],
    ['EMAIL', 'write to jane.doe@example.com today', 'my handle is @janedoe'],
    ['PHONE', 'call me at +243 81 234 5678', 'it costs 1 500 francs'],
  ];

  for (const [category, positive, negative] of cases) {
    it(`${category}: detects "${positive}"`, () => {
      expect(found(positive)).toContain(category);
    });
    it(`${category}: ignores "${negative}"`, () => {
      expect(found(negative)).not.toContain(category);
    });
  }
});

describe('checksums', () => {
  it('Luhn accepts a valid test card and rejects a typo', () => {
    expect(isLuhnValid('4242424242424242')).toBe(true);
    expect(isLuhnValid('4242424242424241')).toBe(false);
  });
  it('IBAN mod-97 accepts a valid IBAN and rejects a typo', () => {
    expect(isIbanValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(isIbanValid('GB82 WEST 1234 5698 7654 33')).toBe(false);
  });
});

describe('redaction', () => {
  it('replaces values with stable numbered tokens', () => {
    const text = 'Card 4242 4242 4242 4242, mail a@b.co, again 4242 4242 4242 4242';
    const out = redact(text, detectWithRules(text)).text;
    expect(out).toBe('Card [CARD_1], mail [EMAIL_1], again [CARD_1]');
  });
});

describe('masked text', () => {
  it('never re-detects its own tokens', () => {
    expect(detectWithRules('password: [PASSWORD_1] and IBAN [IBAN_1], token: [API_KEY_2]')).toEqual([]);
  });
});

describe('performance (ENF-06)', () => {
  it('scans ~10 KB of text in under 50 ms', () => {
    const text = 'Hello, here is some normal text with 2026 numbers. '.repeat(200) + 'sk-proj-abcdefghijklmnopqrstuvwx1234';
    const t0 = performance.now();
    detectWithRules(text);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
