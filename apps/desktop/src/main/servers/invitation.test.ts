import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  appLinkAuthority,
  fingerprintText,
  invitationCode,
  serverOrigin,
} from '../test-support/arbitraries';
import {
  carriesAppLink,
  findAppLink,
  formatInvitation,
  isLoopbackHost,
  isPinnedInvitationLink,
  parseInvitation,
} from './invitation';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
const invitation = fc.record({
  origin: serverOrigin,
  code: invitationCode,
  fingerprint: fingerprintText,
});
const appLink = fc
  .tuple(appLinkAuthority, invitationCode, fingerprintText)
  .map(([{ authority, origin }, code, fingerprint]) => ({
    link: `partycast://${authority}/i/${code}#${fingerprint}`,
    expected: { origin, code, fingerprint },
  }));

describe('parseInvitation: web links (joining spec §1)', () => {
  test.prop([invitation])('round-trips every valid invitation', (value) => {
    expect(parseInvitation(formatInvitation(value))).toEqual(value);
  });

  it('reads the example from the specification', () => {
    expect(parseInvitation(`https://amigos.example.com/i/mfrggzdfmztwq2lk#${FINGERPRINT}`)).toEqual(
      { origin: 'https://amigos.example.com', code: 'mfrggzdfmztwq2lk', fingerprint: FINGERPRINT },
    );
  });

  test.prop([invitation, fc.constantFrom('?', '?x=1', '/', '/extra', '%20', '-', '.')])(
    'rejects anything after the code but the fragment',
    (value, suffix) => {
      const link = `${value.origin}/i/${value.code}${suffix}#${value.fingerprint}`;
      expect(parseInvitation(link)).toBeUndefined();
    },
  );

  test.prop([invitation, fc.constantFrom('user@', 'user:pass@', ':@')])(
    'rejects credentials',
    (value, credentials) => {
      const link = formatInvitation(value).replace('://', `://${credentials}`);
      expect(parseInvitation(link)).toBeUndefined();
    },
  );

  test.prop([invitation, fc.constantFrom('', 'PC1-', 'pc1-', 'pc2-')])(
    'rejects a missing or malformed fingerprint',
    (value, prefix) => {
      const fingerprint = prefix === '' ? '' : `${prefix}${value.fingerprint.slice(4, 35)}`;
      expect(parseInvitation(`${value.origin}/i/${value.code}#${fingerprint}`)).toBeUndefined();
      expect(parseInvitation(`${value.origin}/i/${value.code}`)).toBeUndefined();
    },
  );

  test.prop([invitation, fc.constantFrom('/i', '/invite/', '/I/', '/i//', '/x/i/')])(
    'rejects other paths',
    (value, path) => {
      const link = `${value.origin}${path}${value.code}#${value.fingerprint}`;
      expect(parseInvitation(link)).toBeUndefined();
    },
  );

  test.prop([invitation, fc.constantFrom('-', '_', '.', '%41', 'é', '~')])(
    'rejects codes with anything but ASCII letters and digits',
    (value, character) => {
      expect(
        parseInvitation(formatInvitation({ ...value, code: `${value.code}${character}` })),
      ).toBeUndefined();
    },
  );

  test.prop([invitation])('rejects codes longer than 64 characters', (value) => {
    const code = value.code.padEnd(65, 'a');
    expect(parseInvitation(formatInvitation({ ...value, code }))).toBeUndefined();
  });

  test.prop([invitation, fc.nat(), fc.constantFrom(' ', '\t', '\n', '\r', '\u0000')])(
    'rejects whitespace and control characters anywhere',
    (value, position, character) => {
      const link = formatInvitation(value);
      const at = position % (link.length + 1);
      expect(parseInvitation(`${link.slice(0, at)}${character}${link.slice(at)}`)).toBeUndefined();
    },
  );

  it.each([
    `http://amigos.example.com/i/abc#${FINGERPRINT}`,
    `ftp://amigos.example.com/i/abc#${FINGERPRINT}`,
    `file:///i/abc#${FINGERPRINT}`,
    `https://[2001:db8::1]/i/abc#${FINGERPRINT}`,
    `https://amigos.example.com./i/abc#${FINGERPRINT}`,
    `https://bücher.example/i/abc#${FINGERPRINT}`,
    `/i/abc#${FINGERPRINT}`,
    `amigos.example.com/i/abc#${FINGERPRINT}`,
    '',
    'not a link',
    `https://amigos.example.com/i/${'a'.repeat(2048)}#${FINGERPRINT}`,
  ])('rejects %s', (link) => {
    expect(parseInvitation(link)).toBeUndefined();
  });
});

