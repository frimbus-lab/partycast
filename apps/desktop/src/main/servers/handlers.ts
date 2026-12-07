// The server API as the renderer calls it over IPC. The renderer is untrusted, so every
// argument is checked here, and every failure comes back as a `Result`, never a throw.

import { isOrigin } from '@partycast/identity';

import type {
  AddressPreview,
  InvitationPreview,
  Result,
  ServerProbe,
  ServerSession,
  ServerSummary,
} from '../../shared/servers';
import { MAX_ADDRESS_LENGTH } from './address';
import { isPinnedInvitationLink, MAX_LINK_LENGTH } from './invitation';
import type { InvitationInbox } from './invitation-inbox';
import { failure } from './result';
import type { ServerService } from './service';

/** Longer nicknames are refused unread; the server allows 32 characters. */
const MAX_NICKNAME_LENGTH = 256;
/** Longer passwords are refused unread; the server refuses over 1024 characters unread. */
const MAX_PASSWORD_LENGTH = 1024;
/** A fingerprint is 61 characters; a little room for what a person pastes around it. */
const MAX_FINGERPRINT_LENGTH = 128;

export interface ServerHandlers {
  list(): readonly ServerSummary[];
  inspect(link: unknown): Promise<Result<InvitationPreview>>;
  join(link: unknown, nickname: unknown): Promise<Result<ServerSession>>;
  reach(address: unknown, fingerprint: unknown): Promise<Result<AddressPreview>>;
  joinByAddress(
    origin: unknown,
    nickname: unknown,
    password: unknown,
  ): Promise<Result<ServerSession>>;
  signIn(origin: unknown): Promise<Result<ServerSession>>;
  probe(origin: unknown): Promise<Result<ServerProbe>>;
  forget(origin: unknown): Promise<Result<null>>;
  leave(origin: unknown): Promise<Result<null>>;
  takeInvitation(): string | null;
  /** Copies `link`, but only if it is an invitation link of the joined server `origin`. */
  copyInvitationLink(origin: unknown, link: unknown): Result<null>;
  /** Copies `link`, but only if it is a watch link of the joined server `origin`. */
  copyWatchLink(origin: unknown, link: unknown): Result<null>;
}

/** Where copied text goes: the system clipboard, in production Electron's. */
export interface Clipboard {
  writeText(text: string): void;
}

export function serverHandlers(
  service: ServerService,
  inbox: InvitationInbox,
  clipboard: Clipboard,
): ServerHandlers {
  return {
    list: () => service.list(),
    inspect: (link) =>
      isText(link, MAX_LINK_LENGTH) ? settle(service.inspect(link)) : invalidRequest(),
    join: (link, nickname) =>
      isText(link, MAX_LINK_LENGTH) && isText(nickname, MAX_NICKNAME_LENGTH)
        ? settle(service.join(link, nickname))
        : invalidRequest(),
    ...addressHandlers(service),
    signIn: (origin) => (isOriginText(origin) ? settle(service.signIn(origin)) : invalidRequest()),
    probe: (origin) => (isOriginText(origin) ? settle(service.probe(origin)) : invalidRequest()),
    forget: (origin) => (isOriginText(origin) ? settle(service.forget(origin)) : invalidRequest()),
    leave: (origin) => (isOriginText(origin) ? settle(service.leave(origin)) : invalidRequest()),
    takeInvitation: () => inbox.take(),
    copyInvitationLink: (origin, link) => {
      const server = service.list().find((joined) => joined.origin === origin);
      if (!server || !isText(link, MAX_LINK_LENGTH) || !isPinnedInvitationLink(server, link)) {
        return failure('invalid_request');
      }
      clipboard.writeText(link);
      return { ok: true, value: null };
    },
    copyWatchLink: (origin, link) => {
      const joined = service.list().some((server) => server.origin === origin);
      if (!joined || typeof origin !== 'string' || !isWatchLink(origin, link)) {
        return failure('invalid_request');
      }
      clipboard.writeText(link);
      return { ok: true, value: null };
    },
  };
}

/** `<origin>/watch#<code>`, the code 26 characters of lowercase base32 (voice.md §8). */
function isWatchLink(origin: string, link: unknown): link is string {
  const prefix = `${origin}/watch#`;
  return (
    typeof link === 'string' &&
    link.startsWith(prefix) &&
    /^[a-z2-7]{26}$/.test(link.slice(prefix.length))
  );
}

/** Reaching a server by its address, and joining it with the password or a request. */
function addressHandlers(service: ServerService): Pick<ServerHandlers, 'reach' | 'joinByAddress'> {
  return {
    reach: (address, fingerprint) =>
      isText(address, MAX_ADDRESS_LENGTH) && isText(fingerprint, MAX_FINGERPRINT_LENGTH)
        ? settle(service.reach(address, fingerprint))
        : invalidRequest(),
    joinByAddress: (origin, nickname, password) =>
      isOriginText(origin) &&
      isText(nickname, MAX_NICKNAME_LENGTH) &&
      (password === null || isText(password, MAX_PASSWORD_LENGTH))
        ? settle(service.joinByAddress(origin, nickname, password))
        : invalidRequest(),
  };
}

function isOriginText(value: unknown): value is string {
  return typeof value === 'string' && isOrigin(value);
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength;
}

function invalidRequest(): Promise<Result<never>> {
  return Promise.resolve(failure('invalid_request'));
}

/** The service never rejects by design; if it does, the renderer still gets a `Result`. */
function settle<T>(result: Promise<Result<T>>): Promise<Result<T>> {
  return result.catch((error: unknown) => {
    console.error('Server request failed', error);
    return failure('unexpected');
  });
}
