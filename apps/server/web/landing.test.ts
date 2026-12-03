import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fc, test } from '@fast-check/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { appLink, detectPlatform, start, webLink } from './landing.js';

const FINGERPRINT = `pc1-${'kzdvvj2umnduyauf35o36k6kw462mujv'}`;
const code = fc.stringMatching(/^[A-Za-z0-9]{1,64}$/);
const fingerprint = fc.stringMatching(/^pc1-[a-z2-7]{32}$/);
const host = fc.constantFrom('amigos.example.com', 'localhost:8480', '127.0.0.1:9', '[::1]:443');

describe('appLink', () => {
  it('builds the app link from the host, path and fragment', () => {
    const address = { host: 'amigos.example.com', pathname: '/i/abc', hash: `#${FINGERPRINT}` };
    expect(appLink(address)).toBe(`partycast://amigos.example.com/i/abc#${FINGERPRINT}`);
    expect(webLink(address)).toBe(`https://amigos.example.com/i/abc#${FINGERPRINT}`);
  });

  test.prop([host, code, fingerprint])(
    'keeps every part of a well-formed invitation',
    (host, code, fingerprint) => {
      const link = appLink({ host, pathname: `/i/${code}`, hash: `#${fingerprint}` });
      const url = new URL(link ?? '');
      expect([url.protocol, url.host, url.pathname, url.hash]).toEqual([
        'partycast:',
        host,
        `/i/${code}`,
        `#${fingerprint}`,
      ]);
    },
  );

  test.prop([host, code, fc.string()])('refuses any other fragment', (host, code, hash) => {
    fc.pre(!/^#pc1-[a-z2-7]{32}$/.test(hash));
    const address = { host, pathname: `/i/${code}`, hash };
    expect(appLink(address)).toBeUndefined();
    expect(webLink(address)).toBeUndefined();
  });

  it.each([
    ['', `#${FINGERPRINT}`],
    ['/i/', `#${FINGERPRINT}`],
    ['/i/abc/', `#${FINGERPRINT}`],
    ['/invite/abc', `#${FINGERPRINT}`],
    [`/i/${'a'.repeat(65)}`, `#${FINGERPRINT}`],
    ['/i/abc', ''],
    ['/i/abc', '#'],
    ['/i/abc', `#${FINGERPRINT.toUpperCase()}`],
    ['/i/abc', `#${FINGERPRINT}x`],
    ['/i/abc', `#${FINGERPRINT}#`],
  ])('refuses path %j with fragment %j', (pathname, hash) => {
    expect(appLink({ host: 'amigos.example.com', pathname, hash })).toBeUndefined();
  });
});

describe('recovery links', () => {
  const recoveryCode = fc.stringMatching(/^[A-Za-z2-7]{26}$/);

  test.prop([host, recoveryCode, fingerprint])(
    'keep every part of a well-formed recovery link',
    (host, code, fingerprint) => {
      const address = { host, pathname: `/r/${code}`, hash: `#${fingerprint}` };
      expect(appLink(address)).toBe(`partycast://${host}/r/${code}#${fingerprint}`);
      expect(webLink(address)).toMatch(new RegExp(`/r/${code}#${fingerprint}$`));
    },
  );

  it.each([
    'abc',
    'ucq2fi5euwtkpkfjvkv2zlnov',
    'ucq2fi5euwtkpkfjvkv2zlnov44',
    'ucq2fi5euwtkpkfjvkv2zlnov1',
  ])('refuses the code %j', (code) => {
    const address = { host: 'amigos.example.com', pathname: `/r/${code}`, hash: `#${FINGERPRINT}` };
    expect(appLink(address)).toBeUndefined();
  });
});

describe('webLink', () => {
  it.each([
    ['localhost:8480', 'http://localhost:8480'],
    ['127.0.0.1', 'http://127.0.0.1'],
    ['[::1]:8480', 'http://[::1]:8480'],
    ['localhost.example.com', 'https://localhost.example.com'],
    ['amigos.example.com:8443', 'https://amigos.example.com:8443'],
  ])('uses the origin the app derives for %s', (host, origin) => {
    const link = webLink({ host, pathname: '/i/abc', hash: `#${FINGERPRINT}` });
    expect(link).toBe(`${origin}/i/abc#${FINGERPRINT}`);
  });
});

describe('detectPlatform', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', 'windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 'macos'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'linux'],
    ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64) Firefox/140.0', 'linux'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile', undefined],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', undefined],
    ['Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) Chrome/140.0', undefined],
    ['Mozilla/5.0 (Darwin) curl', undefined],
    ['', undefined],
  ])('reads %j as %s', (userAgent, platform) => {
    expect(detectPlatform({ userAgent })).toBe(platform);
  });

  it('prefers client hints', () => {
    const userAgentData = { platform: 'macOS' };
    expect(detectPlatform({ userAgent: 'Mozilla/5.0', userAgentData })).toBe('macos');
  });
});

