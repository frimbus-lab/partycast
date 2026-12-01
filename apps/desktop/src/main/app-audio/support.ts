// Where one application's sound can be captured (ADR 0027): Windows 10 2004 (build
// 19041) and later, with the capture helper installed. The window a source id names,
// for the helper: Electron's window sources are `window:<handle>:<n>` (main/capture.ts).

import type { AppAudioSupport } from '../../shared/app-audio';

/** Process loopback arrived in Windows 10 2004. */
export const MIN_WINDOWS_BUILD = 19_041;

export interface Platform {
  /** `process.platform`. */
  readonly platform: string;
  /** `os.release()`, such as `10.0.22631`. */
  readonly release: string;
  /** Whether the helper's executable exists. */
  readonly helperInstalled: boolean;
}

/** Why the helper cannot run here, or `undefined` when it can. */
export function helperUnavailable({
  platform,
  release,
  helperInstalled,
}: Platform): 'unsupported' | 'oldWindows' | 'missing' | undefined {
  if (platform !== 'win32') {
    return 'unsupported';
  }
  const [major, , build] = release.split('.').map(Number);
  if (major === undefined || build === undefined || major < 10 || build < MIN_WINDOWS_BUILD) {
    return 'oldWindows';
  }
  return helperInstalled ? undefined : 'missing';
}

/** What the picker offers, given what the helper can do and whether the server allows audio. */
export function appAudioSupport(platform: Platform, audioAllowed: boolean): AppAudioSupport {
  return helperUnavailable(platform) ?? (audioAllowed ? 'available' : 'notAllowed');
}

const WINDOW_SOURCE = /^window:([1-9]\d{0,19}):\d{1,10}$/;

/** The window handle in a window source's id, in decimal, or `undefined` for any other id. */
export function windowHandle(sourceId: string): string | undefined {
  const handle = WINDOW_SOURCE.exec(sourceId)?.[1];
  return handle !== undefined && BigInt(handle) < 2n ** 64n ? handle : undefined;
}
