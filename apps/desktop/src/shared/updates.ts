// Updates and the tray (ADR 0014): what the main process tells the renderer about this
// version and newer ones, and what the renderer tells it about live media, so the tray
// can show it and an update never restarts the app in the middle of a call. Plain types
// and checks, so the renderer can import them.

/** The one place releases come from (docs/architecture.md, "Distribution and trust"). */
export const RELEASES_URL = 'https://github.com/frimbus-lab/partycast/releases';

/** A release's page on GitHub, with its notes and downloads. */
export function releaseUrl(version: string): string {
  return `${RELEASES_URL}/tag/v${encodeURIComponent(version)}`;
}

/** The only release channel for now: published GitHub Releases, no pre-releases. */
export type UpdateChannelName = 'stable';

/**
 * How a newer version reaches this copy of the app:
 * - `automatic`: downloaded and installed by the app (Windows installer, Linux AppImage);
 * - `manual`: the app says a version is out and opens its release page (macOS, whose
 *   automatic install needs a Developer ID signature the project does not use);
 * - `package`: the same, for a Linux deb, rpm or pacman package, which belongs to the
 *   package manager and is updated through it (ADR 0028);
 * - `unavailable`: the app cannot even check (Linux from neither an AppImage nor a
 *   package, such as an unpacked copy); the person gets the releases page;
 * - `none`: development and test builds, where the updater does nothing.
 */
export type InstallMode = 'automatic' | 'manual' | 'package' | 'unavailable' | 'none';

/** Whether this copy looks for new versions at all. */
export function checksForUpdates(mode: InstallMode): boolean {
  return mode === 'automatic' || installsByHand(mode);
}

/** Whether the person installs new versions themselves, from the release page. */
export function installsByHand(mode: InstallMode): boolean {
  return mode === 'manual' || mode === 'package';
}

export type UpdatePhase =
  /** Not checked yet in this session. */
  | 'idle'
  | 'checking'
  | 'upToDate'
  /** A newer version is out and not downloaded. */
  | 'available'
  | 'downloading'
  /** Downloaded: installs on restart, or on the next quit. */
  | 'ready'
  | 'installing';

/**
 * What went wrong last: the check, the download, or the install, after which the
 * downloaded release waits for another try. Cleared by the next success.
 */
export type UpdateProblem = 'check' | 'download' | 'install';

export interface UpdateStatus {
  /** This app's version. */
  readonly version: string;
  readonly channel: UpdateChannelName;
  readonly mode: InstallMode;
  readonly phase: UpdatePhase;
  /** The newest version found that is newer than this one, if any. */
  readonly latest: string | null;
  /** When the last check finished, successful or not, in ms since the epoch. */
  readonly checkedAt: number | null;
  /** Download progress, 0 to 100, while downloading. */
  readonly percent: number | null;
  readonly problem: UpdateProblem | null;
}

/**
 * Live media and unsent work, as the renderer reports them: what the tray shows while the
 * window is hidden, and what a restart to update must not cut off or throw away.
 */
export interface MediaActivity {
  /** In a voice channel, or joining one. */
  readonly voice: boolean;
  /** The microphone is open: in voice, neither muted nor deafened, allowed to speak. */
  readonly microphone: boolean;
  readonly screen: boolean;
  readonly camera: boolean;
  /** Watching others' streams in the voice view: the display is kept awake for it. */
  readonly watching: boolean;
  /** For the tray's Mute and Deafen items. */
  readonly muted: boolean;
  readonly deafened: boolean;
  /**
   * Work a restart would lose: a draft (drafts live in memory only), a message being sent
   * or waiting to be retried, or an invitation being joined.
   */
  readonly unsentWork: boolean;
}

export const NO_MEDIA: MediaActivity = {
  voice: false,
  microphone: false,
  screen: false,
  camera: false,
  watching: false,
  muted: false,
  deafened: false,
  unsentWork: false,
};

const MEDIA_KEYS = Object.keys(NO_MEDIA) as readonly (keyof MediaActivity)[];

/** Exactly the booleans of `MediaActivity`; anything else from IPC is refused. */
export function isMediaActivity(value: unknown): value is MediaActivity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return (
    keys.length === MEDIA_KEYS.length &&
    MEDIA_KEYS.every((key) => typeof (value as Record<string, unknown>)[key] === 'boolean')
  );
}

/**
 * Whether a restart now would cut someone off or lose their work: in voice, sharing, on
 * camera, or with something unsent.
 */
export function isBusy(activity: MediaActivity): boolean {
  return activity.voice || activity.screen || activity.camera || activity.unsentWork;
}

/** What the tray asks of the renderer. */
export type TrayCommand = 'toggleMute' | 'toggleDeafen';

export function isTrayCommand(value: unknown): value is TrayCommand {
  return value === 'toggleMute' || value === 'toggleDeafen';
}