/** The page template with each text replaced by its key, as the server renders it. */
function loadPage(): void {
  const template = readFileSync(join(import.meta.dirname, 'landing.html'), 'utf8');
  const html = template
    .replace('{{script}}', '')
    .replaceAll('{{download}}', 'https://example.com/download')
    .replaceAll(/\{\{(\w+)\}\}/g, '$1');
  document.documentElement.innerHTML = new DOMParser().parseFromString(
    html,
    'text/html',
  ).documentElement.innerHTML;
}

function environment(hash: string, clipboard?: Pick<Clipboard, 'writeText'>) {
  const listeners: (() => void)[] = [];
  const location = { host: 'amigos.example.com', pathname: '/i/abc', hash };
  const navigator = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', clipboard };
  return {
    location,
    navigator,
    addEventListener: (_type: 'hashchange', listener: () => void) => listeners.push(listener),
    changeHash(next: string) {
      location.hash = next;
      for (const listener of listeners) listener();
    },
  };
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

describe('start', () => {
  beforeEach(loadPage);

  it('enables the open button and the link to copy for a full invitation', () => {
    start(document, environment(`#${FINGERPRINT}`));
    const open = byId<HTMLAnchorElement>('open');
    expect(open.getAttribute('href')).toBe(`partycast://amigos.example.com/i/abc#${FINGERPRINT}`);
    expect(byId('broken').hidden).toBe(true);
    expect(byId<HTMLInputElement>('link').value).toBe(
      `https://amigos.example.com/i/abc#${FINGERPRINT}`,
    );
    expect(byId<HTMLButtonElement>('copy').disabled).toBe(false);
  });

  it('explains a broken fragment and leaves the button without a link', () => {
    start(document, environment('#pc1-tampered'));
    expect(byId('open').hasAttribute('href')).toBe(false);
    expect(byId('broken').hidden).toBe(false);
    expect(byId<HTMLInputElement>('link').value).toBe('');
    expect(byId<HTMLButtonElement>('copy').disabled).toBe(true);
  });

  it('follows changes to the fragment', () => {
    const env = environment('');
    start(document, env);
    env.changeHash(`#${FINGERPRINT}`);
    expect(byId('open').hasAttribute('href')).toBe(true);
    env.changeHash('#nope');
    expect(byId('open').hasAttribute('href')).toBe(false);
  });

  it('highlights the visitor’s platform only', () => {
    start(document, environment(`#${FINGERPRINT}`));
    const detected = [...document.querySelectorAll<HTMLElement>('[data-detected]')];
    expect(detected.map((button) => button.dataset.platform)).toEqual(['linux']);
    expect(detected[0]?.querySelector<HTMLElement>('.detected')?.hidden).toBe(false);
  });

  it('highlights nothing on an unknown platform', () => {
    const env = environment(`#${FINGERPRINT}`);
    env.navigator.userAgent = 'Mozilla/5.0 (iPad)';
    start(document, env);
    expect(document.querySelectorAll('[data-detected]')).toHaveLength(0);
  });

  it('copies the link and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    start(document, environment(`#${FINGERPRINT}`, { writeText }));
    byId('copy').click();
    await vi.waitFor(() => expect(byId('copy-status').textContent).toBe('copied'));
    expect(writeText).toHaveBeenCalledWith(`https://amigos.example.com/i/abc#${FINGERPRINT}`);
  });

  it.each([
    ['refuses', { writeText: () => Promise.reject(new Error('denied')) }],
    ['is unavailable', undefined],
  ])('leaves the link selected when the clipboard %s', async (_, clipboard) => {
    start(document, environment(`#${FINGERPRINT}`, clipboard));
    byId('copy').click();
    await vi.waitFor(() => expect(byId('copy-status').textContent).toBe('copy_failed'));
    const link = byId<HTMLInputElement>('link');
    expect([link.selectionStart, link.selectionEnd]).toEqual([0, link.value.length]);
  });

  it('starts by itself on the page', async () => {
    vi.resetModules();
    await import('./landing.js');
    // jsdom's address has no invitation in it.
    expect(byId('broken').hidden).toBe(false);
  });

  it('reports a page without its elements', () => {
    document.body.innerHTML = '';
    expect(() => start(document, environment(''))).toThrow('#open is missing from the page');
  });
});
