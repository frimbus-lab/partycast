// Fakes of the page's two interfaces, the token endpoint and the stream, which tests answer
// step by step, and test data for the token endpoint's answers.

import { build } from '@partycast/testing';
import { vi } from 'vitest';

import type {
  ConnectOptions,
  ConnectStream,
  StreamEvent,
  StreamSession,
  StreamTarget,
} from '../stream';
import type { TokenApi, TokenFailure, TokenResult, WatchGrant } from '../token-api';

/** A promise and the functions that settle it. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/**
 * The body of a successful watch-token answer. The endpoint is not in the OpenAPI document
 * yet, so its fields come from the schemas they repeat: a voice token's, a member's
 * nickname and the server's name.
 */
export function tokenBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const { token, expiresAt, identity } = build('VoiceToken');
  const nickname = build('Member').nickname;
  const serverName = build('Discovery').server.name;
  return { token, expiresAt, identity, nickname, serverName, ...overrides };
}

/** A grant, as the token endpoint's adapter makes one. */
export function grant(overrides: Partial<WatchGrant> = {}): WatchGrant {
  const body = tokenBody();
  return {
    token: String(body.token),
    url: 'https://amigos.example.com',
    nickname: String(body.nickname),
    serverName: String(body.serverName),
    ...overrides,
  };
}

/** A token endpoint whose answers the test gives, one request at a time. */
export class FakeApi implements TokenApi {
  readonly requests: { code: string; name: string; answer: (result: TokenResult) => void }[] = [];

  request(code: string, name: string): Promise<TokenResult> {
    const { promise, resolve } = deferred<TokenResult>();
    this.requests.push({ code, name, answer: resolve });
    return promise;
  }

  /** Answers the latest request with `grant`. */
  grant(value: WatchGrant = grant()): WatchGrant {
    this.latest().answer({ ok: true, grant: value });
    return value;
  }

  /** Answers the latest request with `failure`. */
  fail(failure: TokenFailure): void {
    this.latest().answer({ ok: false, failure });
  }

  latest() {
    const request = this.requests.at(-1);
    if (!request) {
      throw new Error('no token request was made');
    }
    return request;
  }
}

/** A session that records what the page asks of it. */
export class FakeSession implements StreamSession {
  readonly setVolume = vi.fn<(volume: number) => void>();
  readonly startSound = vi.fn(() => Promise.resolve());
  readonly disconnect = vi.fn(() => Promise.resolve());

  constructor(readonly options: ConnectOptions) {}

  emit(event: StreamEvent): void {
    this.options.onEvent(event);
  }
}

/** The stream: each connection waits until the test lets it in or fails it. */
export class FakeStream {
  readonly attempts: {
    options: ConnectOptions;
    session: FakeSession;
    join: () => FakeSession;
    fail: () => void;
  }[] = [];

  readonly connect: ConnectStream = (options) => {
    const { promise, resolve, reject } = deferred<StreamSession>();
    const session = new FakeSession(options);
    this.attempts.push({
      options,
      session,
      join: () => {
        resolve(session);
        return session;
      },
      fail: () => reject(new Error('LiveKit cannot be reached')),
    });
    return promise;
  };

  latest() {
    const attempt = this.attempts.at(-1);
    if (!attempt) {
      throw new Error('no connection was attempted');
    }
    return attempt;
  }
}

/** A stream target; the fakes never play it. */
export function target(): StreamTarget {
  return { video: document.createElement('video'), audio: {} as AudioContext };
}
