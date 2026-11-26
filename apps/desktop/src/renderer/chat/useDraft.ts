// One channel's draft (`drafts.ts`) for the composer and the reply bar, read from the
// store and saved on every change, so it is there when the channel opens again, and a
// refused message that comes back to it shows at once.

import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import type { Draft } from './drafts';

export interface DraftModel {
  readonly current: Draft;
  update(change: (draft: Draft) => Draft): void;
  /** Puts a refused draft back unless another was started; works after the view closes. */
  restore(draft: Draft): boolean;
}

export function useDraft(origin: string, channelId: number): DraftModel {
  const { drafts } = useServices();
  const current = useSyncExternalStore(drafts.subscribe, () => drafts.get(origin, channelId));
  const update = useCallback(
    (change: (draft: Draft) => Draft) =>
      drafts.save(origin, channelId, change(drafts.get(origin, channelId))),
    [drafts, origin, channelId],
  );
  return useMemo(
    () => ({
      current,
      update,
      restore: (draft: Draft) => drafts.restore(origin, channelId, draft),
    }),
    [current, update, drafts, origin, channelId],
  );
}
