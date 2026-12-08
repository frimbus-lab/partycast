// Joining a server a sibling joined (ADR 0032, "joining later"): its `serverJoined`
// carries the server, pinned as the message names it since the sibling is trusted as the
// person's own device, and a device invitation, which this device redeems with its own
// label as a linking guest does (joining §5). What cannot be redeemed now is kept as a
// typed notice, the code sealed to this device: an unreachable server is tried again
// with backoff until the invitation expires; `key_in_use`, a pin conflict and a server
// without devices wait for the person to retry.

import type { NoticeRetry } from '../../shared/sibling-sync';
import type { DeviceDirectory } from '../devices/directory';
import { delay, type QueueClock } from '../devices/queue';
import { enrollOn } from '../linking/guest';
import type { ServerNetwork } from '../servers/network';
import type { ServerRegistry } from '../servers/registry';
import type { ServerService } from '../servers/service';
import type { ServerJoined } from './messages';
import type { SiblingNotices } from './notices';
import type { StoredInvitation } from './notices-file';
import type { SiblingSender } from './sender';

export interface JoinerPorts {
  readonly network: ServerNetwork;
  readonly registry: Pick<ServerRegistry, 'get' | 'patch'>;
  readonly servers: Pick<ServerService, 'enroll'>;
  readonly directory: Pick<DeviceDirectory, 'self' | 'setKeyId'>;
  readonly notices: Pick<
    SiblingNotices,
    'list' | 'get' | 'addInvitation' | 'update' | 'forgetServer'
  >;
  readonly sender: Pick<SiblingSender, 'send'>;
  /** Seals an invitation code to this device, and opens it again. */
  readonly sealCode: (code: string) => string;
  readonly openCode: (sealed: string) => string | undefined;
  readonly clock: Pick<QueueClock, 'now'>;
  /** Tells the main window the servers and devices may have changed. */
  readonly changed: () => void;
}

/** An invitation to try: the server, the code, and who sent it. */
interface Attempt {
  readonly server: ServerJoined;
  readonly from: string;
}

/** What a server's answer means for an invitation, by error code. */
const STATUS_OF: Readonly<Record<string, StoredInvitation['status']>> = {
  key_in_use: 'keyInUse',
  pinConflict: 'pinConflict',
  unsupported: 'unsupported',
  unreachable: 'unreachable',
  rate_limited: 'unreachable',
  busy: 'unreachable',
  internal: 'unreachable',
  not_partycast: 'unreachable',
  unexpected: 'unreachable',
};

export class SiblingJoiner {
  constructor(private readonly ports: JoinerPorts) {}

  private get now(): number {
    return Math.floor(this.ports.clock.now() / 1000);
  }

  /** A sibling's `serverJoined`: joins, answers if already a member, or keeps a notice. */
  async received(from: string, server: ServerJoined): Promise<void> {
    const entry = this.ports.registry.get(server.origin);
    if (entry && entry.fingerprint === server.fingerprint && !entry.signedOut) {
      await this.alreadyMember({ server, from }, entry.keyId);
      return;
    }
    const status = await this.attempt({ server, from });
    if (status !== 'joined' && status !== 'invalid') {
      await this.keep({ server, from }, status);
    }
  }

  /** Tries the invitation `ref` again, as the person asked. */
  async retry(ref: string): Promise<NoticeRetry> {
    const notice = this.ports.notices.get(ref);
    const attempt = notice?.kind === 'invitation' ? this.attemptOf(notice) : undefined;
    if (!(notice && attempt)) {
      return 'invalid';
    }
    return this.retryOne(notice as StoredInvitation, attempt);
  }

  /** Tries again every unreachable invitation whose time has come. */
  async retryDue(): Promise<void> {
    const now = this.ports.clock.now();
    const due = this.ports.notices
      .list()
      .filter((n): n is StoredInvitation => n.kind === 'invitation')
      .filter((n) => n.status === 'unreachable' && n.nextAt <= now);
    for (const notice of due) {
      const attempt = this.attemptOf(notice);
      if (attempt) {
        await this.retryOne(notice, attempt);
      }
    }
  }

  private async retryOne(notice: StoredInvitation, attempt: Attempt): Promise<NoticeRetry> {
    const status = await this.attempt(attempt);
    if (status !== 'joined' && status !== 'invalid') {
      const attempts = notice.attempts + 1;
      const nextAt = this.ports.clock.now() + delay(attempts);
      const sealedCode = status === 'expired' ? null : notice.sealedCode;
      await this.ports.notices.update(
        notice.ref,
        { status, attempts, nextAt, sealedCode },
        this.now,
      );
    }
    return status;
  }

  private attemptOf(notice: StoredInvitation): Attempt | undefined {
    const invitation = notice.sealedCode && this.ports.openCode(notice.sealedCode);
    if (!invitation) {
      return undefined;
    }
    const { origin, fingerprint, key, name, expiresAt, senderKeyId, from } = notice;
    const own = senderKeyId === null ? {} : { keyId: senderKeyId };
    return { from, server: { origin, fingerprint, key, name, invitation, expiresAt, ...own } };
  }

  /** Enrolls with the invitation; `joined`, or the invitation's new status. */
  private async attempt({ server, from }: Attempt): Promise<NoticeRetry> {
    if (server.expiresAt <= this.now) {
      return 'expired';
    }
    const label = this.ports.directory.self.label;
    const outcome = await enrollOn(this.ports, server, label);
    if (!outcome.joined) {
      return STATUS_OF[outcome.error] ?? 'failed';
    }
    await this.joined({ server, from }, outcome.keyId);
    return 'joined';
  }

  /** Records the keys on the server joined, and tells the siblings this device's key id. */
  private async joined({ server, from }: Attempt, keyId: number | undefined): Promise<void> {
    const { origin, fingerprint } = server;
    if (keyId !== undefined) {
      await this.ports.registry.patch(origin, { keyId });
    }
    if (server.keyId !== undefined) {
      await this.ports.directory.setKeyId(from, origin, server.keyId);
    }
    await this.ports.notices.forgetServer(origin, this.now);
    this.ports.changed();
    if (keyId !== undefined) {
      await this.ports.sender.send({ type: 'deviceKey', body: { fingerprint, keyId } });
    }
  }

  /** Already a member: records the sender's key id, and tells it this device's. */
  private async alreadyMember({ server, from }: Attempt, keyId: number | undefined) {
    const { origin, fingerprint } = server;
    if (server.keyId !== undefined) {
      await this.ports.directory.setKeyId(from, origin, server.keyId);
      this.ports.changed();
    }
    if (keyId !== undefined) {
      await this.ports.sender.send({ type: 'deviceKey', body: { fingerprint, keyId } }, [from]);
    }
  }

  private async keep({ server, from }: Attempt, status: StoredInvitation['status']) {
    const { origin, fingerprint, key, name, expiresAt } = server;
    const usable = status !== 'expired';
    await this.ports.notices.addInvitation(
      {
        from,
        origin,
        fingerprint,
        key,
        name,
        expiresAt,
        sealedCode: usable ? this.ports.sealCode(server.invitation) : null,
        senderKeyId: server.keyId ?? null,
        status,
        attempts: 1,
        nextAt: this.ports.clock.now() + delay(1),
      },
      this.now,
    );
  }
}
