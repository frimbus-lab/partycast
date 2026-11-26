// Mark-read follows what the reader sees: while the window has focus, the channel is
// marked read up to the newest message that has reached the viewport, throttled
// (`read-marker.ts`). Opening at the first unread message marks only what is on screen.
// The server answers with `readStateUpdated`, which updates the channel's badges.

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import type { Clock } from '../connection/ports';
import type { ServerConnection } from '../store/server-connection';
import { markRead } from './api';
import { ReadMarker } from './read-marker';

export interface MarkReadSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  readonly clock: Clock;
}

export interface MarkReadState {
  /** The newest message that has reached the viewport, if any. */
  readonly newestVisible: number | undefined;
  /** The member's read position now, from the store. */
  readonly lastReadId: number;
}

export function useMarkRead(source: MarkReadSource, state: MarkReadState): void {
  const active = useWindowActive();
  const marker = useMemo(
    () =>
      new ReadMarker(source.clock, (messageId) => {
        markRead(source.connection.rest, source.channelId, messageId).then(
          (result) => {
            if (!result.ok) {
              console.warn('Could not mark the channel read', result.reason);
            }
          },
          (error: unknown) => console.error('Could not mark the channel read', error),
        );
      }),
    [source],
  );
  useEffect(() => () => marker.stop(), [marker]);
  const { newestVisible, lastReadId } = state;
  useEffect(() => {
    if (active && newestVisible !== undefined && newestVisible > lastReadId) {
      marker.mark(newestVisible);
    }
  }, [active, newestVisible, lastReadId, marker]);
}

/** Whether the window is visible and focused, so the reader can actually see the chat. */
export function useWindowActive(): boolean {
  return useSyncExternalStore(subscribeToWindow, isWindowActive);
}

export function isWindowActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

function subscribeToWindow(listener: () => void): () => void {
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}
