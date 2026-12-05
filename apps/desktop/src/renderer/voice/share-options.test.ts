import { createLocalScreenTracks } from 'livekit-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SHARE_PRESETS, SHARE_QUALITIES } from '../../shared/capture';
import { captureOptions, publishOptions } from './share-options';

/** The app's own Chromium, as LiveKit tells browsers apart: jsdom reads to it as Safari. */
const ELECTRON =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) PartyCast/0.4.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';

afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(navigator, 'userAgent');
});

/** What LiveKit asks `getDisplayMedia` for, given the share's capture options. */
async function displayConstraints(audio: boolean) {
  const getDisplayMedia = vi.fn(() => Promise.reject(new DOMException('stop', 'AbortError')));
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ELECTRON });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia },
  });
  await expect(
    createLocalScreenTracks(captureOptions({ audio, preset: SHARE_PRESETS.standard })),
  ).rejects.toThrow();
  return getDisplayMedia.mock.calls.at(0)?.at(0);
}

describe('what a screen share asks of the capture', () => {
  it('asks for at most the preset’s box, and nothing that fixes its shape', async () => {
    const constraints = await displayConstraints(false);
    // These very constraints are what share-shape.spec.ts captures non-16:9 screens with.
    expect(constraints).toEqual({
      controller: undefined,
      preferCurrentTab: undefined,
      audio: false,
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: 60 },
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'exclude',
      systemAudio: 'exclude',
    });
  });

  it('takes the system’s sound only when the share carries it', async () => {
    expect(await displayConstraints(true)).toMatchObject({ audio: true, systemAudio: 'include' });
  });

  it.each(SHARE_QUALITIES)('encodes %s in one layer, never scaled down by itself', (quality) => {
    const preset = SHARE_PRESETS[quality];
    expect(publishOptions(preset)).toEqual({
      videoCodec: 'h264',
      backupCodec: false,
      simulcast: false,
      screenShareEncoding: { maxBitrate: preset.bitrate, maxFramerate: 60 },
      degradationPreference: 'maintain-framerate',
    });
  });
});
