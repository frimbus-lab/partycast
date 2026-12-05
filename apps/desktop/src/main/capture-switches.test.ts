import { describe, expect, it } from 'vitest';

import { CAPTURE_BYPASS_SWITCHES, refusalText, refusedSwitch } from './capture-switches';

/** A launch with `switches` on its command line, as Electron's `app` reports it. */
const launch = (isPackaged: boolean, switches: readonly string[]) => ({
  isPackaged,
  commandLine: { hasSwitch: (name: string) => switches.includes(name) },
});

describe('Chromium switches that bypass the capture gate', () => {
  it('include the fake media prompt and devices, and the automatic capture choices', () => {
    expect(CAPTURE_BYPASS_SWITCHES).toEqual(
      expect.arrayContaining([
        'use-fake-ui-for-media-stream',
        'use-fake-device-for-media-stream',
        'auto-select-desktop-capture-source',
        'auto-accept-this-tab-capture',
        'auto-accept-camera-and-microphone-capture',
        'use-file-for-fake-video-capture',
        'use-file-for-fake-audio-capture',
      ]),
    );
  });

  it.each(CAPTURE_BYPASS_SWITCHES)('refuse a packaged launch with --%s', (name) => {
    expect(refusedSwitch(launch(true, ['user-data-dir', name]))).toBe(name);
  });

  it('let every packaged launch without them start', () => {
    expect(refusedSwitch(launch(true, []))).toBeUndefined();
    expect(refusedSwitch(launch(true, ['user-data-dir', 'no-sandbox']))).toBeUndefined();
  });

  it('stay allowed in a build that is not packaged, for the tests', () => {
    expect(refusedSwitch(launch(false, [...CAPTURE_BYPASS_SWITCHES]))).toBeUndefined();
  });

  it('are named in the refusal', () => {
    expect(refusalText('use-fake-ui-for-media-stream')).toMatch(
      /^PartyCast does not start with --use-fake-ui-for-media-stream: /,
    );
  });
});
