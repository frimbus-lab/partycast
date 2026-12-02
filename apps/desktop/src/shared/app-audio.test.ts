import { describe, expect, it } from 'vitest';

import { APP_AUDIO_FAILURES, isAppAudioStatus, isShareAudio } from './app-audio';

describe('isAppAudioStatus', () => {
  it('accepts the statuses the main process sends', () => {
    expect(isAppAudioStatus({ state: 'running' })).toBe(true);
    for (const reason of APP_AUDIO_FAILURES) {
      expect(isAppAudioStatus({ state: 'failed', reason })).toBe(true);
    }
  });

  it.each([
    null,
    'running',
    { state: 'running', extra: 1 },
    { state: 'failed' },
    { state: 'failed', reason: 'nope' },
    { state: 'paused' },
  ])('refuses %j', (status) => {
    expect(isAppAudioStatus(status)).toBe(false);
  });
});

describe('isShareAudio', () => {
  it('knows the three sounds', () => {
    expect(['app', 'system', 'none'].every(isShareAudio)).toBe(true);
    expect(isShareAudio(true)).toBe(false);
  });
});
