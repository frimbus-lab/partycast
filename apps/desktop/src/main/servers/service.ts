// What the renderer may ask of the main process about servers: inspect an invitation,
// join, sign in again, forget, list. Everything that needs a key or widens the network
// allowlist happens here, never in the renderer (ADR 0008). The renderer is untrusted, so
// joining needs a user action the main process can attribute: a link the operating
// system delivered, or the user's answer to a native confirmation.

import type {
  AddressPreview,
  InvitationPreview,
  Result,
  ServerProbe,
  ServerSession,
  ServerSummary,
} from '../../shared/servers';
import type { Confirmations } from './confirmations';
import type { DecodedSession } from './decode';
import { formatInvitation, type Invitation, parseInvitation } from './invitation';
import { leaveServer } from './leave';
import type { ServerNetwork } from './network';
import type { RateLimit } from './rate-limit';
import { type ReachPorts, reachServer } from './reach';
import type { ServerEntry, ServerRegistry } from './registry';
import { failure, success } from './result';
import {
  authenticate,
  type DiscoveredServer,
  discover,
  type MemberSigner,
  type Pin,
  type SignedIn,
  signIn,
} from './sign-in';

/** The part of the network allowlist the service changes. */
export interface ServerAllowlist {
  addServer(origin: string): void;
  removeServer(origin: string): void;
  /** Allows the LiveKit URL a joined server gives, or withdraws it. */
  setMedia(origin: string, livekitUrl: string | undefined): void;
}

export interface ServerServiceOptions {
  readonly registry: ServerRegistry;
  readonly network: ServerNetwork;
  readonly sign: MemberSigner;
  readonly allowlist: ServerAllowlist;
  readonly confirm: Confirmations;
  /** Whether the operating system delivered this web link to the app (a deep link). */
  readonly openedByUser: (link: string) => boolean;
  /**
   * Limits `inspect` and `reach`, which make the main process contact any origin the
   * renderer names.
   */
  readonly inspectLimit: RateLimit;
  /** Unix seconds. */
  readonly now: () => number;
  /**
   * Hears each session this service obtains, on a server that lists devices, so this
   * device's key id there is learned (`devices/service.ts`).
   */
  readonly signedIn?: (origin: string, token: string) => void;
  /**
   * Hears every session this service obtains, so the main process's own device calls
   * reuse it and do not sign in again (`devices/sessions.ts`).
   */
  readonly obtained?: (origin: string, signedIn: SignedIn) => void;
  /** Hears each server this device became a member of with an invitation link (ADR 0032). */
  readonly joined?: (origin: string) => void;
  /** Hears each server this device left, once it is forgotten (ADR 0032). */
  readonly left?: (entry: ServerEntry) => void;
}

/** The identity feature a code needs: `devices` for a device invitation. */
export type EnrollFeature = 'devices' | 'recoveryLinks';

export class ServerService {
  /** Origins forgotten since the app started; joining one again always asks the user. */
  private readonly forgotten = new Set<string>();
  /** A different fingerprint an inspected invitation showed for a pinned origin. */
  private readonly presented = new Map<string, string>();
  /** The fingerprint the person trusted for each origin reached by address, to join. */
  private readonly trusted = new Map<string, string>();

  constructor(private readonly options: ServerServiceOptions) {}

  /** The joined servers, for the device service, which records key ids and sign-outs. */
  get registry(): ServerRegistry {
    return this.options.registry;
  }

  /** How the main process reaches servers, for recovery, which discovers before it asks. */
  get network(): ServerNetwork {
    return this.options.network;
  }

  list(): ServerSummary[] {
    return this.options.registry.list().map(summary);
  }

  /** The server behind `link`, checked against the link's fingerprint. Signs nothing. */
  async inspect(link: string): Promise<Result<InvitationPreview>> {
    const invitation = parseInvitation(link);
    if (!invitation) {
      return failure('invalid_link');
    }
    if (!this.options.inspectLimit.take()) {
      return failure('rate_limited');
    }
    const server = await discover(this.options.network, invitation);
    if (!server.ok) {
      return server;
    }
    const { origin, fingerprint } = invitation;
    const pinnedFingerprint = this.options.registry.get(origin)?.fingerprint ?? null;
    const joined = pinnedFingerprint === fingerprint;
    if (pinnedFingerprint !== null && !joined) {
      this.presented.set(origin, fingerprint);
    }
    return {
      ok: true,
      value: { origin, fingerprint, name: server.value.name, joined, pinnedFingerprint },
    };
  }

