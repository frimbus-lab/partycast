// Recovering a membership with a recovery link (ADR 0034, joining §5): names the community
// from its discovery document, checked against the link's fingerprint, and redeems the
// code with this device's key once the person confirms in a native dialog. The renderer
// names links by handle only (`links.ts`); nothing here logs a code.

import type { Recovered, RecoveryPreview } from '../../shared/recovery';
import type { Result } from '../../shared/servers';
import type { ServerNetwork } from '../servers/network';
import type { RateLimit } from '../servers/rate-limit';
import { failure, success } from '../servers/result';
import type { ServerService } from '../servers/service';
import { discover } from '../servers/sign-in';
import type { RecoveryLinks } from './links';
import type { RecoveryQuestion } from './text';

export interface RecoveryPorts {
  readonly links: Pick<RecoveryLinks, 'get' | 'discard'>;
  readonly servers: Pick<ServerService, 'enroll' | 'registry'>;
  readonly network: ServerNetwork;
  /** Asks the person in a native dialog whether to redeem the link. */
  readonly confirm: (question: RecoveryQuestion) => Promise<boolean>;
  /** Limits `inspect`, which makes the main process contact the origin a link names. */
  readonly inspectLimit: RateLimit;
}

export class RecoveryService {
  constructor(private readonly ports: RecoveryPorts) {}

  async inspect(handle: string): Promise<Result<RecoveryPreview>> {
    const link = this.ports.links.get(handle);
    if (!link) {
      return failure('invalid_link');
    }
    if (!this.ports.inspectLimit.take()) {
      return failure('rate_limited');
    }
    const server = await discover(this.ports.network, link);
    if (!server.ok) {
      return server;
    }
    const { origin, fingerprint } = link;
    const entry = this.ports.servers.registry.get(origin);
    return success({
      origin,
      fingerprint,
      name: server.value.name,
      joined: entry?.fingerprint === fingerprint && entry.signedOut !== true,
      pinnedFingerprint: entry?.fingerprint ?? null,
      supported: server.value.recoveryLinks,
    });
  }

  /**
   * Redeems the link once the person confirms. A device signed in on the server already
   * is one of the member's devices if the server lets it in: any other member's key is
   * `key_in_use`. The link is forgotten once redeemed or refused for good.
   */
  async redeem(handle: string, label: string | null): Promise<Result<Recovered>> {
    const link = this.ports.links.get(handle);
    if (!link) {
      return failure('invalid_link');
    }
    const entry = this.ports.servers.registry.get(link.origin);
    if (entry && entry.fingerprint !== link.fingerprint) {
      return failure('pin_conflict');
    }
    const server = await discover(this.ports.network, link);
    if (!server.ok) {
      return server;
    }
    if (!server.value.recoveryLinks) {
      return failure('feature_disabled');
    }
    const { origin, fingerprint } = link;
    if (!(await this.ports.confirm({ name: server.value.name, origin, fingerprint }))) {
      return failure('cancelled');
    }
    const already = entry !== undefined && entry.signedOut !== true;
    const session = await this.ports.servers.enroll(link, link.code, label, 'recoveryLinks');
    if (session.ok || session.reason === 'invitation_invalid') {
      this.ports.links.discard(handle);
    }
    return session.ok ? success({ session: session.value, already }) : session;
  }
}
