// The contract between the Electron main process and the app's main window, exposed to
// the page as `window.partycast`. Each entry is a call or an event (`bridge-contract.ts`);
// the page's API, the main process's handlers and events, and the channel names all derive
// from it. The renderer is untrusted (ADR 0008): the argument types here are what the page
// is offered, and the main process checks every argument it gets.

import type { ClientStatus } from '@partycast/protocol';
import {
  isClientStatus,
  isShareAbandoned,
  type ShareAbandoned,
  testHooksAllowed,
} from './api-guards';
import { type AppAudioOpened, type AppAudioStatus, isAppAudioStatus } from './app-audio';
import type { SaveAttachment } from './attachments';
import {
  awaited,
  type BridgeApi,
  type Contract,
  call,
  type EventChannel,
  type EventPayload,
  event,
  windowCall,
} from './bridge-contract';
import type { PickOptions, PickResult } from './capture';
import { linkingContract } from './device-linking';
import type { CustomFont, FontImport } from './fonts';
import { devicesContract } from './linked-devices';
import type { Locale } from './locale';
import {
  isNotificationTarget,
  type NotificationRequest,
  type NotificationSettings,
  type NotificationTarget,
  type SettingsChange,
} from './notifications';
import type { PicturePick } from './profile';
import { recoveryContract } from './recovery';
import { recoveryPhraseContract } from './recovery-phrase';
import type { Result } from './servers';
import { serversContract } from './servers-api';
import type { ProfileField, Settings, SettingsUpdate } from './settings';
import type { ShareSettled } from './share-progress';
import type { Theme, ThemeImport, ThemeSummary } from './themes/theme';
import { isTrayCommand, type MediaActivity, type TrayCommand, type UpdateStatus } from './updates';
import type { WindowChrome } from './window-chrome';

export * from './api-guards';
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

/**
 * The bridge: a group for each part of `window.partycast`, an entry for each call the page
 * may make and each event it may hear. A group that has its own module is declared there.
 */
