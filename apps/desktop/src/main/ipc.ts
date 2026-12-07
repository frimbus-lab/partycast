import type { ClientStatus } from '@partycast/protocol';
import { type IpcMainInvokeEvent, ipcMain, type WebContents } from 'electron';

import { type IdentityStatus, IpcChannel } from '../shared/api';
import { isPickOptions, type PickResult } from '../shared/capture';
import { isLocale, type Locale } from '../shared/locale';
import { PhraseChannel } from '../shared/recovery-phrase';
import { isShareSettled, type ShareSettled } from '../shared/share-progress';
import { isWindowChrome, type WindowChrome } from '../shared/window-chrome';
import type { MediaActivityStore } from './activity';
import type { AppAudioService } from './app-audio/service';
import type { AppearanceHandlers } from './appearance';
import type { AttachmentHandlers } from './attachments/electron';
import type { ScreenPicker } from './capture/picker';
import type { DeviceHandlers } from './devices/handlers';
import type { DeviceIdentity } from './identity';
import type { LinkingHandlers } from './linking/handlers';
import { type LinkPorts, openExternalLink } from './links';
import type { NotificationHandlers } from './notifications/handlers';
import type { PhraseHandlers } from './phrase/handlers';
import { originOf } from './policy';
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
  /** Linked devices keeping each other up to date; the handlers check every argument. */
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
  readonly settings: Pick<SettingsStore, 'get' | 'change' | 'importLegacy'>;
  /** Opens the logs folder; resolves whether it opened. */
  readonly openLogs: () => Promise<boolean>;
  /** Recolours the window showing `sender` with checked colours. */
  readonly setChrome: (sender: WebContents, chrome: WindowChrome) => void;
  readonly appearance: AppearanceHandlers;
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
  /** The window left voice before quitting. */
  readonly voiceLeft: () => void;
  /** Whether the renderer may expose test hooks: never in a packaged build. */
  readonly testHooks: boolean;
  /** Saves files sent with messages, checking each request. */
  readonly attachments: AttachmentHandlers;
}

type Handler = (...args: unknown[]) => unknown;
type Handle = (channel: string, handler: Handler, withSender?: boolean) => void;

/** Answers renderer requests, but only from frames loaded from `trustedOrigin`. */
export function registerIpc(services: IpcServices, trustedOrigin: string): void {
  const handle: Handle = (channel, handler, withSender = false) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertTrusted(event, trustedOrigin);
      return withSender ? handler(event.sender, ...args) : handler(...args);
    });
  };
  registerAppIpc(handle, services);
  registerNotificationIpc(handle, services.notifications);
  registerSettingsIpc(handle, services);
  registerAppearanceIpc(handle, services.appearance);
  registerProfileIpc(handle, services.profile);
  registerIdentityIpc(handle, services);
  registerServerIpc(handle, services.servers);
  registerDeviceIpc(handle, services.devices);
  registerSiblingIpc(handle, services.siblings);
  registerLinkingIpc(handle, services.linking);
  registerRecoveryIpc(handle, services.recovery);
  registerPhraseIpc(handle, services.recoveryPhrase);
  registerUpdatesIpc(handle, services);
  registerTestIpc(handle, services);
}

/** Updates, live media and quitting: no arguments, except media, which is checked. */
function registerUpdatesIpc(handle: Handle, { updates, activity, voiceLeft }: IpcServices): void {
  handle(IpcChannel.updatesStatus, () => updates.status());
  handle(IpcChannel.updatesCheck, async () => {
    await updates.check();
    return updates.status();
  });
  // Downloading takes a while; the status reports how it goes.
  handle(IpcChannel.updatesUpdate, () => {
    updates.update().catch((error: unknown) => console.error('Could not update', error));
  });
  handle(IpcChannel.updatesOpenReleaseNotes, () => updates.openReleaseNotes());
  handle(IpcChannel.appReportMedia, (media) => activity.report(media));
  handle(IpcChannel.appVoiceLeft, () => voiceLeft());
}

/** Whether the renderer may expose test hooks (test-hooks.ts). */
function registerTestIpc(handle: Handle, { testHooks }: IpcServices): void {
  handle(IpcChannel.appTestHooks, () => testHooks);
}

/** The language for native dialogs, and this device's identity. */
function registerIdentityIpc(handle: Handle, { identity, setLocale }: IpcServices): void {
  handle(IpcChannel.appSetLocale, (locale) => {
    if (!isLocale(locale)) {
      throw new TypeError('Unknown locale');
    }
    setLocale(locale);
  });
  handle(IpcChannel.identityStatus, (): IdentityStatus => ({ protection: identity.protection }));
  handle(IpcChannel.memberPublicKey, (fingerprint) => {
    if (typeof fingerprint !== 'string') {
      throw new TypeError('Fingerprint must be a string');
    }
    return identity.memberPublicKey(fingerprint);
  });
}

