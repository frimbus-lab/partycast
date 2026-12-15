// The linking API as the renderer calls it over IPC. The renderer is untrusted, so each
// argument is checked here; a malformed one is a typed outcome, never a call. Nothing
// these return carries a digit's answer, a code, a key or the bundle.

import type { HandlersOf } from '../../shared/bridge-contract';
import { type linkingContract, MAX_LINKING_CODE_LENGTH } from '../../shared/device-linking';
import { MAX_LABEL_LENGTH } from '../../shared/linked-devices';
import { isOriginText, isText } from '../ipc-args';
import type { LinkingService } from './service';

export type LinkingHandlers = ReturnType<typeof linkingHandlers>;

export function linkingHandlers(
  service: Pick<LinkingService, 'start' | 'join' | 'cancel' | 'state' | 'retry'>,
  links: { take(): string | null },
) {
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
      isOriginText(origin)
        ? logged(service.retry(origin), 'retry a server')
        : Promise.resolve('failed'),
    takeLink: () => links.take(),
  } satisfies HandlersOf<typeof linkingContract>;
}

/** Logs a failure the service did not foresee by its name only, then rejects. */
function logged<T>(work: Promise<T>, what: string): Promise<T> {
  return work.catch((error: unknown) => {
    console.error(`Could not ${what} (${error instanceof Error ? error.name : 'Error'})`);
    throw error;
  });
}
