// The secure window's policy: its own origin, only its page and assets, no request but to
// itself, and a content security policy that allows no connection.

import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  isPhraseRequestAllowed,
  PHRASE_CONTENT_SECURITY_POLICY,
  PHRASE_ORIGIN,
  phraseFile,
} from './window-policy';

// Resolved, so the root is absolute on Windows too, as the app's own is.
const ROOT = resolve('/app/out/renderer');

describe('the secure window', () => {
  it('is served its page and assets only, from its own origin', () => {
    expect(phraseFile(ROOT, `${PHRASE_ORIGIN}/phrase.html`)?.file).toBe(join(ROOT, 'phrase.html'));
    expect(phraseFile(ROOT, `${PHRASE_ORIGIN}/assets/phrase-1.js`)?.contentType).toContain(
      'javascript',
    );
    expect(phraseFile(ROOT, `${PHRASE_ORIGIN}/index.html`)).toBeUndefined();
    expect(phraseFile(ROOT, `${PHRASE_ORIGIN}/assets/../index.html`)).toBeUndefined();
    expect(phraseFile(ROOT, 'app://renderer/phrase.html')).toBeUndefined();
  });

  it('reaches nothing but itself, and the dev server only in development', () => {
    expect(isPhraseRequestAllowed(`${PHRASE_ORIGIN}/assets/a.css`, undefined)).toBe(true);
    for (const url of [
      'app://renderer/index.html',
      'https://amigos.example.com/',
      'http://localhost:5173/',
      'devtools://x',
      'data:text/plain,x',
    ]) {
      expect(isPhraseRequestAllowed(url, undefined), url).toBe(false);
    }
    expect(
      isPhraseRequestAllowed('http://localhost:5173/phrase.html', 'http://localhost:5173'),
    ).toBe(true);
    expect(isPhraseRequestAllowed('https://amigos.example.com/', 'http://localhost:5173')).toBe(
      false,
    );
  });

  it('allows no connection and no inline script', () => {
    expect(PHRASE_CONTENT_SECURITY_POLICY).toContain("connect-src 'none'");
    expect(PHRASE_CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
    expect(PHRASE_CONTENT_SECURITY_POLICY).not.toContain('unsafe');
  });
});
