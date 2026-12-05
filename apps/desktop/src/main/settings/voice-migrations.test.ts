// Migrations of the voice settings beyond version 6: the share picker's quality, the
// sound cues, and push-to-talk's release delay.

import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, DEFAULT_VOICE, SETTINGS_VERSION } from '../../shared/settings';
import { readDocument } from './document';

describe('voice settings migrations', () => {
  it('adds the share quality in version 7, Balanced, keeping the rest of voice', () => {
    const { shareQuality: _, ...v6Voice } = { ...DEFAULT_VOICE, inputMode: 'pushToTalk' as const };
    const v6 = { ...DEFAULT_SETTINGS, version: 6, voice: v6Voice };
    const loaded = readDocument(JSON.stringify(v6));
    expect(loaded.state).toBe('migrated');
    expect(loaded.settings.voice).toEqual({
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk',
      shareQuality: 'standard',
    });
    const odd = readDocument(JSON.stringify({ ...v6, voice: 'loud' }));
    expect(odd.settings.voice).toEqual(DEFAULT_VOICE);
  });

  it('adds sounds in version 8, on at half volume, keeping the rest of voice', () => {
    const {
      sounds: _,
      soundVolume: __,
      ...v7Voice
    } = { ...DEFAULT_VOICE, shareQuality: 'high' as const };
    const v7 = { ...DEFAULT_SETTINGS, version: 7, voice: v7Voice };
    const loaded = readDocument(JSON.stringify(v7));
    expect(loaded.state).toBe('migrated');
    expect(loaded.settings.voice).toEqual({ ...DEFAULT_VOICE, shareQuality: 'high' });
    expect(loaded.settings.voice).toMatchObject({ sounds: true, soundVolume: 50 });
  });

  it('adds the release delay in version 9, 200 ms, keeping the rest of voice', () => {
    const { releaseDelay: _, ...v8Voice } = {
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk' as const,
      pushToTalkKey: 'KeyV',
    };
    const v8 = { ...DEFAULT_SETTINGS, version: 8, voice: v8Voice };
    const loaded = readDocument(JSON.stringify(v8));
    expect(loaded.state).toBe('migrated');
    expect(loaded.settings.voice).toEqual({
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk',
      pushToTalkKey: 'KeyV',
      releaseDelay: 200,
    });
    const odd = readDocument(JSON.stringify({ ...v8, voice: 'loud' }));
    expect(odd.settings.voice).toEqual(DEFAULT_VOICE);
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
