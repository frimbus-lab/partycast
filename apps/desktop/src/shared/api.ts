/** Contract between the Electron main process and the renderer, exposed as `window.partycast`. */

import type { ClientStatus } from '@partycast/protocol';
import type { AppAudioOpened, AppAudioStatus } from './app-audio';
import type { SaveAttachment } from './attachments';
import type { PickOptions, PickResult } from './capture';
import type { DeviceLinkingApi } from './device-linking';
import type { CustomFont, FontImport } from './fonts';
import type { LinkedDevicesApi } from './linked-devices';
import type { Locale } from './locale';
import type {
  NotificationRequest,
  NotificationSettings,
  NotificationTarget,
  SettingsChange,
} from './notifications';
import type { PicturePick } from './profile';
import type { RecoveryApi } from './recovery';
import type {
  InvitationPreview,
  Result,
  ServerProbe,
  ServerSession,
  ServerSummary,
} from './servers';
import type { ProfileField, Settings, SettingsUpdate } from './settings';
import type { ShareSettled } from './share-progress';
import type { Theme, ThemeImport, ThemeSummary } from './themes/theme';
import type { MediaActivity, TrayCommand, UpdateStatus } from './updates';
import type { WindowChrome } from './window-chrome';

export type * from './device-linking';
export type * from './linked-devices';
export type * from './recovery';
export type * from './servers';
export type * from './sibling-sync';

/** How the device master seed is protected at rest. */
export type SeedProtection = 'os' | 'none';

export interface IdentityStatus {
  /** `none` means no OS keystore was available, so the seed file is unencrypted. */
  readonly protection: SeedProtection;
}

