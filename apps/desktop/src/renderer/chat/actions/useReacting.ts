// Reactions: toggling the member's own, the quick reaction (the one added last, in one
// click), and the picker for adding one. The picker keeps to the limit of distinct emoji,
// and an existing reaction never adds one.

import type { Message } from '@partycast/protocol';
import { useMemo, useState, useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import type { ServerConnection } from '../../store/server-connection';
import { setReaction } from './message-api';
import { reacted } from './optimistic';
import type { Failure, OverlayModel } from './useOverlay';

export interface Reacting {
  /** The message whose reaction picker is open. */
  readonly picking: Message | undefined;
  /** The emoji the toolbar adds in one click: the one the member added last. */
  readonly quickReaction: string;
  openPicker(message: Message): void;
  closePicker(): void;
  /** Adds the member's `emoji` to `message` as shown, or removes it if they reacted with it. */
  toggleReaction(message: Message, emoji: string): void;
}

export interface ReactingSource {
  readonly connection: ServerConnection;
}

export function useReacting(
  source: ReactingSource,
  overlay: OverlayModel,
  failed: (failure: Failure) => void,
): Reacting {
  const [picking, setPicking] = useState<Message>();
  const { recentReaction } = useServices();
  const quickReaction = useSyncExternalStore(recentReaction.subscribe, recentReaction.get);
  return useMemo(
    () => ({
      picking,
      quickReaction,
      openPicker: setPicking,
      closePicker: () => setPicking(undefined),
      toggleReaction: (message: Message, emoji: string) => {
        const me = source.connection.getState().me?.id;
        if (me === undefined) {
          return;
        }
        const add = !reacted(message, emoji, me);
        // The quick reaction becomes this one once the server has accepted it.
        const request = () =>
          setReaction(source.connection.rest, message.id, emoji, add).then((result) => {
            if (result.ok && add) {
              recentReaction.used(emoji);
            }
            return result;
          });
        overlay.run(message.id, { kind: 'react', emoji, add }, request, failed);
      },
    }),
    [picking, quickReaction, recentReaction, source, overlay, failed],
  );
}
