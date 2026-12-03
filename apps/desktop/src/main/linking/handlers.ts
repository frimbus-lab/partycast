// The linking API as the renderer calls it over IPC. The renderer is untrusted, so each
// argument is checked here; a malformed one is a typed outcome, never a call. Nothing
// these return carries a digit's answer, a code, a key or the bundle.

import { isOrigin } from '@partycast/identity';

import {
  type LinkingJoin,
  type LinkingStart,
  type LinkingState,
  type LinkServerStatus,
  MAX_LINKING_CODE_LENGTH,
} from '../../shared/device-linking';
import { MAX_LABEL_LENGTH } from '../../shared/linked-devices';
import type { LinkingService } from './service';

export interface LinkingHandlers {
  start(): Promise<LinkingStart>;
  join(code: unknown, label: unknown): Promise<LinkingJoin>;
  cancel(): void;
  state(): LinkingState | null;
  retry(origin: unknown): Promise<LinkServerStatus>;
  takeLink(): string | null;
}

export function linkingHandlers(
  service: Pick<LinkingService, 'start' | 'join' | 'cancel' | 'state' | 'retry'>,
  links: { take(): string | null },
): LinkingHandlers {
  return {
    start: () => logged(service.start(), 'start linking'),
    join: (code, label) => {
      if (!isText(code, MAX_LINKING_CODE_LENGTH)) {
        return Promise.resolve({ outcome: 'invalidCode' });
      }
      if (!isText(label, MAX_LABEL_LENGTH)) {
        return Promise.resolve({ outcome: 'invalidLabel' });
      }
      return logged(service.join(code, label), 'join a pairing');
    },
    cancel: () => service.cancel(),
    state: () => service.state(),
    retry: (origin) =>
      typeof origin === 'string' && isOrigin(origin)
        ? logged(service.retry(origin), 'retry a server')
        : Promise.resolve('failed'),
    takeLink: () => links.take(),
  };
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength;
}

/** Logs a failure the service did not foresee by its name only, then rejects. */
function logged<T>(work: Promise<T>, what: string): Promise<T> {
  return work.catch((error: unknown) => {
    console.error(`Could not ${what} (${error instanceof Error ? error.name : 'Error'})`);
    throw error;
  });
}
