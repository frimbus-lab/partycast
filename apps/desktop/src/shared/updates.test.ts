import { describe, expect, it } from 'vitest';

import { isBusy, isMediaActivity, isTrayCommand, NO_MEDIA, releaseUrl } from './updates';

describe('the updates contract', () => {
  it('links a release’s page on GitHub', () => {
    expect(releaseUrl('1.2.3')).toBe(
      'https://github.com/frimbus-lab/partycast/releases/tag/v1.2.3',
    );
    expect(releaseUrl('1.0.0/../x')).toBe(
      'https://github.com/frimbus-lab/partycast/releases/tag/v1.0.0%2F..%2Fx',
    );
  });

  it('accepts exactly six booleans as media activity', () => {
    expect(isMediaActivity(NO_MEDIA)).toBe(true);
    expect(isMediaActivity(null)).toBe(false);
    expect(isMediaActivity({ ...NO_MEDIA, voice: 1 })).toBe(false);
  });

  it('is busy in voice, sharing, on camera or with unsent work', () => {
    expect(isBusy(NO_MEDIA)).toBe(false);
    expect(isBusy({ ...NO_MEDIA, voice: true })).toBe(true);
    expect(isBusy({ ...NO_MEDIA, screen: true })).toBe(true);
    expect(isBusy({ ...NO_MEDIA, camera: true })).toBe(true);
    expect(isBusy({ ...NO_MEDIA, unsentWork: true })).toBe(true);
  });

  it('knows the tray’s commands only', () => {
    expect(isTrayCommand('toggleMute')).toBe(true);
    expect(isTrayCommand('toggleDeafen')).toBe(true);
    expect(isTrayCommand('quit')).toBe(false);
  });
});
