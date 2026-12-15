// The voice settings as a stored file keeps them: each one that fits is kept, and each
// that does not, or is missing, falls back to its default alone.

import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, DEFAULT_VOICE, SETTINGS_VERSION } from '../../shared/settings';
import { readDocument } from './document';

describe('stored voice settings', () => {
  it('takes the defaults when voice is not an object', () => {
    const odd = readDocument(JSON.stringify({ ...DEFAULT_SETTINGS, version: 6, voice: 'loud' }));
    expect(odd.settings.voice).toEqual(DEFAULT_VOICE);
  });

  it('keeps background blur on once stored, and turns off a value that does not fit', () => {
    const at = (cameraBlur: unknown) =>
      readDocument(
        JSON.stringify({
          ...DEFAULT_SETTINGS,
          version: SETTINGS_VERSION,
          voice: { ...DEFAULT_VOICE, cameraBlur },
        }),
      ).settings.voice.cameraBlur;
    expect(at(true)).toBe(true);
    expect(at('yes')).toBe(false);
  });

  it('keeps a stored mode and delay that fit, and resets each alone when it does not', () => {
    const at = (voice: Record<string, unknown>) =>
      readDocument(
        JSON.stringify({
          ...DEFAULT_SETTINGS,
          version: SETTINGS_VERSION,
          voice: { ...DEFAULT_VOICE, ...voice },
        }),
      ).settings.voice;
    expect(at({ inputMode: 'pushToMute', releaseDelay: 1250 })).toMatchObject({
      inputMode: 'pushToMute',
      releaseDelay: 1250,
    });
    // A mode from a newer build is unknown here: voice activity, as before push to mute.
    expect(at({ inputMode: 'pushToShout', releaseDelay: 900 })).toEqual({
      ...DEFAULT_VOICE,
      releaseDelay: 900,
    });
    expect(at({ inputMode: 'pushToTalk', releaseDelay: 5000 })).toEqual({
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk',
    });
  });

  it('keeps a share quality that fits, and resets one that does not', () => {
    const at = (shareQuality: unknown) =>
      readDocument(
        JSON.stringify({
          ...DEFAULT_SETTINGS,
          version: SETTINGS_VERSION,
          voice: { ...DEFAULT_VOICE, shareQuality },
        }),
      ).settings.voice.shareQuality;
    expect(at('highest')).toBe('highest');
    expect(at('ultra')).toBe('standard');
  });
});
