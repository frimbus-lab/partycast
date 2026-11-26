import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import { linkAt, MAX_LINK_LENGTH } from '../shared/link';
import { type LinkPorts, OPENS_PER_MINUTE, OpenThrottle, openExternalLink } from './links';

/** Ports with a clock that moves a minute between calls unless a test holds it. */
function ports(answer = true, clock = { now: 0, step: 60_000 }) {
  return {
    confirm: vi.fn<LinkPorts['confirm']>(() => Promise.resolve(answer)),
    open: vi.fn<LinkPorts['open']>(() => Promise.resolve()),
    throttle: new OpenThrottle(() => {
      clock.now += clock.step;
      return clock.now;
    }),
  };
}

describe('openExternalLink: what it refuses (ADR 0008)', () => {
  it.each([
    'http://example.com/',
    'javascript:alert(1)',
    'JAVASCRIPT://example.com/%0aalert(1)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'partycast://amigos.example/i/x#pc1-a',
    'https://',
    'https:example.com',
    ' https://example.com',
    'https://example.com/ trailing',
    'https://example.com/a.',
    'https://example.com/a)',
    'https://example.com/<b>',
    'https://exa‮mple.com/',
    'https://user@example.com/',
    'https://user:secret@example.com/',
    'https://:secret@example.com/',
    'https://[::1/',
    `https://example.com/${'a'.repeat(MAX_LINK_LENGTH)}`,
  ])('refuses %j', async (url) => {
    const doubles = ports();
    expect(await openExternalLink(url, doubles)).toBe(false);
    expect(doubles.open).not.toHaveBeenCalled();
    expect(doubles.confirm).not.toHaveBeenCalled();
  });

  test.prop([fc.anything().filter((value) => typeof value !== 'string')])(
    'refuses anything that is not a string',
    async (value) => {
      const doubles = ports();
      expect(await openExternalLink(value, doubles)).toBe(false);
      expect(doubles.open).not.toHaveBeenCalled();
    },
  );

  test.prop([fc.string()])(
    'refuses any text that is not exactly a formatted link',
    async (text) => {
      fc.pre(linkAt(text, 0) !== text);
      expect(await openExternalLink(text, ports())).toBe(false);
    },
  );
});

describe('openExternalLink: what it opens', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    ['HTTPS://Example.COM/a_(b)?q=1#x', 'https://example.com/a_(b)?q=1#x'],
    [`https://example.com/${'a'.repeat(MAX_LINK_LENGTH - 20)}`, undefined],
  ])('opens %s in the system browser', async (url, opened) => {
    const doubles = ports();
    expect(await openExternalLink(url, doubles)).toBe(true);
    expect(doubles.open).toHaveBeenCalledWith(opened ?? url);
    expect(doubles.confirm).not.toHaveBeenCalled();
  });

  test.prop([fc.webUrl({ validSchemes: ['https'], withQueryParameters: true })])(
    'opens every https link the parser finds whole, unless it has credentials',
    async (url) => {
      fc.pre(linkAt(url, 0) === url);
      const doubles = ports();
      const credentials = new URL(url).username !== '' || new URL(url).password !== '';
      expect(await openExternalLink(url, doubles)).toBe(!credentials);
    },
  );

  it('asks before opening an internationalized host, showing its Punycode form', async () => {
    const yes = ports(true);
    expect(await openExternalLink('https://exämple.com/', yes)).toBe(true);
    expect(yes.confirm.mock.calls[0]?.[0].hostname).toBe('xn--exmple-cua.com');
    expect(yes.open).toHaveBeenCalledWith('https://xn--exmple-cua.com/');
    const no = ports(false);
    expect(await openExternalLink('https://xn--exmple-cua.com/', no)).toBe(false);
    expect(no.open).not.toHaveBeenCalled();
  });

  it('reports a failure of the system browser as not opened', async () => {
    const doubles = ports();
    doubles.open.mockRejectedValue(new Error('no browser'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await openExternalLink('https://example.com/', doubles)).toBe(false);
  });
});

describe('openExternalLink: a renderer cannot flood the system browser', () => {
  it('opens at most one link a second, and ten a minute', async () => {
    const clock = { now: 0, step: 0 };
    const doubles = ports(true, clock);
    const open = () => openExternalLink('https://example.com/', doubles);
    expect(await open()).toBe(true);
    clock.now += 999;
    expect(await open()).toBe(false);
    for (let n = 2; n <= OPENS_PER_MINUTE; n += 1) {
      clock.now += 1_000;
      expect(await open()).toBe(true);
    }
    clock.now += 1_000;
    expect(await open()).toBe(false);
    expect(doubles.open).toHaveBeenCalledTimes(OPENS_PER_MINUTE);
    clock.now += 60_000;
    expect(await open()).toBe(true);
  });

  it('does not ask about a link it would not open now', async () => {
    const clock = { now: 0, step: 0 };
    const doubles = ports(true, clock);
    await openExternalLink('https://example.com/', doubles);
    expect(await openExternalLink('https://exämple.com/', doubles)).toBe(false);
    expect(doubles.confirm).not.toHaveBeenCalled();
  });

  it('does not count links it refuses', async () => {
    const clock = { now: 0, step: 0 };
    const doubles = ports(true, clock);
    expect(await openExternalLink('http://example.com/', doubles)).toBe(false);
    expect(await openExternalLink('https://example.com/', doubles)).toBe(true);
  });
});
