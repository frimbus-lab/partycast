// Constructors for `Result`, the shape every server call returns over IPC.

import type { ServerFailure } from '../../shared/servers';

export const success = <T>(value: T) => ({ ok: true, value }) as const;

/** A failure with no detail; `incompatible` carries its own and is built in place. */
export const failure = (reason: Exclude<ServerFailure['reason'], 'incompatible'>) =>
  ({ ok: false, reason }) as const;
