// Sending a sibling message (identity §16, ADR 0032): for each recipient, the payload is
// signed and sealed once per server this device shares with it, that is, a server where
// both have a key id, and queued in the outbox, which posts it on each, so it arrives
// through whichever the recipient reaches first. The same id goes on every server, so the
// recipient takes it once. Revoked siblings are not sealed to.

import { randomBytes } from 'node:crypto';

import { MAX_SIBLING_SEALED } from '@partycast/identity';

import type { Result } from '../../shared/servers';
import type { DeviceDirectory } from '../devices/directory';
import type { SiblingDevice } from '../devices/directory-file';
import type { DeviceSessions } from '../devices/sessions';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import { success } from '../servers/result';
import type { SiblingMessage } from './messages';
import type { NewPosting, Outbox, PostOutcome } from './outbox';
import type { Posting } from './outbox-file';
import { postInbox } from './wire';

/** Signs and seals a payload to a sibling box key for a server; see `DeviceIdentity`. */
export type SealSibling = (message: {
  recipient: string;
  server: string;
  payload: Uint8Array;
}) => string;

export interface SenderPorts {
  readonly directory: Pick<DeviceDirectory, 'self' | 'current'>;
  readonly registry: Pick<ServerRegistry, 'list'>;
  readonly seal: SealSibling;
  readonly outbox: Pick<Outbox, 'add'>;
  /** Unix seconds. */
  readonly now: () => number;
}

/** The servers this device and `sibling` both have a key id on, and can post on. */
export function sharedServers(
  servers: readonly ServerEntry[],
  sibling: SiblingDevice,
): ServerEntry[] {
  return servers.filter(
    (entry) =>
      !entry.signedOut && entry.keyId !== undefined && sibling.keyIds[entry.origin] !== undefined,
  );
}

export class SiblingSender {
  constructor(private readonly ports: SenderPorts) {}

  /**
   * Queues `message` for each current sibling, or those of `to` only; resolves how many
   * siblings it could reach on at least one server.
   */
  async send(message: SiblingMessage, to?: readonly string[]): Promise<number> {
    const { directory, registry } = this.ports;
    const servers = registry.list();
    const recipients = directory.current.filter((s) => !to || to.includes(s.deviceId));
    const postings = recipients.flatMap((sibling) =>
      this.seal(message, sibling, sharedServers(servers, sibling)),
    );
    if (postings.length > 0) {
      await this.ports.outbox.add(postings);
    }
    return new Set(postings.map((p) => p.to)).size;
  }

  private seal(
    message: SiblingMessage,
    sibling: SiblingDevice,
    servers: readonly ServerEntry[],
  ): NewPosting[] {
    const id = randomBytes(16).toString('base64url');
    const from = this.ports.directory.self.deviceId;
    const to = sibling.deviceId;
    const sentAt = this.ports.now();
    return servers.flatMap(({ origin, fingerprint }) => {
      const fields = { v: 1, id, server: fingerprint, from, to, sentAt, ...message };
      const payload = new TextEncoder().encode(JSON.stringify(fields));
      const sealed = this.ports.seal({ recipient: sibling.boxKey, server: fingerprint, payload });
      if (Buffer.byteLength(sealed, 'base64url') > MAX_SIBLING_SEALED) {
        console.warn(`A ${message.type} sibling message is too large to send`);
        return [];
      }
      return [{ id, to, origin, fingerprint, sealed }];
    });
  }
}

/** Failures that may pass by themselves, so a posting waits for another try. */
const TRANSIENT: ReadonlySet<string> = new Set([
  'unreachable',
  'server_down',
  'not_partycast',
  'unexpected',
  'busy',
  'rate_limited',
  'internal',
  'unauthorized',
]);

export interface PostPorts {
  readonly network: ServerNetwork;
  readonly sessions: Pick<DeviceSessions, 'run'>;
  readonly registry: Pick<ServerRegistry, 'get'>;
  readonly directory: Pick<DeviceDirectory, 'current'>;
}

/** Posts one queued message on the main process's own session there. */
export async function postSibling(ports: PostPorts, posting: Posting): Promise<PostOutcome> {
  const entry = ports.registry.get(posting.origin);
  const sibling = ports.directory.current.find((s) => s.deviceId === posting.to);
  const toKey = sibling?.keyIds[posting.origin];
  if (
    !entry ||
    entry.signedOut ||
    entry.fingerprint !== posting.fingerprint ||
    toKey === undefined
  ) {
    return 'drop';
  }
  const posted = await ports.sessions.run<number | null>(entry, (session) =>
    session.inbox
      ? postInbox(ports.network, { ...entry, token: session.token, toKey, sealed: posting.sealed })
      : Promise.resolve(success(null)),
  );
  return outcomeOf(posted);
}

function outcomeOf(posted: Result<number | null>): PostOutcome {
  if (posted.ok) {
    return posted.value === null ? 'drop' : 'done';
  }
  if (posted.reason === 'inbox_full') {
    return 'full';
  }
  return TRANSIENT.has(posted.reason) ? 'retry' : 'drop';
}
