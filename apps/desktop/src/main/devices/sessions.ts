// Sessions the main process holds for itself, one per server, to manage devices: the
// renderer's tokens stay the renderer's. Signing in also learns what only a sign-in can:
// the server's key, for verifying step-up challenges, whether it lists devices, and
// whether this device was revoked there (`403 device_revoked`), which marks the server
// signed out in the registry so nothing signs in to it again.

import type { Role } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { ServerNetwork } from '../servers/network';
import type { ServerRegistry } from '../servers/registry';
import { success } from '../servers/result';
import { type MemberSigner, type Pin, type SignedIn, signIn } from '../servers/sign-in';

/** Sign in again this long before a session's stated expiry. */
const EXPIRY_MARGIN_S = 60;

/** A session the main process holds on one server. */
export interface DeviceSession {
  readonly token: string;
  /** Unix seconds. */
  readonly expiresAt: number;
  /** The server's public key, its fingerprint the pinned one. */
  readonly serverKey: string;
  /** Whether the server lists devices (`identity.features`). */
  readonly devices: boolean;
  /** Whether the server relays linking (`identity.features` lists `pairing`). */
  readonly pairing: boolean;
  /** Whether the server carries sibling messages (`identity.features` lists `inbox`). */
  readonly inbox: boolean;
  /** Whether the server takes the recovery phrase (`identity.features` lists `recovery`). */
  readonly recovery: boolean;
  /** The member's role there when the session began. */
  readonly role: Role;
}

export interface DeviceSessionsOptions {
  readonly network: ServerNetwork;
  readonly sign: MemberSigner;
  readonly registry: Pick<ServerRegistry, 'patch'>;
  /** Unix seconds. */
  readonly now: () => number;
  /** Hears of each server that revoked this device, once marked signed out. */
  readonly onRevoked: (origin: string) => void;
}

export class DeviceSessions {
  private readonly sessions = new Map<string, DeviceSession>();
  /** Sign-ins the server service has under way, by origin, settled whatever they came to. */
  private readonly expected = new Map<string, Promise<void>>();

  constructor(private readonly options: DeviceSessionsOptions) {}

  /**
   * The server service started `signingIn` on `origin`, for the window: `session` waits
   * for it, then uses the session it obtained (`adopt`), so one launch signs in once.
   */
  expect(origin: string, signingIn: Promise<unknown>): void {
    const settled = signingIn.then(
      () => undefined,
      () => undefined,
    );
    this.expected.set(origin, settled);
    void settled.then(() => {
      if (this.expected.get(origin) === settled) {
        this.expected.delete(origin);
      }
    });
  }

  /** A session on `pin` that has not expired, signing in if there is none on its way. */
  async session(pin: Pin): Promise<Result<DeviceSession>> {
    await this.expected.get(pin.origin);
    const cached = this.sessions.get(pin.origin);
    if (cached && cached.expiresAt - EXPIRY_MARGIN_S > this.options.now()) {
      return success(cached);
    }
    return this.signIn(pin);
  }

  /**
   * Runs `call` on a session, signing in again once if the server rejected the token
   * (`401 unauthorized`): it expired early, or the server restarted with fresh sessions.
   */
  async run<T>(pin: Pin, call: (session: DeviceSession) => Promise<Result<T>>): Promise<Result<T>> {
    const session = await this.session(pin);
    if (!session.ok) {
      return session;
    }
    const result = await call(session.value);
    if (result.ok || result.reason !== 'unauthorized') {
      return result;
    }
    this.sessions.delete(pin.origin);
    const fresh = await this.signIn(pin);
    return fresh.ok ? call(fresh.value) : fresh;
  }

  /** A new session on `pin`, whatever is cached. */
  async signIn(pin: Pin): Promise<Result<DeviceSession>> {
    this.sessions.delete(pin.origin);
    const signedIn = await signIn(this.options.network, pin, this.options.sign);
    if (!signedIn.ok) {
      if (signedIn.reason === 'device_revoked') {
        await this.signedOut(pin.origin);
      }
      return signedIn;
    }
    return success(this.adopt(pin.origin, signedIn.value));
  }

  /**
   * Keeps a session this device just obtained on `origin`, such as the one the server
   * service signs in for the window, so that device calls do not sign in a second time:
   * servers limit sign-ins per address, and every sign-in here would spend that budget
   * twice.
   */
  adopt(origin: string, { server, session }: SignedIn): DeviceSession {
    const { token, expiresAt } = session;
    const { key: serverKey, devices, pairing, inbox, recovery } = server;
    const { role } = session.member;
    const kept = { token, expiresAt, serverKey, devices, pairing, inbox, recovery, role };
    this.sessions.set(origin, kept);
    return kept;
  }

  /** Forgets the session on `origin`, e.g. once the server is forgotten. */
  forget(origin: string): void {
    this.sessions.delete(origin);
  }

  /** Marks `origin` signed out in the registry, and says so. */
  async signedOut(origin: string): Promise<void> {
    this.sessions.delete(origin);
    try {
      await this.options.registry.patch(origin, { signedOut: true });
    } catch (error) {
      console.error('Could not save the server registry', error);
    }
    this.options.onRevoked(origin);
  }
}
