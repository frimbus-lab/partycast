// Migrations of the voice settings beyond version 6: the share picker's quality and
// the sound cues.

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
