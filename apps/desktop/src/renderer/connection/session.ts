// The session token for one server. The main process signs in and hands the renderer a
// bearer token; this keeps the current one and asks for a new one when it expires or
// the server rejects it. Concurrent refreshes share one sign-in. Tokens are never logged.

import type { ServerFailure, ServerSession } from '../../shared/servers';
import { settle } from '../app/settle';
import type { Clock, SignIn } from './ports';

/** Sign in again this long before the token's stated expiry. */
const EXPIRY_MARGIN_MS = 60_000;

export interface Token {
  readonly token: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

export type TokenResult =
  | { readonly ok: true; readonly token: string }
  | ({ readonly ok: false } & ServerFailure);

export class SessionKeeper {
  private current: Token | undefined;
  private refreshing: Promise<TokenResult> | undefined;

  constructor(
    private readonly origin: string,
    private readonly signIn: SignIn,
    private readonly clock: Clock,
    initial?: Token,
    /** Hears each new session, with what the server offers now. */
    private readonly onSignIn: (session: ServerSession) => void = () => undefined,
  ) {
    this.current = initial;
  }

  /** A token that has not expired, signing in if there is none. */
  token(): Promise<TokenResult> {
    const current = this.current;
    if (current && current.expiresAt * 1000 - EXPIRY_MARGIN_MS > this.clock.now()) {
      return Promise.resolve({ ok: true, token: current.token });
    }
    return this.refresh(current?.token);
  }

  /**
   * A new token, after the server rejected `rejected`. A request that used an older
   * token may fail after another one already refreshed; it gets the newer token,
   * which is never discarded on its account.
   */
  refresh(rejected: string | undefined): Promise<TokenResult> {
    const current = this.current;
    if (current && current.token !== rejected) {
      return Promise.resolve({ ok: true, token: current.token });
    }
    this.current = undefined;
    this.refreshing ??= this.signInOnce().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async signInOnce(): Promise<TokenResult> {
    const result = await settle(this.signIn(this.origin), 'sign in over the bridge');
    if (!result.ok) {
      return result;
    }
    const { token, expiresAt } = result.value;
    this.current = { token, expiresAt };
    this.onSignIn(result.value);
    return { ok: true, token };
  }
}