export interface DesktopApi {
  readonly app: {
    /** The language the renderer shows, so native dialogs speak it too. */
    setLocale(locale: Locale): Promise<void>;
    /**
     * Opens a link from a message in the system browser. The main process checks that it
     * is exactly a link the message formatting produces (`https`, no credentials, bounded
     * length), asks first when its host is internationalized, and resolves whether it opened.
     */
    openExternal(url: string): Promise<boolean>;
    /** Calls `listener` each time the system wakes from sleep, so connections check in. */
    onResume(listener: () => void): () => void;
    /** Opens the folder with the app's logs in the system file manager; resolves whether it did. */
    openLogs(): Promise<boolean>;
    /**
     * Tells the main process what media is live, for the tray while the window is hidden
     * (ADR 0008) and so an update never restarts the app during a call.
     */
    reportMedia(activity: MediaActivity): Promise<void>;
    /** Calls `listener` with each Mute or Deafen chosen in the tray menu. */
    onTrayCommand(listener: (command: TrayCommand) => void): () => void;
    /**
     * Calls `listener` before the app quits, to leave voice; the app quits once every
     * listener's promise settles, or after a few seconds.
     */
    onBeforeQuit(listener: () => Promise<void>): () => void;
    /**
     * Whether the renderer may expose hooks for the end-to-end tests: only a build that is
     * not packaged (`app.isPackaged`), so an installed app never has them.
     */
    testHooks(): Promise<boolean>;
  };
  /**
   * This version and newer ones (ADR 0014). Releases come only from GitHub; the main
   * process checks, downloads and installs, and the renderer only asks.
   */
  readonly updates: {
    status(): Promise<UpdateStatus>;
    /** Looks for a newer release now; resolves with the status after the check. */
    check(): Promise<UpdateStatus>;
    /**
     * "Update": downloads and restarts into the newer release, or restarts into a
     * downloaded one; where the app cannot install itself, opens the release page.
     */
    update(): Promise<void>;
    /** Opens the newest release's page on GitHub, or the releases list. */
    openReleaseNotes(): Promise<void>;
    onChange(listener: (status: UpdateStatus) => void): () => void;
  };
  /**
   * This device's settings, stored by the main process, which validates every change
   * and tells every window the settings after it.
   */
  readonly settings: {
    get(): Promise<Settings>;
    /** Applies a change and resolves with the settings as stored; rejects if it is not valid. */
    change(update: SettingsUpdate): Promise<Settings>;
    /**
     * Hands over the preferences the renderer kept in local storage before settings moved
     * to the main process. They are imported only into a profile with no settings stored.
     */
    importLegacy(preferences: unknown): Promise<Settings>;
    /** Calls `listener` with the settings after each change, from any window. */
    onChange(listener: (settings: Settings) => void): () => void;
  };
  /**
   * The built-in themes and those the person imported. Importing and exporting ask the
   * person for the file in a native dialog; the main process checks every theme.
   */
  readonly themes: {
    list(): Promise<readonly ThemeSummary[]>;
    /** Asks for a theme file and imports it; contrast problems come back as warnings. */
    import(): Promise<ThemeImport>;
    /** Asks where to save `theme` as a file; resolves whether it was saved. */
    export(theme: Theme): Promise<boolean>;
    /** Removes an imported theme; built-in ones stay. */
    remove(id: string): Promise<boolean>;
    /** Calls `listener` whenever a theme was imported or removed, in any window. */
    onChange(listener: () => void): () => void;
  };
  /** Fonts the person added from local files, served on `app://fonts`. */
  readonly fonts: {
    list(): Promise<readonly CustomFont[]>;
    /** Asks for a WOFF2, TrueType or OpenType file and adds it, after checking it. */
    import(): Promise<FontImport>;
    remove(id: string): Promise<boolean>;
    onChange(listener: () => void): () => void;
  };
  /**
   * The default profile (ADR 0011): the main process asks for a picture file and checks
   * its header, the renderer crops it, and the main process keeps the result. Setting a
   * field confirms it if it was lost (ADR 0016).
   */
  readonly profile: {
    /** Sets the default nickname, normalized as joining would; empty for none. */
    setNickname(nickname: string): Promise<Settings>;
    /** Asks for a picture file; resolves with its bytes for the renderer to crop. */
    pickPicture(): Promise<PicturePick>;
    /** Keeps a cropped 512-pixel PNG as the default picture; rejects anything else. */
    setPicture(png: Uint8Array): Promise<Settings>;
    removePicture(): Promise<Settings>;
    /** Keeps the lost default fields named as they are now, and uses them again. */
    confirm(fields: readonly ProfileField[]): Promise<Settings>;
    /**
     * The default picture's PNG, or `null` if there is none; given a digest, only while
     * that picture is the default.
     */
    picture(digest?: string): Promise<Uint8Array | null>;
  };
  /**
   * Screen sharing. The main process shows its own picker window; only what the person
   * chooses there can be captured, by the `getDisplayMedia()` call that follows.
   */
  readonly capture: {
    /**
     * Asks the person what to share; `audio` says whether the server lets them share
     * audio. Answers as they press Go live; the picker then shows the share starting
     * until `settled` (ADR 0036).
     */
    pick(options: PickOptions): Promise<PickResult>;
    /**
     * How the share started from the last choice went, once: live closes the picker; a
     * failure shows why there, and resolves with what the person does next, a new choice
     * or none. Resolves `null` when the picker was no longer waiting, so the failure is
     * the app's to show.
     */
    settled(result: ShareSettled): Promise<PickResult | null>;
    /** The share is no longer wanted: closes the picker and forgets a choice made in it. */
    cancel(): Promise<void>;
    /** Calls `listener` when the main process calls off the share starting. */
    onAbandoned(listener: (reason: ShareAbandoned) => void): () => void;
  };
  /**
   * One application's sound (ADR 0027): after `capture.pick` answered `app`, starts
   * capturing that window's sound, once. Its samples arrive on a `MessagePort` the
   * preload script posts to the page (`APP_AUDIO_PORT_MESSAGE`); nothing here names what
   * to capture.
   */
  readonly appAudio: {
    open(): Promise<AppAudioOpened>;
    /** Stops the sound, if any. */
    close(): Promise<void>;
    /** Calls `listener` as the capture starts or fails. */
    onStatus(listener: (status: AppAudioStatus) => void): () => void;
  };
  /**
   * Files sent with messages (ADR 0025). The main process checks the server is joined,
   * sanitizes the name, asks where to save in a native dialog and downloads the file
   * there; it never opens or runs it. Resolves `cancelled` when the person cancels.
   */
  readonly attachments: {
    save(request: SaveAttachment): Promise<Result<null>>;
  };
  /** The window this page is in. */
  readonly window: {
    /** The theme's colours for the native window buttons and the window background. */
    setChrome(chrome: WindowChrome): Promise<void>;
  };
  /** Whether the person is at this device: `idle` after inactivity, a lock or sleep. */
  readonly presence: {
    status(): Promise<ClientStatus>;
    /** Calls `listener` with each change of status. */
    onChange(listener: (status: ClientStatus) => void): () => void;
  };
  /**
   * System notifications, shown by the main process, and this device's notification
   * settings, which it stores. The main process checks every request against them again.
   */
  readonly notifications: {
    settings(): Promise<NotificationSettings>;
    /** Applies a change and resolves with the settings as stored. */
    update(change: SettingsChange): Promise<NotificationSettings>;
    /** Asks for a notification; resolves whether the settings allowed it. */
    show(request: NotificationRequest): Promise<boolean>;
    /** The unread-mention count on the dock or taskbar, where the system shows one. */
    setBadge(count: number): Promise<void>;
    /** Calls `listener` with the message a clicked notification was about. */
    onOpen(listener: (target: NotificationTarget) => void): () => void;
  };
  readonly identity: {
    status(): Promise<IdentityStatus>;
    /** The `ed25519:` public key this device presents to the server with `fingerprint`. */
    memberPublicKey(fingerprint: string): Promise<string>;
  };
  /**
   * The person's devices across servers (ADR 0031): listed, renamed and revoked by the
   * main process, which confirms each change in a native dialog; see `linked-devices.ts`.
   */
  readonly devices: LinkedDevicesApi;
  /** Linking a new device through a server's pairing relay (ADR 0030); see `device-linking.ts`. */
  readonly linking: DeviceLinkingApi;
  /**
   * Recovering a membership with an admin's recovery link (ADR 0034), and copying one an
   * admin made; see `recovery.ts`. Codes stay in the main process.
   */
  readonly recovery: RecoveryApi;
  /**
   * Servers this device has joined. The main process signs in, pins fingerprints and
   * keeps the network allowlist; the renderer gets session tokens to call each server.
   */
  readonly servers: {
    list(): Promise<readonly ServerSummary[]>;
    /** Parses an invitation link and checks the server against its pinned fingerprint. */
    inspect(link: string): Promise<Result<InvitationPreview>>;
    /**
     * Joins with an invitation link (or signs in, for a member) and saves the server. A link
     * the app did not receive from the operating system needs the user's confirmation in a
     * native dialog first.
     */
    join(link: string, nickname: string): Promise<Result<ServerSession>>;
    /** A new session on a server this device has joined. */
    signIn(origin: string): Promise<Result<ServerSession>>;
    /**
     * Fetches a joined server's discovery document and checks it against the pin: whether
     * the server answers, is down behind its proxy (`server_down`) or cannot be reached,
     * and which versions it runs. Signs nothing.
     */
    probe(origin: string): Promise<Result<ServerProbe>>;
    /**
     * Removes a joined server and its pin, after the user confirms in a native dialog, so
     * an invitation with a new fingerprint can be joined. The server keeps the membership.
     */
    forget(origin: string): Promise<Result<null>>;
    /**
     * Leaves a joined server after the user confirms in a native dialog: the server
     * removes the membership (chat.md §9), then this device forgets the server.
     */
    leave(origin: string): Promise<Result<null>>;
    /** The latest invitation link opened with the app, once; `null` when there is none. */
    takeInvitation(): Promise<string | null>;
    /** Calls `listener` with each invitation link opened while the app runs. */
    onInvitation(listener: (link: string) => void): () => void;
    /**
     * Copies a new invitation's link to the system clipboard. The main process copies only
     * `<origin>/i/<code>#<fingerprint>` with the fingerprint pinned for the joined server
     * `origin`, and refuses anything else: the renderer has no clipboard permission.
     */
    copyInvitationLink(origin: string, link: string): Promise<Result<null>>;
  };
}

