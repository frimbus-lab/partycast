import { describe, expect, it } from 'vitest';

import type { ServerFailure } from '../../shared/servers';
import { createTranslator } from '../i18n/translate';
import { isPassing, looksLikeRecoveryLink, refusal } from './recover-text';

const preview = { name: 'Os Amigos', origin: 'https://amigos.example.com', joined: false };

describe('refusal', () => {
  const { t } = createTranslator('en');
  const text = (failure: ServerFailure, joined = false) =>
    refusal(t, failure, { ...preview, joined }).text;

  it('says every refusal of a code the same way, naming the community', () => {
    expect(text({ reason: 'invitation_invalid' })).toBe(
      'This recovery link no longer works. It was used, it expired or was revoked, or whoever made it can no longer make one. Ask an admin of Os Amigos for a new link.',
    );
  });

  it.each([
    ['banned', 'This device is banned from Os Amigos'],
    ['feature_disabled', 'Os Amigos runs a server version that cannot take recovery links'],
    ['fingerprint_mismatch', 'does not match its fingerprint'],
    ['pin_conflict', 'This device knows https://amigos.example.com with a different fingerprint'],
    ['invalid_link', 'This recovery link is incomplete'],
  ] as const)('says why for %s, and offers no retry', (reason, words) => {
    const said = refusal(t, { reason }, preview);
    expect(said.text).toContain(words);
    expect(said).toMatchObject({ retry: false, leave: false });
  });

  it('still says why before the community is known', () => {
    expect(refusal(t, { reason: 'pin_conflict' }).text).toContain('with a different fingerprint');
    expect(refusal(t, { reason: 'key_in_use' })).toMatchObject({ leave: false, retry: false });
    expect(refusal(t, { reason: 'banned' }).text).toContain('This device is banned');
  });

  it('offers to leave the other membership only when this device is signed in there', () => {
    expect(refusal(t, { reason: 'key_in_use' }, { ...preview, joined: true })).toMatchObject({
      leave: true,
      text: expect.stringContaining('Leave that other membership first'),
    });
    expect(refusal(t, { reason: 'key_in_use' }, preview)).toMatchObject({
      leave: false,
      text: expect.stringContaining('Recover on another device instead.'),
    });
  });

  it('lets the person retry what may pass, in plain words', () => {
    expect(refusal(t, { reason: 'unreachable' })).toMatchObject({
      retry: true,
      text: expect.stringContaining('Could not reach the server'),
    });
    expect(refusal(t, { reason: 'incompatible', update: 'server' }).retry).toBe(false);
  });

  it('speaks Brazilian Portuguese', () => {
    const pt = createTranslator('pt-BR').t;
    expect(refusal(pt, { reason: 'invitation_invalid' }, preview).text).toContain(
      'Este link de recuperação não funciona mais.',
    );
  });
});

describe('isPassing', () => {
  it('keeps the form for failures that may pass, and ends it for the rest', () => {
    expect(isPassing({ reason: 'server_down' })).toBe(true);
    expect(isPassing({ reason: 'rate_limited' })).toBe(true);
    expect(isPassing({ reason: 'banned' })).toBe(false);
    expect(isPassing({ reason: 'key_in_use' })).toBe(false);
  });
});

describe('looksLikeRecoveryLink', () => {
  it('tells a recovery link from an invitation by its path', () => {
    expect(looksLikeRecoveryLink('https://amigos.example.com/r/abc#pc1-x')).toBe(true);
    expect(looksLikeRecoveryLink('partycast://amigos.example.com:8443/r/abc#pc1-x')).toBe(true);
    expect(looksLikeRecoveryLink('https://amigos.example.com/i/abc#pc1-x')).toBe(false);
    expect(looksLikeRecoveryLink('https://amigos.example.com/x/r/abc')).toBe(false);
    expect(looksLikeRecoveryLink('not a link')).toBe(false);
  });
});
