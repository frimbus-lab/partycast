import type { ClientStatus } from '@partycast/protocol';
import { ipcMain, type WebContents } from 'electron';

import { contract } from '../shared/api';
import { isPickOptions, type PickResult } from '../shared/capture';
import { isLocale, type Locale } from '../shared/locale';
import { isShareSettled, type ShareSettled } from '../shared/share-progress';
import { isWindowChrome, type WindowChrome } from '../shared/window-chrome';
import type { MediaActivityStore } from './activity';
import type { AppAudioService } from './app-audio/service';
import type { AppearanceHandlers } from './appearance';
import type { AttachmentHandlers } from './attachments/electron';
import { answerCalls, type ContractHandlers } from './bridge';
import type { ScreenPicker } from './capture/picker';
import type { DeviceHandlers } from './devices/handlers';
import type { DeviceIdentity } from './identity';
import type { LinkingHandlers } from './linking/handlers';
import { type LinkPorts, openExternalLink } from './links';
import type { NotificationHandlers } from './notifications/handlers';
import type { PhraseHandlers } from './phrase/handlers';
import type { ProfileHandlers } from './profile/handlers';
import type { RecoveryHandlers } from './recovery/handlers';
import type { ServerHandlers } from './servers/handlers';
import type { SettingsStore } from './settings/store';
import type { SiblingHandlers } from './siblings/handlers';
import type { UpdateController } from './updates/controller';

export interface IpcServices {
  readonly identity: DeviceIdentity;
  readonly servers: ServerHandlers;
  /** The person's devices; the handlers check every argument. */
  readonly devices: DeviceHandlers;
  /** Linking a new device; the handlers check every argument. */
  readonly linking: LinkingHandlers;
  /**
   * Linked devices keeping each other up to date, which the page reaches as `devices` too;
   * the handlers check every argument.
   */
  readonly siblings: SiblingHandlers;
  /** Recovery links, named by handle; the handlers check every argument. */
  readonly recovery: RecoveryHandlers;
  /** The recovery phrase; the handlers check every argument. */
  readonly recoveryPhrase: PhraseHandlers;
  /** Called with each language the renderer switches to. */
  readonly setLocale: (locale: Locale) => void;
  /** The system browser and the question asked before opening some links. */
  readonly links: LinkPorts;
  /** The presence status the idle monitor reports now. */
  readonly presence: () => ClientStatus;
  readonly notifications: NotificationHandlers;
  /** Validates every change itself. */
  readonly settings: Pick<SettingsStore, 'get' | 'change'>;
  /** Opens the logs folder; resolves whether it opened. */
  readonly openLogs: () => Promise<boolean>;
  /** Recolours the window showing `sender` with checked colours. */
  readonly setChrome: (sender: WebContents, chrome: WindowChrome) => void;
  /** Themes and fonts; files are picked in native dialogs and checked by the handlers. */
  readonly appearance: AppearanceHandlers;
  /** The default picture; files come from native dialogs and pictures are checked. */
  readonly profile: ProfileHandlers;
  /** Shows the share picker, one at a time. */
  readonly capture: Pick<ScreenPicker, 'pick' | 'cancel'>;
  /** How the share started from a choice went, from the window that asks (ADR 0036). */
  readonly settled: (sender: WebContents, result: ShareSettled) => Promise<PickResult | null>;
  /**
   * Opens and closes the application sound chosen in the picker, for the window that
   * asks, which must be the main window; it takes no arguments.
   */
  readonly appAudio: {
    open(sender: WebContents): ReturnType<AppAudioService['open']>;
    close(sender: WebContents): void;
  };
  /** Checks, downloads and installs releases; opens release notes on GitHub. */
  readonly updates: Pick<UpdateController, 'status' | 'check' | 'update'> & {
    openReleaseNotes(): void;
  };
  /** Live media, which it validates. */
  readonly activity: Pick<MediaActivityStore, 'report'>;
  /** The window left voice before quitting: every `onBeforeQuit` listener has settled. */
  readonly voiceLeft: () => void;
  /** Whether the renderer may expose test hooks: never in a packaged build. */
  readonly testHooks: boolean;
  /** Saves files sent with messages, checking each request. */
  readonly attachments: AttachmentHandlers;
}