describe('parseInvitation: app links', () => {
  test.prop([appLink])('maps to https, or to http for loopback hosts', ({ link, expected }) => {
    expect(parseInvitation(link)).toEqual(expected);
  });

  it.each([
    ['partycast://amigos.example.com/i/abc', 'https://amigos.example.com'],
    ['partycast://amigos.example.com:8443/i/abc', 'https://amigos.example.com:8443'],
    ['partycast://localhost:8480/i/abc', 'http://localhost:8480'],
    ['partycast://127.0.0.1/i/abc', 'http://127.0.0.1'],
    ['partycast://127.10.20.30:1/i/abc', 'http://127.10.20.30:1'],
    ['partycast://[::1]:8480/i/abc', 'http://[::1]:8480'],
  ])('reads %s as %s', (link, origin) => {
    expect(parseInvitation(`${link}#${FINGERPRINT}`)?.origin).toBe(origin);
  });

  it.each([
    'partycast:///i/abc',
    'partycast:/amigos.example.com/i/abc',
    'partycast:amigos.example.com/i/abc',
    'partycast://user@amigos.example.com/i/abc',
    'partycast://amigos.example.com/i/abc?x',
    'partycast://amigos.example.com/i/abc/def',
    'partycast://amigos.example.com/abc',
    'partycast://[2001:db8::1]/i/abc',
    'partycast://amigos.example.com:0/i/abc',
    'partycast://amigos.example.com:65536/i/abc',
    'partycast://amigos example.com/i/abc',
    'partycast://10.0.0.1:99999/i/abc',
    'partycasts://amigos.example.com/i/abc',
  ])('rejects %s', (link) => {
    expect(parseInvitation(`${link}#${FINGERPRINT}`)).toBeUndefined();
  });
});

describe('findAppLink', () => {
  test.prop([fc.array(fc.string()), appLink, fc.array(fc.string())])(
    'finds an app link among other arguments',
    (before, { link, expected }, after) => {
      const others = (args: string[]) => args.filter((arg) => !arg.startsWith('partycast:'));
      expect(findAppLink([...others(before), link, ...others(after)])).toEqual(expected);
    },
  );

  it('takes the last app link that parses and ignores web links', () => {
    const first = `partycast://a.example/i/one#${FINGERPRINT}`;
    const last = `PARTYCAST://b.example/i/two#${FINGERPRINT}`;
    const args = [
      '/usr/bin/partycast',
      first,
      last,
      'partycast://broken',
      `https://c.example/i/x#${FINGERPRINT}`,
    ];
    expect(findAppLink(args)?.origin).toBe('https://b.example');
    expect(findAppLink(['/usr/bin/partycast', '--flag'])).toBeUndefined();
  });
});

describe('isLoopbackHost', () => {
  it.each(['localhost', '[::1]', '127.0.0.1', '127.255.255.255'])('accepts %s', (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each(['localhost.example', '128.0.0.1', '[::2]', '127.0.0', 'example.com'])(
    'refuses %s',
    (host) => {
      expect(isLoopbackHost(host)).toBe(false);
    },
  );
});

describe('isPinnedInvitationLink', () => {
  test.prop([invitation])('accepts exactly the web link of the pinned server', (value) => {
    expect(isPinnedInvitationLink(value, formatInvitation(value))).toBe(true);
  });

  test.prop([invitation, serverOrigin, fingerprintText])(
    'refuses a link to another origin or fingerprint',
    (value, origin, fingerprint) => {
      fc.pre(origin !== value.origin && fingerprint !== value.fingerprint);
      const link = formatInvitation(value);
      expect(isPinnedInvitationLink({ ...value, origin }, link)).toBe(false);
      expect(isPinnedInvitationLink({ ...value, fingerprint }, link)).toBe(false);
    },
  );

  const server = { origin: 'https://amigos.example.com', fingerprint: FINGERPRINT };
  it.each([
    ['an app link', `partycast://amigos.example.com/i/abc#${FINGERPRINT}`],
    ['a code with symbols', `https://amigos.example.com/i/a-b#${FINGERPRINT}`],
    ['a code too long', `https://amigos.example.com/i/${'a'.repeat(65)}#${FINGERPRINT}`],
    ['no code', `https://amigos.example.com/i/#${FINGERPRINT}`],
    ['a trailing slash', `https://amigos.example.com/i/abc/#${FINGERPRINT}`],
    ['an upper-case host', `https://AMIGOS.example.com/i/abc#${FINGERPRINT}`],
    ['other text', 'copy me'],
  ])('refuses %s', (_, link) => {
    expect(isPinnedInvitationLink(server, link)).toBe(false);
  });
});

describe('a command line with an app link', () => {
  it('counts any partycast: argument, even a malformed one', () => {
    expect(carriesAppLink(['partycast', '--flag', 'PartyCast://nonsense'])).toBe(true);
    expect(carriesAppLink(['partycast:'])).toBe(true);
    expect(carriesAppLink(['partycast', '--user-data-dir=/tmp/partycast:x'])).toBe(false);
    expect(carriesAppLink([])).toBe(false);
  });
});
