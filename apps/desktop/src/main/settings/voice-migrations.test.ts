// Migrations of the voice settings beyond version 6: the share picker's quality.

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