  /**
   * Joins with `link`; a device that is already a member just signs in. Never re-pins an
   * origin: a different fingerprint is a `pin_conflict` until the server is forgotten.
   */
  async join(link: string, nickname: string): Promise<Result<ServerSession>> {
    const invitation = parseInvitation(link);
    if (!invitation) {
      return failure('invalid_link');
    }
    const previous = this.options.registry.get(invitation.origin);
    if (previous && previous.fingerprint !== invitation.fingerprint) {
      return failure('pin_conflict');
    }
    const server = await discover(this.options.network, invitation);
    if (!server.ok) {
      return server;
    }
    if (!previous && !(await this.approved(invitation, server.value))) {
      return failure('cancelled');
    }
    const join = { invitation: invitation.code, nickname };
    const { network, sign } = this.options;
    const signedIn = await authenticate(network, invitation, server.value, sign, { join });
    const joined = signedIn.ok
      ? await this.register(invitation, previous, signedIn.value)
      : signedIn;
    if (joined.ok && !previous) {
      this.options.joined?.(invitation.origin);
    }
    return joined;
  }

  /**
   * Reaches a server by its address and an optional fingerprint (reach.ts), asking the
   * person before trusting a new one, and remembers the pin for `joinByAddress`.
   */
  async reach(address: string, fingerprint: string): Promise<Result<AddressPreview>> {
    const reached = await reachServer(this.reachPorts(), { address, fingerprint });
    if (!reached.ok) {
      return reached;
    }
    const { pin, server, known } = reached.value;
    if (!known) {
      this.trusted.set(pin.origin, pin.fingerprint);
    }
    return success({ ...pin, name: server.name, access: server.access, joined: known });
  }

  /**
   * Joins a server the person reached and trusted by its address, with the server
   * password, or with a nickname alone where the server takes requests (joining §4).
   */
  async joinByAddress(
    origin: string,
    nickname: string,
    password: string | null,
  ): Promise<Result<ServerSession>> {
    const fingerprint = this.trusted.get(origin);
    const previous = this.options.registry.get(origin);
    if (fingerprint === undefined || (previous && previous.fingerprint !== fingerprint)) {
      return failure(fingerprint === undefined ? 'invalid_request' : 'pin_conflict');
    }
    const pin = { origin, fingerprint };
    const join = password === null ? { nickname } : { password, nickname };
    const signedIn = await signIn(this.options.network, pin, this.options.sign, { join });
    const joined = signedIn.ok ? await this.register(pin, previous, signedIn.value) : signedIn;
    if (joined.ok && !previous) {
      this.trusted.delete(origin);
      this.options.joined?.(origin);
    }
    return joined;
  }

  /**
   * Redeems a code bound to a member (joining §5) on `server`: pins its fingerprint, signs
   * in with `enroll` and this device's label, and saves the server. Linking redeems a
   * device invitation the person confirmed on both devices; recovery, a recovery link the
   * person confirmed first (`recovery/service.ts`). A server without `feature` is
   * `feature_disabled`, unasked and with nothing signed.
   */
  async enroll(
    server: Pin,
    code: string,
    label: string | null,
    feature: EnrollFeature = 'devices',
  ): Promise<Result<ServerSession>> {
    const previous = this.options.registry.get(server.origin);
    if (previous && previous.fingerprint !== server.fingerprint) {
      return failure('pin_conflict');
    }
    const discovered = await discover(this.options.network, server);
    if (!discovered.ok) {
      return discovered;
    }
    if (!discovered.value[feature]) {
      return failure('feature_disabled');
    }
    const extra = { enroll: { code }, ...(label === null ? {} : { label }) };
    const { network, sign } = this.options;
    const signedIn = await authenticate(network, server, discovered.value, sign, extra);
    return signedIn.ok ? this.register(server, previous, signedIn.value) : signedIn;
  }

  /**
   * Recovers a membership on `server` with the recovery phrase (joining §7): pins its
   * fingerprint, then `recover` signs and posts the recovery, and the server is saved as a
   * join would. A server without `recovery` is `feature_disabled`, with nothing signed.
   */
  async recover(
    server: Pin,
    recover: (discovered: DiscoveredServer) => Promise<Result<DecodedSession>>,
  ): Promise<Result<ServerSession>> {
    const previous = this.options.registry.get(server.origin);
    if (previous && previous.fingerprint !== server.fingerprint) {
      return failure('pin_conflict');
    }
    const discovered = await discover(this.options.network, server);
    if (!discovered.ok) {
      return discovered;
    }
    if (!discovered.value.recovery) {
      return failure('feature_disabled');
    }
    const session = await recover(discovered.value);
    const signedIn = session.ok ? { server: discovered.value, session: session.value } : undefined;
    return signedIn ? this.register(server, previous, signedIn) : (session as Result<never>);
  }

  /**
   * A new session on a server this device has joined. A server that revoked this device
   * is not asked again: it stays `device_revoked` until the device is linked again.
   */
  async signIn(origin: string): Promise<Result<ServerSession>> {
    const entry = this.options.registry.get(origin);
    if (!entry) {
      return failure('not_joined');
    }
    if (entry.signedOut) {
      return failure('device_revoked');
    }
    const signedIn = await signIn(this.options.network, entry, this.options.sign);
    if (!signedIn.ok) {
      if (signedIn.reason === 'device_revoked') {
        await this.markSignedOut(origin);
      }
      return signedIn;
    }
    this.options.allowlist.setMedia(origin, signedIn.value.server.probe.livekitUrl);
    this.heard(origin, signedIn.value);
    return { ok: true, value: session(entry, signedIn.value) };
  }

