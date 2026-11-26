// Reactions: toggling the member's own, and the picker for adding one. The picker keeps
// to the limit of distinct emoji, and an existing reaction never adds one.

import type { Message } from '@partycast/protocol';
import { useMemo, useState } from 'react';

import type { ServerConnection } from '../../store/server-connection';
import { setReaction } from './message-api';
import { reacted } from './optimistic';
import type { Failure, OverlayModel } from './useOverlay';

export interface Reacting {
  /** The message whose reaction picker is open. */
  readonly picking: Message | undefined;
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
  return useMemo(
    () => ({
      picking,
      openPicker: setPicking,
      closePicker: () => setPicking(undefined),
      toggleReaction: (message: Message, emoji: string) => {
        const me = source.connection.getState().me?.id;
        if (me === undefined) {
          return;
        }
        const add = !reacted(message, emoji, me);
        const request = () => setReaction(source.connection.rest, message.id, emoji, add);
        overlay.run(message.id, { kind: 'react', emoji, add }, request, failed);
      },
    }),
    [picking, source, overlay, failed],
  );
}
