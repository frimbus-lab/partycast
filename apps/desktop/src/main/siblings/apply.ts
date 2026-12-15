// What a sibling message that passed every check does on this device (identity §16.1).
// Each type changes only what it names: the directory, a server's key ids, a notice, the
// default profile through the profile's own validation, or the recovery keys, which only
// the trust rule of identity §16.2 may adopt (`phrase/trust.ts`). A server
// is named by fingerprint and found in this device's registry; one this device has not
// joined is ignored. Orders a hostile server could swap are guarded: a device revoked
// stays revoked unless a later link names it, and an older profile or name never
// replaces a newer one.

import type { DeviceDirectory } from '../devices/directory';
import type { SiblingDevice } from '../devices/directory-file';
import type { BundleDevice } from '../linking/bundle';
import type { RecoveryTrust } from '../phrase/trust';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import type { SiblingJoiner } from './joiner';
import type { SiblingMessage } from './messages';
import type { SiblingNotices } from './notices';
import type { Outbox } from './outbox';
import type { ProfileSync } from './profile';

/** Where a message came from: the sibling, the server it was read on, when it was sent. */
export interface Received {
  readonly from: string;
  readonly entry: ServerEntry;
  readonly sentAt: number;
}

export interface ApplyPorts {
  readonly directory: Pick<
    DeviceDirectory,
    'self' | 'find' | 'addSibling' | 'rename' | 'setKeyId' | 'revoke'
  >;
  /** Decides whether to trust the recovery keys a sibling sent (identity §16.2). */
  readonly recovery: Pick<RecoveryTrust, 'received'>;
  readonly registry: Pick<ServerRegistry, 'list'>;
  readonly notices: Pick<SiblingNotices, 'addLeft'>;
  readonly joiner: Pick<SiblingJoiner, 'received'>;
  readonly outbox: Pick<Outbox, 'forget'>;
  readonly profile: Pick<ProfileSync, 'received' | 'part'>;
  /** Checks with every server whether this device was revoked, as a 4009 would (#58). */
  readonly checkRevoked: () => Promise<void>;
  /** Unix seconds. */
  readonly now: () => number;
  /** Tells the main window the devices or servers may have changed. */
  readonly changed: () => void;
}

export class SiblingApplier {
  /** The `sentAt` of the newest rename applied, by device id, while the app runs. */
  private readonly renamedAt = new Map<string, number>();

  constructor(private readonly ports: ApplyPorts) {}

  async apply(message: SiblingMessage, received: Received): Promise<void> {
    switch (message.type) {
      case 'serverJoined':
        return this.ports.joiner.received(received.from, message.body);
      case 'serverLeft':
        return this.serverLeft(message.body.fingerprint, received);
      case 'deviceKey':
        return this.deviceKey(message.body, received);
      case 'deviceLinked':
        return this.deviceLinked(message.body.device);
      case 'deviceRenamed':
        return this.deviceRenamed(message.body, received);
      case 'deviceRevoked':
        return this.deviceRevoked(message.body);
      case 'profile':
        return this.ports.profile.received(message.body, received.sentAt);
      case 'picturePart':
        return this.ports.profile.part(message.body, received.sentAt);
      case 'recovery':
        await this.ports.recovery.received(message.body, received.from, received.sentAt);
        return this.ports.changed();
    }
  }

  private joined(fingerprint: string): ServerEntry | undefined {
    return this.ports.registry.list().find((entry) => entry.fingerprint === fingerprint);
  }

  private async serverLeft(fingerprint: string, { from }: Received): Promise<void> {
    const entry = this.joined(fingerprint);
    if (!entry) {
      return;
    }
    const { origin, name } = entry;
    await this.ports.directory.setKeyId(from, origin, undefined);
    const at = this.ports.now();
    await this.ports.notices.addLeft({ from, origin, fingerprint, name, at }, at);
    this.ports.changed();
  }

  private async deviceKey(body: { fingerprint: string; keyId: number }, { from }: Received) {
    const entry = this.joined(body.fingerprint);
    if (entry) {
      await this.ports.directory.setKeyId(from, entry.origin, body.keyId);
      this.ports.changed();
    }
  }

  /**
   * A device a sibling linked becomes a sibling here too, with its key ids on the servers
   * this device joined. One this device knows as revoked comes back only if linked after.
   */
  private async deviceLinked(device: BundleDevice): Promise<void> {
    const { directory } = this.ports;
    const known = directory.find(device.deviceId) as SiblingDevice | undefined;
    if (device.deviceId === directory.self.deviceId) {
      return;
    }
    if (known?.revokedAt !== undefined && device.linkedAt <= known.revokedAt) {
      return;
    }
    const { keys, ...fields } = device;
    const keyIds = { ...(known?.keyIds ?? {}), ...this.byOrigin(keys) };
    await directory.addSibling({ ...fields, keyIds });
    this.ports.changed();
  }

  private byOrigin(keys: Readonly<Record<string, number>>): Record<string, number> {
    const byOrigin: Record<string, number> = {};
    for (const { origin, fingerprint } of this.ports.registry.list()) {
      const keyId = Object.hasOwn(keys, fingerprint) ? keys[fingerprint] : undefined;
      if (keyId !== undefined) {
        byOrigin[origin] = keyId;
      }
    }
    return byOrigin;
  }

  private async deviceRenamed(
    { deviceId, label }: { deviceId: string; label: string | null },
    { sentAt }: Received,
  ): Promise<void> {
    const newer = sentAt >= (this.renamedAt.get(deviceId) ?? 0);
    if (!(newer && this.ports.directory.find(deviceId))) {
      return;
    }
    this.renamedAt.set(deviceId, sentAt);
    await this.ports.directory.rename(deviceId, label);
    this.ports.changed();
  }

  /** A sibling revoked: no longer accepted nor sealed to. This device: check with servers. */
  private async deviceRevoked({ deviceId, revokedAt }: { deviceId: string; revokedAt: number }) {
    const { directory } = this.ports;
    if (deviceId === directory.self.deviceId) {
      return this.ports.checkRevoked();
    }
    const known = directory.find(deviceId);
    if (!known || known.linkedAt > revokedAt) {
      return;
    }
    await directory.revoke(deviceId, Math.min(revokedAt, this.ports.now()));
    await this.ports.outbox.forget(deviceId);
    this.ports.changed();
  }
}