export const IpcChannel = {
  appSetLocale: 'app:set-locale',
  appOpenExternal: 'app:open-external',
  /** Main to renderer: the system woke from sleep. */
  appResumed: 'app:resumed',
  appOpenLogs: 'app:open-logs',
  appReportMedia: 'app:report-media',
  /** Main to renderer: a Mute or Deafen from the tray; carries the command. */
  appTrayCommand: 'app:tray-command',
  /** Main to renderer: the app is quitting; leave voice, then answer `appVoiceLeft`. */
  appBeforeQuit: 'app:before-quit',
  appVoiceLeft: 'app:voice-left',
  appTestHooks: 'app:test-hooks',
  updatesStatus: 'updates:status',
  updatesCheck: 'updates:check',
  updatesUpdate: 'updates:update',
  updatesOpenReleaseNotes: 'updates:open-release-notes',
  /** Main to renderer: the update status changed; carries it. */
  updatesChanged: 'updates:changed',
  settingsGet: 'settings:get',
  settingsChange: 'settings:change',
  settingsImportLegacy: 'settings:import-legacy',
  /** Main to renderer: the settings changed; carries them all. */
  settingsChanged: 'settings:changed',
  windowSetChrome: 'window:set-chrome',
  profileSetNickname: 'profile:set-nickname',
  profilePickPicture: 'profile:pick-picture',
  profileSetPicture: 'profile:set-picture',
  profileRemovePicture: 'profile:remove-picture',
  profilePicture: 'profile:picture',
  profileConfirm: 'profile:confirm',
  themesList: 'themes:list',
  themesImport: 'themes:import',
  themesExport: 'themes:export',
  themesRemove: 'themes:remove',
  /** Main to renderer: a theme was imported or removed. */
  themesChanged: 'themes:changed',
  fontsList: 'fonts:list',
  fontsImport: 'fonts:import',
  fontsRemove: 'fonts:remove',
  /** Main to renderer: a font was added or removed. */
  fontsChanged: 'fonts:changed',
  presenceStatus: 'presence:status',
  /** Main to renderer: the presence status changed; carries the new status. */
  presenceChanged: 'presence:changed',
  notificationsSettings: 'notifications:settings',
  notificationsUpdate: 'notifications:update',
  notificationsShow: 'notifications:show',
  notificationsBadge: 'notifications:badge',
  /** Main to renderer: a notification was clicked; carries its target. */
  notificationOpen: 'notifications:open',
  identityStatus: 'identity:status',
  memberPublicKey: 'identity:member-public-key',
  serversList: 'servers:list',
  serversInspect: 'servers:inspect',
  serversJoin: 'servers:join',
  serversSignIn: 'servers:sign-in',
  serversProbe: 'servers:probe',
  serversForget: 'servers:forget',
  serversLeave: 'servers:leave',
  invitationTake: 'invitation:take',
  devicesList: 'devices:list',
  devicesRename: 'devices:rename',
  devicesRevoke: 'devices:revoke',
  devicesSignOut: 'devices:sign-out',
  devicesUpdated: 'devices:updated',
  devicesRevoked: 'devices:revoked',
  devicesInbox: 'devices:inbox',
  devicesNotices: 'devices:notices',
  devicesRetryNotice: 'devices:retry-notice',
  devicesDismissNotice: 'devices:dismiss-notice',
  devicesShareServer: 'devices:share-server',
  /** Main to renderer: the device list may have changed. */
  devicesChanged: 'devices:changed',
  linkingStart: 'linking:start',
  linkingJoin: 'linking:join',
  linkingCancel: 'linking:cancel',
  linkingState: 'linking:state',
  linkingRetry: 'linking:retry',
  linkingTakeLink: 'linking:take-link',
  /** Main to renderer: the pairing's state changed; carries a `LinkingState`. */
  linkingChanged: 'linking:changed',
  /** Main to renderer: a pairing link is waiting for `linkingTakeLink`. */
  linkingLinkAvailable: 'linking:link-available',
  serversCopyInvitation: 'servers:copy-invitation',
  recoveryOpen: 'recovery:open',
  recoveryTake: 'recovery:take',
  recoveryInspect: 'recovery:inspect',
  recoveryRedeem: 'recovery:redeem',
  recoveryDiscard: 'recovery:discard',
  recoveryCopyLink: 'recovery:copy-link',
  /** Main to renderer: a recovery link is waiting for `recoveryTake`. */
  recoveryAvailable: 'recovery:available',
  attachmentsSave: 'attachments:save',
  capturePick: 'capture:pick',
  captureCancel: 'capture:cancel',
  captureSettled: 'capture:settled',
  /** Main to renderer: the share starting was called off; carries a `ShareAbandoned`. */
  captureAbandoned: 'capture:abandoned',
  appAudioOpen: 'app-audio:open',
  appAudioClose: 'app-audio:close',
  /** Main to renderer: how the application's sound goes; carries an `AppAudioStatus`. */
  appAudioStatus: 'app-audio:status',
  /** Main to renderer: an invitation is waiting for `invitationTake`. */
  invitationAvailable: 'invitation:available',
} as const;

/** Test hooks are allowed only when the main process answers exactly `true`. */
export const testHooksAllowed = (answer: unknown): boolean => answer === true;

/**
 * Why the main process called off a share that was starting (ADR 0036): the person
 * cancelled it in the picker, or the app did not report in time. Sent to the main window,
 * which stops it.
 */
export type ShareAbandoned = 'cancelled' | 'timeout';

export const isShareAbandoned = (value: unknown): value is ShareAbandoned =>
  value === 'cancelled' || value === 'timeout';

/** The statuses a client reports (realtime.md §4); anything else from IPC is dropped. */
export function isClientStatus(value: unknown): value is ClientStatus {
  return value === 'online' || value === 'idle';
}