  /**
   * What a joined server's discovery document says now, checked against its pin: the
   * renderer asks after a failed reconnect, to tell a server that is down behind its proxy
   * from one that cannot be reached, and for its versions.
   */
  async probe(origin: string): Promise<Result<ServerProbe>> {
    const entry = this.options.registry.get(origin);
    if (!entry) {
      return failure('not_joined');
    }
    const server = await discover(this.options.network, entry);
    return server.ok ? { ok: true, value: server.value.probe } : server;
  }

  /** Removes a joined server and its pin once the user confirms, and blocks it again. */
  async forget(origin: string): Promise<Result<null>> {
    const entry = this.options.registry.get(origin);
    if (!entry) {
      return failure('not_joined');
    }
    const presented = this.presented.get(origin) ?? null;
    if (!(await this.options.confirm.forget({ server: summary(entry), presented }))) {
      return failure('cancelled');
    }
    return this.remove(origin);
  }

  /**
   * Leaves a joined server once the user confirms: removes the membership there, then
   * forgets the server and its pin. If the server cannot be told, nothing is forgotten.
   */
  async leave(origin: string): Promise<Result<null>> {
    const entry = this.options.registry.get(origin);
    if (!entry) {
      return failure('not_joined');
    }
    if (!(await this.options.confirm.leave({ server: summary(entry) }))) {
      return failure('cancelled');
    }
    const left = await leaveServer(this.options.network, entry, this.options.sign);
    const removed = left.ok ? await this.remove(origin) : left;
    if (removed.ok) {
      this.options.left?.(entry);
    }
    return removed;
  }

  /**
   * Forgets a joined server and its pin, and blocks it again, without asking: for a
   * server this device was signed out of, which the person confirmed already.
   */
  async remove(origin: string): Promise<Result<null>> {
    try {
      await this.options.registry.remove(origin);
    } catch (error) {
      console.error('Could not save the server registry', error);
      return failure('unexpected');
    }
    this.options.allowlist.removeServer(origin);
    this.presented.delete(origin);
    this.forgotten.add(origin);
    return { ok: true, value: null };
  }

  /**
   * A link the operating system delivered is the user's act; any other needs a yes. So
   * does pinning a new key for an origin the user just forgot, however the link came.
   */
  private approved(invitation: Invitation, server: DiscoveredServer): Promise<boolean> {
    const { origin, fingerprint } = invitation;
    const repin = this.forgotten.has(origin);
    if (!repin && this.options.openedByUser(formatInvitation(invitation))) {
      return Promise.resolve(true);
    }
    return this.options.confirm.join({ name: server.name, origin, fingerprint, repin });
  }

  private reachPorts(): ReachPorts {
    const { network, inspectLimit, registry, confirm } = this.options;
    return {
      network,
      limit: inspectLimit,
      pinned: (origin) => registry.get(origin)?.fingerprint,
      forgotten: (origin) => this.forgotten.has(origin),
      confirm: (details) => confirm.reach(details),
    };
  }

  /** Saves the server, then opens the allowlist to it, before the renderer gets a token. */
  private async register(
    invitation: Pin,
    previous: ServerEntry | undefined,
    signedIn: SignedIn,
  ): Promise<Result<ServerSession>> {
    const entry: ServerEntry = {
      origin: invitation.origin,
      fingerprint: invitation.fingerprint,
      key: signedIn.server.key,
      name: signedIn.server.name,
      addedAt: previous?.addedAt ?? this.options.now(),
    };
    try {
      await this.options.registry.save(entry);
    } catch (error) {
      // The server has the membership; joining again with the same link signs in.
      console.error('Could not save the server registry', error);
      return failure('unexpected');
    }
    this.options.allowlist.addServer(entry.origin);
    this.options.allowlist.setMedia(entry.origin, signedIn.server.probe.livekitUrl);
    this.forgotten.delete(entry.origin);
    this.heard(entry.origin, signedIn);
    return { ok: true, value: session(entry, signedIn) };
  }

  private heard(origin: string, signedIn: SignedIn): void {
    this.options.obtained?.(origin, signedIn);
    if (signedIn.server.devices) {
      this.options.signedIn?.(origin, signedIn.session.token);
    }
  }

  private async markSignedOut(origin: string): Promise<void> {
    try {
      await this.options.registry.patch(origin, { signedOut: true });
    } catch (error) {
      console.error('Could not save the server registry', error);
    }
  }
}

function summary({ origin, fingerprint, name, addedAt }: ServerEntry): ServerSummary {
  return { origin, fingerprint, name, addedAt };
}

function session(entry: ServerEntry, { server, session }: SignedIn): ServerSession {
  const { media, livekitUrl } = server.probe;
  const { recoveryLinks, devices, recovery, access } = server;
  return {
    server: summary(entry),
    media,
    ...(livekitUrl ? { livekitUrl } : {}),
    recoveryLinks,
    devices,
    recovery,
    access,
    ...session,
  };
}