type Handlers = ContractHandlers<typeof contract>;

/**
 * Answers the main window's calls (shared/api.ts), but only from frames loaded from
 * `trustedOrigin`. Each group of the contract gets its handlers here: those of a service
 * as they are, which check every argument themselves, and the rest below.
 */
export function registerIpc(services: IpcServices, trustedOrigin: string): void {
  const handlers = {
    app: appHandlers(services),
    updates: updateHandlers(services),
    settings: settingsHandlers(services),
    themes: services.appearance.themes,
    fonts: services.appearance.fonts,
    profile: services.profile,
    capture: captureHandlers(services),
    appAudio: services.appAudio,
    attachments: services.attachments,
    window: windowHandlers(services),
    presence: { status: () => services.presence() },
    notifications: services.notifications,
    identity: { status: () => ({ protection: services.identity.protection }) },
    devices: { ...services.devices, ...services.siblings },
    linking: services.linking,
    recovery: services.recovery,
    recoveryPhrase: services.recoveryPhrase,
    servers: services.servers,
  } satisfies Handlers;
  answerCalls(contract, handlers, { ipc: ipcMain, trustedOrigin });
}

/**
 * The app itself: its language, links from messages, the logs folder, live media, which
 * its store validates, quitting, and whether test hooks are allowed (test-hooks.ts).
 */
function appHandlers(services: IpcServices): Handlers['app'] {
  const { links, activity, setLocale } = services;
  return {
    setLocale: (locale) => {
      if (!isLocale(locale)) {
        throw new TypeError('Unknown locale');
      }
      setLocale(locale);
    },
    openExternal: (url) => openExternalLink(url, links),
    openLogs: () => services.openLogs(),
    reportMedia: (media) => activity.report(media),
    onBeforeQuit: () => services.voiceLeft(),
    testHooks: () => services.testHooks,
  };
}

/** Updates take no arguments. */
function updateHandlers({ updates }: IpcServices): Handlers['updates'] {
  return {
    status: () => updates.status(),
    check: async () => {
      await updates.check();
      return updates.status();
    },
    // Downloading takes a while; the status reports how it goes.
    update: () => {
      updates.update().catch((error: unknown) => console.error('Could not update', error));
    },
    openReleaseNotes: () => updates.openReleaseNotes(),
  };
}

/** The settings, which check each change themselves. */
function settingsHandlers({ settings }: IpcServices): Handlers['settings'] {
  return {
    get: () => settings.get(),
    change: (change) => settings.change(change),
  };
}

/** The colours of the window that asks, checked here. */
function windowHandlers({ setChrome }: IpcServices): Handlers['window'] {
  return {
    setChrome: (sender, chrome) => {
      if (!isWindowChrome(chrome)) {
        throw new TypeError('Window colours must be #rrggbb colours');
      }
      setChrome(sender, chrome);
    },
  };
}

/**
 * The share picker and how a share went. That, like the application sound chosen in the
 * picker (`appAudio`), is answered for the main window alone, which `services` checks
 * with the sender.
 */
function captureHandlers(services: IpcServices): Handlers['capture'] {
  const { capture } = services;
  return {
    pick: (options) => {
      if (!isPickOptions(options)) {
        throw new TypeError('Share options must say whether audio is allowed');
      }
      return capture.pick(options);
    },
    cancel: () => capture.cancel(),
    settled: (sender, result) => {
      if (!isShareSettled(result)) {
        throw new TypeError('A share settles live, or failed with a known reason');
      }
      return services.settled(sender, result);
    },
  };
}
