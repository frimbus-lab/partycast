// Linked devices keeping each other up to date (ADR 0032), as the rest of the main process
// sees it: the causes on this device that siblings hear of, the inbox signals the
// renderer passes on, and the notices the renderer may show. The renderer never sees a
// message, a code, a device id or a key: notices name devices by label and are acted on
// by opaque refs.

import type { NoticeRetry, ShareOutcome, SiblingNotice } from '../../shared/sibling-sync';
import type { DeviceDirectory } from '../devices/directory';
import type { RecoveryKeys } from '../devices/directory-file';
import type { BundleDevice } from '../linking/bundle';
import { Serial } from '../serial';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import type { SiblingJoiner } from './joiner';
import type { SiblingNotices } from './notices';
import type { Outbox } from './outbox';
import type { ProfileSync } from './profile';
import type { SiblingReceiver } from './receiver';
import type { SiblingSender } from './sender';
import { type SharePorts, shareServer } from './share';

export interface SiblingSyncPorts {
  readonly directory: Pick<DeviceDirectory, 'find' | 'current' | 'revoke'>;
  readonly registry: Pick<ServerRegistry, 'get'>;
  readonly sender: Pick<SiblingSender, 'send'>;
  readonly receiver: Pick<SiblingReceiver, 'signal'>;
  readonly outbox: Pick<Outbox, 'list' | 'nudge' | 'forget'>;
  readonly notices: Pick<SiblingNotices, 'list' | 'get' | 'remove'>;
  readonly joiner: Pick<SiblingJoiner, 'retry'>;
  readonly profile: Pick<ProfileSync, 'changed'>;
  readonly share: SharePorts;
  /** Unix seconds. */
  readonly now: () => number;
}

export class SiblingSync {
  /** One share dialog or retry at a time: a renderer asking again waits its turn. */
  private readonly serial = new Serial();

  constructor(private readonly ports: SiblingSyncPorts) {}

  /** The renderer heard `inbox` or `ready` from `origin`: reads the inbox, posts what waits. */
  inbox(origin: string): void {
    this.ports.receiver.signal(origin);
    this.ports.outbox.nudge(origin);
  }

  notices(): SiblingNotice[] {
    const { notices, outbox } = this.ports;
    const kept = notices.list().map((notice): SiblingNotice => {
      const { ref, origin, name } = notice;
      const server = { origin, name };
      const device = this.labelOf(notice.from);
      return notice.kind === 'left'
        ? { kind: 'left', ref, server, device, at: notice.at }
        : {
            kind: 'invitation',
            ref,
            server,
            device,
            status: notice.status,
            expiresAt: notice.expiresAt,
          };
    });
    const waiting = new Map<string, Set<string>>();
    for (const posting of outbox.list()) {
      waiting.set(posting.to, (waiting.get(posting.to) ?? new Set()).add(posting.id));
    }
    const undelivered = [...waiting].map(
      ([to, ids]): SiblingNotice => ({
        kind: 'undelivered',
        device: this.labelOf(to),
        messages: ids.size,
      }),
    );
    return [...kept, ...undelivered];
  }

  /** Tries a kept invitation again; `invalid` for a ref that names none. */
  retry(ref: string): Promise<NoticeRetry> {
    return this.serial.run(() => this.ports.joiner.retry(ref));
  }

  /** Forgets a notice the person has seen. */
  async dismiss(ref: string): Promise<boolean> {
    if (!this.ports.notices.get(ref)) {
      return false;
    }
    await this.ports.notices.remove(ref, this.ports.now());
    return true;
  }

  /** Invites the siblings not on `origin` yet, after the person confirms. */
  shareServer(origin: string): Promise<ShareOutcome> {
    return this.serial.run(() => shareServer(this.ports.share, origin));
  }

  /** This device left `entry`: siblings show it; they do not leave by themselves. */
  async left(entry: Pick<ServerEntry, 'fingerprint'>): Promise<void> {
    await this.ports.sender.send({ type: 'serverLeft', body: { fingerprint: entry.fingerprint } });
  }

  /** A device was renamed on this device: siblings follow. */
  async renamed(deviceId: string, label: string | null): Promise<void> {
    await this.ports.sender.send({ type: 'deviceRenamed', body: { deviceId, label } });
  }

  /** A sibling was revoked from this device: the others stop accepting and sealing to it. */
  async revoked(deviceId: string): Promise<void> {
    const revokedAt = this.ports.now();
    await this.ports.directory.revoke(deviceId, revokedAt);
    await this.ports.outbox.forget(deviceId);
    await this.ports.sender.send({ type: 'deviceRevoked', body: { deviceId, revokedAt } });
  }

  /** This device linked `device`: its other siblings learn it, with its key ids. */
  async linked(device: BundleDevice): Promise<void> {
    const others = this.ports.directory.current
      .map((sibling) => sibling.deviceId)
      .filter((id) => id !== device.deviceId);
    if (others.length > 0) {
      await this.ports.sender.send({ type: 'deviceLinked', body: { device } }, others);
    }
  }

  /** The default nickname or picture changed here. */
  profileChanged(change: { readonly picture: boolean }): Promise<void> {
    return this.ports.profile.changed(change);
  }

  /**
   * The recovery phrase's keys changed here, or the phrase was removed, and this device
   * trusts the change (`phrase/trust.ts`): siblings hear of it, with `proof` by the old
   * phrase when this device had it, so they trust it at once (identity §16.1).
   */
  async recoveryChanged(recovery: RecoveryKeys | null, proof?: string): Promise<void> {
    const body = proof === undefined ? { recovery } : { recovery, proof };
    await this.ports.sender.send({ type: 'recovery', body });
  }

  private labelOf(deviceId: string): string | null {
    return this.ports.directory.find(deviceId)?.label ?? null;
  }
}
