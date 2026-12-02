// Where updates may come from and how they install, as pure functions (ADR 0014).
// Releases come only from GitHub, over HTTPS; the updater's own session may reach these
// hosts and nothing else, and the renderer gains no network reach from them.

import type { InstallMode } from '../../shared/updates';

/**
 * GitHub's release feed and the hosts its downloads redirect to. electron-updater reads
 * the Atom feed and `latest*.yml` from github.com and fetches the files from GitHub's
 * object storage; it uses the API host only for GitHub Enterprise, so that is left out.
 */
export const UPDATE_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

/** Whether the updater's session may make this request: HTTPS to `UPDATE_HOSTS` only. */
export function isUpdateRequestAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.port === '' &&
      parsed.username === '' &&
      parsed.password === '' &&
      UPDATE_HOSTS.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export interface InstallContext {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  /**
   * Linux: the package format this copy was installed from, as electron-builder writes it
   * into `resources/package-type` for a deb, rpm or pacman package (the file
   * electron-updater reads too); `undefined` without one, as in the AppImage.
   */
  readonly packageType: string | undefined;
  /** Linux: `$APPIMAGE` and `$APPDIR`, which the AppImage runtime sets. */
  readonly appImage: string | undefined;
  readonly appDir: string | undefined;
  /** This executable (`process.execPath`). */
  readonly execPath: string;
  /** A fake update feed for the end-to-end tests, honoured only in unpackaged builds. */
  readonly testFeed: boolean;
}

/** The package formats whose installs the package manager owns (ADR 0028). */
const PACKAGE_TYPES: ReadonlySet<string> = new Set(['deb', 'rpm', 'pacman']);

/**
 * How this copy of the app gets new versions. macOS is always manual: Squirrel.Mac only
 * installs Developer ID–signed updates, and PartyCast's builds are ad-hoc signed. On
 * Linux, a deb, rpm or pacman install belongs to the package manager, so the app never
 * replaces its own files there; only a copy running from an AppImage installs updates.
 */
export function installMode(context: InstallContext): InstallMode {
  if (!context.packaged) {
    return context.testFeed ? 'automatic' : 'none';
  }
  if (context.platform === 'darwin') {
    return 'manual';
  }
  if (context.platform !== 'linux') {
    return 'automatic';
  }
  // The package comes first: `$APPIMAGE` is inherited, so a package started from a
  // terminal that an AppImage opened sees that other AppImage's path.
  if (isPackageType(context.packageType)) {
    return 'package';
  }
  return runsFromAppImage(context) ? 'automatic' : 'unavailable';
}

/** The contents of `resources/package-type`, if it names a package format. */
export function isPackageType(contents: string | undefined): boolean {
  return contents !== undefined && PACKAGE_TYPES.has(contents.trim());
}

/** Whether this executable is inside the mounted AppImage that `$APPIMAGE` names. */
function runsFromAppImage({ appImage, appDir, execPath }: InstallContext): boolean {
  if (!appImage || !appDir) {
    return false;
  }
  const root = appDir.endsWith('/') ? appDir : `${appDir}/`;
  return execPath.startsWith(root);
}

/**
 * The first line of an updater error, at most 300 characters: electron-updater's HTTP
 * errors carry GitHub's response headers, cookies included, which have no place in logs.
 */
export function errorSummary(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return (text.split('\n', 1)[0] ?? '').slice(0, 300);
}

/**
 * Whether a failed check only means there is no release of the app to update to, as
 * electron-updater 6.8 reports it: a feed without entries (`ERR_XML_MISSED_ELEMENT`, with
 * GitHubProvider's message), no published version, or a newest release without this
 * app's update file (such as a server-only release). The app is then as up to date as it
 * can be. A missing feed (HTTP 404: a private, renamed or deleted repository) is a failed
 * check, not this.
 */
export function isNoRelease(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const { code } = error as Error & { code?: unknown };
  return (
    code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' ||
    code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' ||
    (code === 'ERR_XML_MISSED_ELEMENT' && error.message === NO_ENTRIES)
  );
}

/** GitHubProvider's message when the releases feed has no entry at all. */
const NO_ENTRIES = 'No published versions on GitHub';
