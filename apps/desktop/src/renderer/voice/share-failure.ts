// Why a share did not start, told honestly (roadmap Principle 5, ADR 0036): from what
// starting it threw, and what the voice session knew then.

import type { ShareFailure } from '../../shared/share-progress';

/** What the voice panel can say about a share: a failure, or that it never reported in time. */
export type ShareProblem = ShareFailure | 'timeout';

/**
 * The failure a start threw: the capture's own errors (`getDisplayMedia()` rejects with a
 * `DOMException`, which LiveKit passes on) are the system refusing it, or the source
 * having gone; anything else came from publishing. A share the server stopped allowing
 * meanwhile hit the four-share cap (voice.md §5).
 */
export function shareFailure(error: unknown, stillAllowed: boolean): ShareFailure {
  if (!stillAllowed) {
    return 'full';
  }
  if (!(error instanceof DOMException)) {
    return 'publish';
  }
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'NotReadableError':
    case 'AbortError':
    case 'InvalidStateError':
      return 'sourceGone';
    default:
      return 'publish';
  }
}
