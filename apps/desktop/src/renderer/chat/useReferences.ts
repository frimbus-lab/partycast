// The messages that replies point to, for their previews. A loaded one comes from the
// timeline; any other is fetched once (`around` with a page of one) and kept, and a
// deleted one is remembered as deleted (`not_found`, or `messageDeleted` live).

import type { Message } from '@partycast/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ServerConnection } from '../store/server-connection';
import { fetchMessage } from './api';
import { liveEvent } from './live';
import { findMessage, type Timeline } from './timeline';

export type Reference =
  | { readonly kind: 'message'; readonly message: Message }
  | { readonly kind: 'deleted' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' };

type Known = ReadonlyMap<number, Reference>;

export function useReferences(
  connection: ServerConnection,
  channelId: number,
  timeline: Timeline,
): (id: number) => Reference {
  const [known, setKnown] = useState<Known>(new Map());
  const requested = useRef(new Set<number>());
  const remember = useCallback((id: number, reference: Reference) => {
    setKnown((now) => new Map(now).set(id, reference));
  }, []);
  useEffect(() => {
    for (const id of missingReferences(timeline, requested.current)) {
      requested.current.add(id);
      fetchMessage(connection.rest, channelId, id).then(
        (result) => remember(id, outcome(result)),
        () => remember(id, { kind: 'unavailable' }),
      );
    }
  }, [connection, channelId, timeline, remember]);
  useLiveReferences(connection, channelId, { remember, setKnown, requested });
  return useCallback(
    (id) => {
      const loaded = findMessage(timeline, id);
      return loaded ? { kind: 'message', message: loaded } : (known.get(id) ?? { kind: 'loading' });
    },
    [timeline, known],
  );
}

/** Ids that loaded messages reply to, which are neither loaded nor requested yet. */
export function missingReferences(timeline: Timeline, requested: ReadonlySet<number>): number[] {
  const ids = new Set<number>();
  for (const message of timeline.messages) {
    const id = message.replyTo;
    if (id !== undefined && !requested.has(id) && !findMessage(timeline, id)) {
      ids.add(id);
    }
  }
  return [...ids];
}

function outcome(result: Awaited<ReturnType<typeof fetchMessage>>): Reference {
  if (result.ok) {
    return { kind: 'message', message: result.value };
  }
  return result.reason === 'not_found' ? { kind: 'deleted' } : { kind: 'unavailable' };
}

interface ReferenceStore {
  readonly remember: (id: number, reference: Reference) => void;
  readonly setKnown: (known: Known) => void;
  readonly requested: { current: Set<number> };
}

/** Deletions and edits as they happen; a resync forgets everything. */
function useLiveReferences(connection: ServerConnection, channelId: number, store: ReferenceStore) {
  const { remember, setKnown, requested } = store;
  useEffect(() => {
    const stopFrames = connection.onFrame((frame) => {
      const event = liveEvent(frame, channelId);
      if (event?.kind === 'deleted') {
        remember(event.id, { kind: 'deleted' });
      } else if (event?.kind === 'updated' && requested.current.has(event.message.id)) {
        remember(event.message.id, { kind: 'message', message: event.message });
      }
    });
    const stopResync = connection.onResync(() => {
      requested.current = new Set();
      setKnown(new Map());
    });
    return () => {
      stopFrames();
      stopResync();
    };
  }, [connection, channelId, remember, setKnown, requested]);
}