/** Joined servers; the handlers check every argument. */
function registerServerIpc(handle: Handle, servers: ServerHandlers): void {
  handle(IpcChannel.serversList, () => servers.list());
  handle(IpcChannel.serversInspect, (link) => servers.inspect(link));
  handle(IpcChannel.serversJoin, (link, nickname) => servers.join(link, nickname));
  handle(IpcChannel.serversReach, (address, fingerprint) => servers.reach(address, fingerprint));
  handle(IpcChannel.serversJoinByAddress, (origin, nickname, password) =>
    servers.joinByAddress(origin, nickname, password),
  );
  handle(IpcChannel.serversSignIn, (origin) => servers.signIn(origin));
  handle(IpcChannel.serversProbe, (origin) => servers.probe(origin));
  handle(IpcChannel.serversForget, (origin) => servers.forget(origin));
  handle(IpcChannel.serversLeave, (origin) => servers.leave(origin));
  handle(IpcChannel.invitationTake, () => servers.takeInvitation());
  handle(IpcChannel.serversCopyInvitation, (origin, link) =>
    servers.copyInvitationLink(origin, link),
  );
  handle(IpcChannel.serversCopyWatchLink, (origin, link) => servers.copyWatchLink(origin, link));
}

/** Sibling messages: inbox signals and notices; the handlers check every argument. */
function registerSiblingIpc(handle: Handle, siblings: SiblingHandlers): void {
  handle(IpcChannel.devicesInbox, (origin) => siblings.inbox(origin));
  handle(IpcChannel.devicesNotices, () => siblings.notices());
  handle(IpcChannel.devicesRetryNotice, (ref) => siblings.retryNotice(ref));
  handle(IpcChannel.devicesDismissNotice, (ref) => siblings.dismissNotice(ref));
  handle(IpcChannel.devicesShareServer, (origin) => siblings.shareServer(origin));
}

/** The person's devices; the handlers check every argument. */
function registerDeviceIpc(handle: Handle, devices: DeviceHandlers): void {
  handle(IpcChannel.devicesList, () => devices.list());
  handle(IpcChannel.devicesRename, (ref, label) => devices.rename(ref, label));
  handle(IpcChannel.devicesRevoke, (ref) => devices.revoke(ref));
  handle(IpcChannel.devicesSignOut, () => devices.signOut());
  handle(IpcChannel.devicesUpdated, (origin) => devices.updated(origin));
  handle(IpcChannel.devicesRevoked, (origin) => devices.revoked(origin));
}

/** Linking a new device; the handlers check every argument. */
function registerLinkingIpc(handle: Handle, linking: LinkingHandlers): void {
  handle(IpcChannel.linkingStart, () => linking.start());
  handle(IpcChannel.linkingJoin, (code, label) => linking.join(code, label));
  handle(IpcChannel.linkingCancel, () => linking.cancel());
  handle(IpcChannel.linkingState, () => linking.state());
  handle(IpcChannel.linkingRetry, (origin) => linking.retry(origin));
  handle(IpcChannel.linkingTakeLink, () => linking.takeLink());
}

/** Recovery links, named by handle; the handlers check every argument. */
function registerRecoveryIpc(handle: Handle, recovery: RecoveryHandlers): void {
  handle(IpcChannel.recoveryOpen, (link) => recovery.open(link));
  handle(IpcChannel.recoveryTake, () => recovery.take());
  handle(IpcChannel.recoveryInspect, (ref) => recovery.inspect(ref));
  handle(IpcChannel.recoveryRedeem, (ref, label) => recovery.redeem(ref, label));
  handle(IpcChannel.recoveryDiscard, (ref) => recovery.discard(ref));
  handle(IpcChannel.recoveryCopyLink, (origin, link) => recovery.copyLink(origin, link));
}

/** The recovery phrase: flows, changes after a native question, and states. */
function registerPhraseIpc(handle: Handle, phrase: PhraseHandlers): void {
  handle(PhraseChannel.status, () => phrase.status());
  handle(PhraseChannel.create, () => phrase.create());
  handle(PhraseChannel.recover, () => phrase.recover());
  handle(PhraseChannel.check, () => phrase.check());
  handle(PhraseChannel.remove, () => phrase.remove());
  handle(PhraseChannel.confirmChange, () => phrase.confirmChange());
  handle(PhraseChannel.declineChange, () => phrase.declineChange());
  handle(PhraseChannel.approve, () => phrase.approve());
  handle(PhraseChannel.cancelPending, () => phrase.cancelPending());
  handle(PhraseChannel.dismissNudge, (nudge) => phrase.dismissNudge(nudge));
  handle(PhraseChannel.updated, (origin) => phrase.updated(origin));
}

