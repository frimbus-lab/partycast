// The recovery API as the renderer calls it over IPC. The renderer is untrusted, so every
// argument is checked here and every failure is a `Result`. No answer carries a code:
// links are named by handle, and only an admin's new link is copied, to the clipboard.

import { formatRecoveryLink, parseRecoveryLink } from '@partycast/identity';

import { MAX_LABEL_LENGTH } from '../../shared/linked-devices';
import { checkNickname } from '../../shared/nickname';
import type { Recovered, RecoveryPreview } from '../../shared/recovery';
import type { Result, ServerSummary } from '../../shared/servers';
import { MAX_LINK_LENGTH } from '../servers/invitation';
import { failure, success } from '../servers/result';
import type { RecoveryLinks } from './links';
import type { RecoveryService } from './service';

/** Longer handles are refused unread; `links.ts` makes 22 characters. */
const MAX_HANDLE_LENGTH = 64;

/** How long a copied recovery link may stay on the clipboard before it is cleared. */
export const CLIPBOARD_CLEAR_MS = 10 * 60_000;

export interface RecoveryHandlers {
  open(link: unknown): string | null;
  take(): string | null;
  inspect(handle: unknown): Promise<Result<RecoveryPreview>>;
  redeem(handle: unknown, label: unknown): Promise<Result<Recovered>>;
  discard(handle: unknown): void;
  copyLink(origin: unknown, link: unknown): Result<null>;
}

/** The system clipboard, in production Electron's, and a timer to clear it. */
export interface RecoveryClipboard {
  writeText(text: string): void;
  readText(): Promise<string>;
  clear(): void;
  later(run: () => void, ms: number): void;
}

export interface RecoveryHandlerPorts {
  readonly service: Pick<RecoveryService, 'inspect' | 'redeem'>;
  readonly links: Pick<RecoveryLinks, 'open' | 'take' | 'discard'>;
  /** The joined servers, whose pinned fingerprint a copied link must carry. */
  readonly servers: () => readonly ServerSummary[];
  readonly clipboard: RecoveryClipboard;
}

export function recoveryHandlers(ports: RecoveryHandlerPorts): RecoveryHandlers {
  const { service, links } = ports;
  return {
    open: (link) => (isText(link, MAX_LINK_LENGTH) ? links.open(link) : null),
    take: () => links.take(),
    inspect: (handle) =>
      isText(handle, MAX_HANDLE_LENGTH)
        ? settle(service.inspect(handle))
        : Promise.resolve(failure('invalid_link')),
    redeem: (handle, label) => redeem(service, handle, label),
    discard: (handle) => {
      if (isText(handle, MAX_HANDLE_LENGTH)) {
        links.discard(handle);
      }
    },
    copyLink: (origin, link) => copyLink(ports, origin, link),
  };
}

function redeem(
  service: RecoveryHandlerPorts['service'],
  handle: unknown,
  label: unknown,
): Promise<Result<Recovered>> {
  if (!isText(handle, MAX_HANDLE_LENGTH)) {
    return Promise.resolve(failure('invalid_link'));
  }
  if (!isText(label, MAX_LABEL_LENGTH)) {
    return Promise.resolve(failure('invalid_request'));
  }
  if (label.trim() === '') {
    return settle(service.redeem(handle, null));
  }
  const checked = checkNickname(label);
  return checked.ok
    ? settle(service.redeem(handle, checked.nickname))
    : Promise.resolve(failure('invalid_nickname'));
}

/**
 * Copies `link` if it is exactly a recovery link of the joined server `origin`, with the
 * fingerprint this device pinned, and clears the clipboard later if it still holds it.
 */
function copyLink(ports: RecoveryHandlerPorts, origin: unknown, link: unknown): Result<null> {
  const server = ports.servers().find((joined) => joined.origin === origin);
  const parsed = isText(link, MAX_LINK_LENGTH) ? parseRecoveryLink(link) : undefined;
  const exact =
    server !== undefined &&
    parsed !== undefined &&
    parsed.origin === server.origin &&
    parsed.fingerprint === server.fingerprint &&
    formatRecoveryLink(parsed) === link;
  if (!exact) {
    return failure('invalid_request');
  }
  const { clipboard } = ports;
  clipboard.writeText(link);
  const clearIfUnchanged = async () => {
    if ((await clipboard.readText()) === link) {
      clipboard.clear();
    }
  };
  clipboard.later(() => {
    clearIfUnchanged().catch(() => console.warn('Could not clear the copied recovery link'));
  }, CLIPBOARD_CLEAR_MS);
  return success(null);
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength;
}

/** The service never rejects by design; if it does, the renderer still gets a `Result`. */
function settle<T>(result: Promise<Result<T>>): Promise<Result<T>> {
  return result.catch((error: unknown) => {
    // The error's name only: nothing about a link reaches the log.
    console.error(`Recovery request failed (${error instanceof Error ? error.name : 'Error'})`);
    return failure('unexpected');
  });
}
