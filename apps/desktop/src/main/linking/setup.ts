// Wires linking to the device ports, the servers, the settings and the native dialogs.

import type { LinkingState } from '../../shared/device-linking';
import type { DeviceDirectory } from '../devices/directory';
import type { DeviceSessions } from '../devices/sessions';
import type { StepUpService } from '../devices/step-up';
import type { ProfileHandlers } from '../profile/handlers';
import type { ServerNetwork } from '../servers/network';
import type { ServerService } from '../servers/service';
import type { SettingsStore } from '../settings/store';
import type { BundleDevice } from './bundle';
import type { ConfirmComparison } from './comparison';
import { linkingHandlers } from './handlers';
import type { PairingLinks } from './links';
import { connectWebSocket } from './relay-socket';
import { LinkingService } from './service';
import { applyShared, shareProfile } from './share';
import type { JoinRelayQuestion } from './text';

export interface OpenLinkingOptions {
  readonly devices: {
    readonly network: ServerNetwork;
    readonly directory: DeviceDirectory;
    readonly sessions: DeviceSessions;
    readonly stepUp: StepUpService;
  };
  readonly servers: Pick<ServerService, 'registry' | 'enroll'>;
  readonly settings: Pick<SettingsStore, 'get' | 'changeWith'>;
  readonly profile: Pick<ProfileHandlers, 'setNickname' | 'setPicture' | 'picture'>;
  readonly links: PairingLinks;
  readonly dialogs: {
    readonly compare: ConfirmComparison;
    readonly joinRelay: (question: JoinRelayQuestion) => Promise<boolean>;
  };
  /** Tells the main window the device list changed. */
  readonly changed: () => void;
  /** Tells the main window the linking state changed. */
  readonly notify: (state: LinkingState) => void;
  /** Tells the other siblings of a device this one linked (ADR 0032). */
  readonly announce?: (device: BundleDevice) => Promise<void>;
}

const timers = { setTimeout, clearTimeout };
const now = () => Math.floor(Date.now() / 1000);

/** The linking service's IPC handlers. */
export function openLinking(options: OpenLinkingOptions) {
  const { devices, servers, settings, profile, links, dialogs, changed } = options;
  const { network, directory, sessions, stepUp } = devices;
  const registry = servers.registry;
  const common = { network, connect: connectWebSocket, timers, now, compare: dialogs.compare };
  const picture = async (digest: string) => (await profile.picture(digest)) ?? undefined;
  const service = new LinkingService({
    host: {
      ...common,
      registry,
      directory,
      sessions,
      stepUp,
      changed,
      ...(options.announce ? { announce: options.announce } : {}),
      share: () => shareProfile({ settings, servers: registry.list(), picture }),
    },
    guest: {
      ...common,
      confirmJoin: dialogs.joinRelay,
      directory,
      servers,
      changed,
      apply: (bundle, bytes) => applyShared({ settings, profile }, bundle, bytes),
    },
    notify: options.notify,
  });
  return linkingHandlers(service, links);
}