/** Links from messages, the logs folder, this device's presence, and screen sharing. */
function registerAppIpc(handle: Handle, services: IpcServices): void {
  const { links, presence, openLogs, attachments } = services;
  handle(IpcChannel.appOpenExternal, (url) => openExternalLink(url, links));
  handle(IpcChannel.attachmentsSave, (request) => attachments.save(request));
  handle(IpcChannel.appOpenLogs, () => openLogs());
  handle(IpcChannel.presenceStatus, () => presence());
  registerCaptureIpc(handle, services);
}

/**
 * The share picker, how a share went, and the application sound chosen in the picker;
 * the last two answer the main window alone, which `services` checks with the sender.
 */
function registerCaptureIpc(handle: Handle, services: IpcServices): void {
  const { capture } = services;
  handle(IpcChannel.capturePick, (options) => {
    if (!isPickOptions(options)) {
      throw new TypeError('Share options must say whether audio is allowed');
    }
    return capture.pick(options);
  });
  handle(IpcChannel.captureCancel, () => capture.cancel());
  const settled = (sender: unknown, result: unknown) => {
    if (!isShareSettled(result)) {
      throw new TypeError('A share settles live, or failed with a known reason');
    }
    return services.settled(sender as WebContents, result);
  };
  handle(IpcChannel.captureSettled, settled, true);
  const { appAudio } = services;
  handle(IpcChannel.appAudioOpen, (sender) => appAudio.open(sender as WebContents), true);
  handle(IpcChannel.appAudioClose, (sender) => appAudio.close(sender as WebContents), true);
}

/** The settings, which check each change, and the window's colours, checked here. */
function registerSettingsIpc(handle: Handle, { settings, setChrome }: IpcServices): void {
  handle(IpcChannel.settingsGet, () => settings.get());
  handle(IpcChannel.settingsChange, (change) => settings.change(change));
  handle(IpcChannel.settingsImportLegacy, (preferences) => settings.importLegacy(preferences));
  handle(
    IpcChannel.windowSetChrome,
    (sender, chrome) => {
      if (!isWindowChrome(chrome)) {
        throw new TypeError('Window colours must be #rrggbb colours');
      }
      setChrome(sender as WebContents, chrome);
    },
    true,
  );
}

/** Notification settings, requests and the badge, each argument checked by the handlers. */
function registerNotificationIpc(handle: Handle, notifications: NotificationHandlers): void {
  handle(IpcChannel.notificationsSettings, () => notifications.settings());
  handle(IpcChannel.notificationsUpdate, (change) => notifications.update(change));
  handle(IpcChannel.notificationsShow, (request) => notifications.show(request));
  handle(IpcChannel.notificationsBadge, (count) => notifications.setBadge(count));
}

/** Themes and fonts; files are picked in native dialogs and checked by the handlers. */
function registerAppearanceIpc(handle: Handle, appearance: AppearanceHandlers): void {
  handle(IpcChannel.themesList, () => appearance.themes());
  handle(IpcChannel.themesImport, () => appearance.importTheme());
  handle(IpcChannel.themesExport, (theme) => appearance.exportTheme(theme));
  handle(IpcChannel.themesRemove, (id) => appearance.removeTheme(id));
  handle(IpcChannel.fontsList, () => appearance.fonts());
  handle(IpcChannel.fontsImport, () => appearance.importFont());
  handle(IpcChannel.fontsRemove, (id) => appearance.removeFont(id));
}

/** The default picture; files come from native dialogs and pictures are checked. */
function registerProfileIpc(handle: Handle, profile: ProfileHandlers): void {
  handle(IpcChannel.profileSetNickname, (nickname) => profile.setNickname(nickname));
  handle(IpcChannel.profilePickPicture, () => profile.pickPicture());
  handle(IpcChannel.profileSetPicture, (png) => profile.setPicture(png));
  handle(IpcChannel.profileRemovePicture, () => profile.removePicture());
  handle(IpcChannel.profilePicture, (digest) => profile.picture(digest));
  handle(IpcChannel.profileConfirm, (fields) => profile.confirm(fields));
}

function assertTrusted(event: IpcMainInvokeEvent, trustedOrigin: string): void {
  const url = event.senderFrame?.url;
  if (!url || originOf(url) !== trustedOrigin) {
    throw new Error('IPC from an untrusted frame');
  }
}
