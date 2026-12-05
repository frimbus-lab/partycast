// Chromium switches that would grant screen capture, a camera or a microphone without
// the person's choice, or put a fake or a file in a device's place: each bypasses the
// screen-capture gate (ADR 0008, 0019) or the permission prompt. A packaged build
// refuses to start with any of them (issue #5); unpackaged builds keep them, since the
// end-to-end and voice tests run with fake devices (e2e/fake-voice.ts).
//
// Refusing, not removing: `app.commandLine.removeSwitch` changes the browser process's
// command line only from the moment main.js runs, and Chromium reads some of these
// earlier or copies them to child processes it may already have started, so removal
// cannot be shown to work for every one of them.

/** Each switch, with where Chromium defines it (chromium/chromium, main, December 2026). */
export const CAPTURE_BYPASS_SWITCHES = [
  // content/public/common/content_switches.cc
  'use-fake-ui-for-media-stream',
  'auto-accept-camera-and-microphone-capture',
  'enable-usermedia-screen-capturing',
  // media/base/media_switches.cc
  'use-fake-device-for-media-stream',
  'use-file-for-fake-video-capture',
  'use-file-for-fake-audio-capture',
  'auto-grant-captured-surface-control-prompt',
  'use-fake-native-screen-capture-picker',
  // chrome/common/chrome_switches.h: Chrome's own, which Electron does not build today.
  'auto-select-desktop-capture-source',
  'auto-select-screen-capture-source',
  'auto-select-tab-capture-source-by-title',
  'auto-select-window-capture-source-by-title',
  'auto-accept-this-tab-capture',
] as const;

export type CaptureBypassSwitch = (typeof CAPTURE_BYPASS_SWITCHES)[number];

/** What the launch check reads from Electron's `app`. */
export interface Launch {
  readonly isPackaged: boolean;
  readonly commandLine: { hasSwitch(name: string): boolean };
}

/** The first bypassing switch a packaged launch carries, which refuses it; else none. */
export function refusedSwitch(launch: Launch): CaptureBypassSwitch | undefined {
  if (!launch.isPackaged) {
    return undefined;
  }
  return CAPTURE_BYPASS_SWITCHES.find((name) => launch.commandLine.hasSwitch(name));
}

/** What a refused launch says, on stderr and in a native dialog where there is one. */
export function refusalText(name: CaptureBypassSwitch): string {
  return `PartyCast does not start with --${name}: it would let capture or a device in without your choice. Start PartyCast without it.`;
}