export const contract = {
  /** The app itself: its language, links, logs, live media, the tray and quitting. */
  app: {
    /** The language the renderer shows, so native dialogs speak it too. */
    setLocale: call<[locale: Locale]>(),
    /**
     * Opens a link from a message in the system browser. The main process checks that it
     * is exactly a link the message formatting produces (`https`, no credentials, bounded
     * length), asks first when its host is internationalized, and resolves whether it opened.
     */
    openExternal: call<[url: string], boolean>(),
    /** Calls `listener` each time the system wakes from sleep, so connections check in. */
    onResume: event(),
    /** Opens the folder with the app's logs in the system file manager; resolves whether it did. */
    openLogs: call<[], boolean>(),
    /**
     * Tells the main process what media is live, for the tray while the window is hidden
     * (ADR 0008) and so an update never restarts the app during a call.
     */
    reportMedia: call<[activity: MediaActivity]>(),
    /** Calls `listener` with each Mute or Deafen chosen in the tray menu. */
    onTrayCommand: event<[command: TrayCommand]>(isTrayCommand),
    /**
     * Calls `listener` before the app quits, to leave voice; the app quits once every
     * listener's promise settles, or after a few seconds.
     */
    onBeforeQuit: awaited(),
    /**
     * Whether the renderer may expose hooks for the end-to-end tests: only a build that is
     * not packaged (`app.isPackaged`), so an installed app never has them.
     */
    testHooks: call<[], boolean>(testHooksAllowed),
  },
  /**
   * This version and newer ones (ADR 0014). Releases come only from GitHub; the main
   * process checks, downloads and installs, and the renderer only asks.
   */
  updates: {
    status: call<[], UpdateStatus>(),
    /** Looks for a newer release now; resolves with the status after the check. */
    check: call<[], UpdateStatus>(),
    /**
     * "Update": downloads and restarts into the newer release, or restarts into a
     * downloaded one; where the app cannot install itself, opens the release page.
     */
    update: call(),
    /** Opens the newest release's page on GitHub, or the releases list. */
    openReleaseNotes: call(),
    /** Calls `listener` with the status after each change; the main process made it. */
    onChange: event<[status: UpdateStatus]>(),
  },
  /**
   * This device's settings, stored by the main process, which validates every change
   * and tells the main window the settings after it.
   */
  settings: {
    get: call<[], Settings>(),
    /** Applies a change and resolves with the settings as stored; rejects if it is not valid. */
    change: call<[update: SettingsUpdate], Settings>(),
    /** Calls `listener` with the settings after each change, whoever made it. */
    onChange: event<[settings: Settings]>(),
  },
  /**
   * The built-in themes and those the person imported. Importing and exporting ask the
   * person for the file in a native dialog; the main process checks every theme.
   */
  themes: {
    list: call<[], readonly ThemeSummary[]>(),
    /** Asks for a theme file and imports it; contrast problems come back as warnings. */
    import: call<[], ThemeImport>(),
    /** Asks where to save `theme` as a file; resolves whether it was saved. */
    export: call<[theme: Theme], boolean>(),
    /** Removes an imported theme; built-in ones stay. */
    remove: call<[id: string], boolean>(),
    /** Calls `listener` whenever a theme was imported or removed. */
    onChange: event(),
  },
  /** Fonts the person added from local files, served on `app://fonts`. */
  fonts: {
    list: call<[], readonly CustomFont[]>(),
    /** Asks for a WOFF2, TrueType or OpenType file and adds it, after checking it. */
    import: call<[], FontImport>(),
    remove: call<[id: string], boolean>(),
    /** Calls `listener` whenever a font was added or removed. */
    onChange: event(),
  },
  /**
   * The default profile (ADR 0011): the main process asks for a picture file and checks
   * its header, the renderer crops it, and the main process keeps the result. Setting a
   * field confirms it if it was lost (ADR 0016).
   */
  profile: {
    /** Sets the default nickname, normalized as joining would; empty for none. */
    setNickname: call<[nickname: string], Settings>(),
    /** Asks for a picture file; resolves with its bytes for the renderer to crop. */
    pickPicture: call<[], PicturePick>(),
    /** Keeps a cropped 512-pixel PNG as the default picture; rejects anything else. */
    setPicture: call<[png: Uint8Array], Settings>(),
    removePicture: call<[], Settings>(),
    /** Keeps the lost default fields named as they are now, and uses them again. */
    confirm: call<[fields: readonly ProfileField[]], Settings>(),
    /**
     * The default picture's PNG, or `null` if there is none; given a digest, only while
     * that picture is the default.
     */
    picture: call<[digest?: string | undefined], Uint8Array | null>(),
  },
  /**
   * Screen sharing. The main process shows its own picker window; only what the person
   * chooses there can be captured, by the `getDisplayMedia()` call that follows.
   */
  capture: {
    /**
     * Asks the person what to share; `audio` says whether the server lets them share
     * audio. Answers as they press Go live; the picker then shows the share starting
     * until `settled` (ADR 0036).
     */
    pick: call<[options: PickOptions], PickResult>(),
    /**
     * How the share started from the last choice went, once: live closes the picker; a
     * failure shows why there, and resolves with what the person does next, a new choice
     * or none. Resolves `null` when the picker was no longer waiting, so the failure is
     * the app's to show.
     */
    settled: windowCall<[result: ShareSettled], PickResult | null>(),
    /** The share is no longer wanted: closes the picker and forgets a choice made in it. */
    cancel: call(),
    /** Calls `listener` when the main process calls off the share starting. */
    onAbandoned: event<[reason: ShareAbandoned]>(isShareAbandoned),
  },
  /**
   * One application's sound (ADR 0027): after `capture.pick` answered `app`, starts
   * capturing that window's sound, once. Its samples arrive on a `MessagePort` the
   * preload script posts to the page (`APP_AUDIO_PORT_MESSAGE`); nothing here names what
   * to capture.
   */
  appAudio: {
    open: windowCall<[], AppAudioOpened>(),
    /** Stops the sound, if any. */
    close: windowCall(),
    /** Calls `listener` as the capture starts or fails. */
    onStatus: event<[status: AppAudioStatus]>(isAppAudioStatus),
  },
  /**
   * Files sent with messages (ADR 0025). The main process checks the server is joined,
   * sanitizes the name, asks where to save in a native dialog and downloads the file
   * there; it never opens or runs it. Resolves `cancelled` when the person cancels.
   */
  attachments: {
    save: call<[request: SaveAttachment], Result<null>>(),
  },
  /** The window this page is in. */
  window: {
    /** The theme's colours for the native window buttons and the window background. */
    setChrome: windowCall<[chrome: WindowChrome]>(),
  },
  /** Whether the person is at this device: `idle` after inactivity, a lock or sleep. */
  presence: {
    /** The status now; `online` if the main process answers anything the protocol lacks. */
    status: call<[], ClientStatus>((status) => (isClientStatus(status) ? status : 'online')),
    /** Calls `listener` with each change of status. */
    onChange: event<[status: ClientStatus]>(isClientStatus),
  },
  /**
   * System notifications, shown by the main process, and this device's notification
   * settings, which it stores. The main process checks every request against them again.
   */
  notifications: {
    settings: call<[], NotificationSettings>(),
    /** Applies a change and resolves with the settings as stored. */
    update: call<[change: SettingsChange], NotificationSettings>(),
    /** Asks for a notification; resolves whether the settings allowed it. */
    show: call<[request: NotificationRequest], boolean>(),
    /** The unread-mention count on the dock or taskbar, where the system shows one. */
    setBadge: call<[count: number]>(),
    /** Calls `listener` with the message a clicked notification was about. */
    onOpen: event<[target: NotificationTarget]>(isNotificationTarget),
  },
  identity: {
    status: call<[], IdentityStatus>(),
  },
  /**
   * The person's devices across servers (ADR 0031): listed, renamed and revoked by the
   * main process, which confirms each change in a native dialog; see `linked-devices.ts`.
   */
  devices: devicesContract,
  /** Linking a new device through a server's pairing relay (ADR 0030); see `device-linking.ts`. */
  linking: linkingContract,
  /**
   * Recovering a membership with an admin's recovery link (ADR 0034), and copying one an
   * admin made; see `recovery.ts`. Codes stay in the main process.
   */
  recovery: recoveryContract,
  /** The recovery phrase (ADR 0033); see `recovery-phrase.ts`. No word or key comes here. */
  recoveryPhrase: recoveryPhraseContract,
  /**
   * Servers this device has joined. The main process signs in, pins fingerprints and
   * keeps the network allowlist; the renderer gets session tokens to call each server.
   */
  servers: serversContract,
} satisfies Contract;

/** What the page finds at `window.partycast`. */
export type DesktopApi = BridgeApi<typeof contract>;

/** The channel of each event the main process sends the main window. */
export type AppEvent = EventChannel<typeof contract>;

/** What the event on `Channel` carries, as arguments. */
export type AppEventPayload<Channel extends AppEvent> = EventPayload<typeof contract, Channel>;
