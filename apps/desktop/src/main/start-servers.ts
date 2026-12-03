// The device identity, the servers it has joined and the person's devices, with their IPC
// handlers: everything that signs with this device's keys.

import { join } from 'node:path';

import { app, BrowserWindow, clipboard } from 'electron';

import { IpcChannel } from '../shared/api';
import type { LinkingState } from '../shared/device-linking';
import type { Locale } from '../shared/locale';
import { PhraseChannel } from '../shared/recovery-phrase';
import { attachmentHandlers } from './attachments/electron';
import { deviceHandlers } from './devices/handlers';
import type { DeviceService } from './devices/service';
import type { DeviceSessions } from './devices/sessions';
import { openDevices } from './devices/setup';
import {
  confirmComparison,
  confirmJoinRelay,
  confirmStepUp,
  confirmText,
  nativeConfirmations,
} from './dialogs';
import { DeviceIdentity } from './identity';
import type { PairingLinks } from './linking/links';
import { openLinking } from './linking/setup';
import { addressText } from './phrase/address-text';
import { SecureWindow, type SecureWindowOptions } from './phrase/secure-window';
import { type LateTrust, openPhrase, openTrust } from './phrase/setup';
import { phraseText } from './phrase/text';
import type { RecoveryTrust } from './phrase/trust';
import type { ProfileHandlers } from './profile/handlers';
import { recoveryHandlers } from './recovery/handlers';
import type { RecoveryLinks } from './recovery/links';
import { RecoveryService } from './recovery/service';
import { recoveryText } from './recovery/text';
import type { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import type { InvitationInbox } from './servers/invitation-inbox';
import { RateLimit } from './servers/rate-limit';
import type { ServerEntry } from './servers/registry';
import type { ServerService } from './servers/service';
import { openServers } from './servers/setup';
import type { SignedIn } from './servers/sign-in';
import type { SettingsStore } from './settings/store';
import { siblingHandlers } from './siblings/handlers';
import { sharedProfileHandlers } from './siblings/profile';
import type { SiblingSync } from './siblings/service';
import { openSiblings } from './siblings/setup';

export interface StartServersOptions {
  readonly profile: string;
  readonly locale: () => Locale;
  readonly allowlist: NetworkAllowlist;
  readonly inbox: InvitationInbox;
  readonly pairingLinks: PairingLinks;
  readonly recoveryLinks: RecoveryLinks;
  readonly settings: Pick<SettingsStore, 'get' | 'changeWith'>;
  readonly profileHandlers: ProfileHandlers;
  /** The secure window of the recovery phrase: where its page is, and how it looks. */
  readonly phraseWindow: SecureWindowOptions;
}

/** The services that hear of servers before they exist: set once they are started. */
interface Late {
  devices?: DeviceService;
  sessions?: DeviceSessions;
  siblings?: SiblingSync;
}

export async function startServers(options: StartServersOptions) {
  const { profile, locale, inbox } = options;
  const identity = await DeviceIdentity.load(join(profile, 'device-seed.json'));
  const late: Late = {};
  const servers = await openServers(serverOptions(options, identity, late));
  const started = await startDevices({ profile, locale, identity, servers });
  late.devices = started.service;
  late.sessions = started.sessions;
  const lateTrust: LateTrust = {};
  const trust = await openTrust({ profile, directory: started.directory, late: lateTrust });
  const synced = await startSiblings(options, { identity, devices: started, servers, trust });
  late.siblings = synced.sync;
  const phrase = await startPhrase(options, {
    ...{ identity, servers, trust, late: lateTrust },
    devices: started,
    siblings: synced.sync,
  });
  const handlers = serverHandlers(servers, inbox, clipboard);
  return {
    identity,
    servers: handlers,
    devices: deviceHandlers(started.service),
    siblings: siblingHandlers(synced.sync),
    profile: sharedProfileHandlers(options.profileHandlers, synced.sync),
    linking: startLinking(options, { devices: started, servers, siblings: synced.sync }),
    recovery: startRecovery(options, servers),
    recoveryPhrase: phrase.handlers,
    attachments: attachmentHandlers(() => handlers.list()),
  };
}

/** The server service's ports, telling the device and sibling services once they run. */
function serverOptions(options: StartServersOptions, identity: DeviceIdentity, late: Late) {
  const warn = (what: string) => (error: unknown) => console.warn(`Could not ${what}`, error);
  return {
    profile: options.profile,
    sign: identity.signAuth.bind(identity),
    allowlist: options.allowlist,
    confirm: nativeConfirmations(options.locale),
    openedByUser: (link: string) => options.inbox.wasOpened(link),
    obtained: (origin: string, signedIn: SignedIn) => {
      late.sessions?.adopt(origin, signedIn);
    },
    signedIn: (origin: string, token: string) => {
      late.devices?.learnKeyId(origin, token).catch(warn(`learn the key id on ${origin}`));
    },
    joined: (origin: string) => {
      late.siblings?.shareServer(origin).catch(warn(`share ${origin} with the linked devices`));
    },
    left: (entry: ServerEntry) => {
      late.siblings?.left(entry).catch(warn(`tell the linked devices of leaving ${entry.origin}`));
    },
  };
}

/** Sibling messages, their outbox running, the device service telling them of changes. */
async function startSiblings(
  options: StartServersOptions,
  started: {
    identity: DeviceIdentity;
    devices: Awaited<ReturnType<typeof startDevices>>;
    servers: ServerService;
    trust: RecoveryTrust;
  },
) {
  const { identity, devices, servers } = started;
  const synced = await openSiblings({
    profile: options.profile,
    keys: {
      seal: (message) => identity.sealSibling(message),
      open: (wire, checks) => identity.openSibling(wire, checks),
      openFromSelf: (purpose, sealed) => identity.openFromSelf(purpose, sealed),
    },
    devices,
    registry: servers.registry,
    servers,
    settings: options.settings,
    profileHandlers: options.profileHandlers,
    changed: broadcastDevicesChanged,
    recovery: started.trust,
  });
  devices.service.observe(synced.sync);
  app.on('will-quit', () => synced.outbox.stop());
  return synced;
}

/** The recovery phrase: its secure window, its native dialogs, its queue running. */
async function startPhrase(
  options: StartServersOptions,
  started: {
    identity: DeviceIdentity;
    devices: Awaited<ReturnType<typeof startDevices>>;
    servers: ServerService;
    siblings: SiblingSync;
    trust: RecoveryTrust;
    late: LateTrust;
  },
) {
  const { locale } = options;
  const screens = new SecureWindow(options.phraseWindow);
  const toApp = appWindowsBut(screens);
  const phrase = await openPhrase({
    ...{ profile: options.profile, trust: started.trust, late: started.late, screens },
    sign: started.identity.signAuth.bind(started.identity),
    devices: started.devices,
    servers: started.servers,
    announce: (keys, proof) => started.siblings.recoveryChanged(keys, proof),
    confirm: (question) => confirmText(phraseText(locale(), question)),
    confirmAddress: (question) => confirmText(addressText(locale(), question)),
    changed: () => toApp(PhraseChannel.changed),
    serversChanged: broadcastDevicesChanged,
    progress: (progress) => toApp(PhraseChannel.progress, progress),
  });
  app.on('will-quit', phrase.stop);
  return phrase;
}

/** Sends to every window but the secure window, which hears none of the app's messages. */
function appWindowsBut(screens: SecureWindow) {
  return (channel: string, ...payload: unknown[]) => {
    for (const window of BrowserWindow.getAllWindows().filter((w) => !screens.owns(w))) {
      window.webContents.send(channel, ...payload);
    }
  };
}

/** `inspect` calls for recovery links: a person opens one link, maybe twice. */
const RECOVERY_INSPECT_LIMIT = { calls: 10, windowMs: 60_000 };

/** Recovery links, their native question in the app's language, and the clipboard. */
function startRecovery(options: StartServersOptions, servers: ServerService) {
  const { locale, recoveryLinks: links } = options;
  const service = new RecoveryService({
    links,
    servers,
    network: servers.network,
    confirm: (question) => confirmText(recoveryText(locale(), question)),
    inspectLimit: new RateLimit(RECOVERY_INSPECT_LIMIT.calls, RECOVERY_INSPECT_LIMIT.windowMs),
  });
  return recoveryHandlers({
    service,
    links,
    servers: () => servers.list(),
    clipboard: {
      writeText: (text) => clipboard.writeText(text),
      readText: () => clipboard.readText(),
      clear: () => clipboard.clear(),
      later: (run, ms) => setTimeout(run, ms).unref(),
    },
  });
}

/** Linking, its native dialogs in the app's language, its progress sent to every window. */
function startLinking(
  options: StartServersOptions,
  started: {
    devices: Awaited<ReturnType<typeof startDevices>>;
    servers: ServerService;
    siblings: SiblingSync;
  },
) {
  const { locale } = options;
  return openLinking({
    ...started,
    settings: options.settings,
    profile: options.profileHandlers,
    links: options.pairingLinks,
    dialogs: {
      compare: (question, signal) => confirmComparison(locale(), question, signal),
      joinRelay: (question) => confirmJoinRelay(locale(), question),
    },
    changed: broadcastDevicesChanged,
    notify: broadcastLinking,
    announce: (device) => started.siblings.linked(device),
  });
}

/** The device service, its step-up dialog in the app's language, its queue running. */
async function startDevices(options: {
  profile: string;
  locale: () => Locale;
  identity: DeviceIdentity;
  servers: ServerService;
}) {
  const { profile, locale, identity, servers } = options;
  const opened = await openDevices({
    profile,
    identity: {
      siblings: identity.siblings,
      signAuth: identity.signAuth.bind(identity),
      proveStepUp: identity.proveStepUp.bind(identity),
    },
    registry: servers.registry,
    confirm: (question) => confirmStepUp(locale(), question),
    forget: (origin) => servers.remove(origin),
    changed: broadcastDevicesChanged,
  });
  app.on('will-quit', () => opened.queue.stop());
  return opened;
}

/** Tells every window the device list may have changed. */
function broadcastDevicesChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.devicesChanged);
  }
}

/** Tells every window how the running pairing stands. */
function broadcastLinking(state: LinkingState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.linkingChanged, state);
  }
}
