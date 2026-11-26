// What the member does to the messages of one channel: edit their own, delete (their
// own, or anyone's as a moderator), and open a message's menu. Each change shows at once
// through the overlay and is undone, with a notice, if the server refuses it.

import type { Message } from '@partycast/protocol';
import { useCallback, useMemo, useState } from 'react';

import type { Clock } from '../../connection/ports';
import type { ServerConnection } from '../../store/server-connection';
import type { MenuPlacement } from '../../ui/Menu';
import type { PendingMessage } from '../outbox';
import { deleteMessage, editMessage } from './message-api';
import type { Overlay } from './optimistic';
import { type Failure, type OverlayModel, useOverlay } from './useOverlay';
import { type Reacting, useReacting } from './useReacting';

/** Where an edit started, so focus goes back there when it ends. */
export type EditOrigin = 'composer' | 'message';

export interface Editing {
  readonly id: number;
  readonly from: EditOrigin;
}

export type ActionKind = 'edit' | 'delete' | 'react';

/** A change the server refused, shown until dismissed or replaced. */
export interface ActionNotice {
  readonly action: ActionKind;
  readonly failure: Failure;
}

export type MenuTarget =
  | { readonly kind: 'message'; readonly message: Message }
  | { readonly kind: 'pending'; readonly pending: PendingMessage };

export interface OpenMenu {
  readonly target: MenuTarget;
  readonly at: MenuPlacement;
  /** Where focus returns when the menu closes from the keyboard or by a choice. */
  readonly opener: HTMLElement | null;
}

/** Moves focus for the actions: back to the composer, or to a message's row. */
export interface FocusPort {
  composer(): void;
  /** The row of message `id`; with `neighbour`, the row after it (or before), as it leaves. */
  message(id: number, neighbour?: boolean): void;
}

export interface MessageActions extends Reacting {
  readonly overlay: Overlay;
  readonly editing: Editing | undefined;
  readonly confirming: Message | undefined;
  readonly notice: ActionNotice | undefined;
  readonly menu: OpenMenu | undefined;
  startEdit(id: number, from: EditOrigin): void;
  stopEdit(): void;
  saveEdit(message: Message, content: string): void;
  /** Deletes after a confirmation, or at once with `skipConfirm` (Shift+click). */
  requestDelete(message: Message, skipConfirm: boolean): void;
  confirmDelete(): void;
  cancelDelete(): void;
  dismissNotice(): void;
  openMenu(menu: OpenMenu): void;
  closeMenu(): void;
}

export interface ActionSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  readonly clock: Clock;
  readonly focus: FocusPort;
}

export function useMessageActions(source: ActionSource): MessageActions {
  const overlay = useOverlay(source);
  const [notice, setNotice] = useState<ActionNotice>();
  const [menu, setMenu] = useState<OpenMenu>();
  const editing = useEditing(source, overlay, setNotice);
  const deleting = useDeleting(source, overlay, setNotice);
  const reactionFailed = useCallback(
    (failure: Failure) => setNotice({ action: 'react', failure }),
    [],
  );
  const reacting = useReacting(source, overlay, reactionFailed);
  return useMemo(
    () => ({
      ...editing,
      ...deleting,
      ...reacting,
      overlay: overlay.overlay,
      notice,
      menu,
      dismissNotice: () => setNotice(undefined),
      openMenu: setMenu,
      closeMenu: () => setMenu(undefined),
    }),
    [editing, deleting, reacting, overlay.overlay, notice, menu],
  );
}

type SetNotice = (notice: ActionNotice | undefined) => void;

function useEditing(source: ActionSource, overlay: OverlayModel, setNotice: SetNotice) {
  const [editing, setEditing] = useState<Editing>();
  return useMemo(() => {
    const stopEdit = () => {
      setEditing(undefined);
      if (editing?.from === 'composer') {
        source.focus.composer();
      } else if (editing) {
        source.focus.message(editing.id);
      }
    };
    return {
      editing,
      startEdit: (id: number, from: EditOrigin) => setEditing({ id, from }),
      stopEdit,
      saveEdit: (message: Message, content: string) => {
        stopEdit();
        if (content === message.content) {
          return;
        }
        const request = () => editMessage(source.connection.rest, message.id, content);
        const failed = (failure: Failure) => setNotice({ action: 'edit', failure });
        overlay.run(message.id, { kind: 'edit', content }, request, failed);
      },
    };
  }, [editing, source, overlay, setNotice]);
}

function useDeleting(source: ActionSource, overlay: OverlayModel, setNotice: SetNotice) {
  const [confirming, setConfirming] = useState<Message>();
  return useMemo(() => {
    const remove = (message: Message) => {
      source.focus.message(message.id, true);
      const request = () => deleteMessage(source.connection.rest, message.id);
      const failed = (failure: Failure) => setNotice({ action: 'delete', failure });
      overlay.run(message.id, { kind: 'delete' }, request, failed);
    };
    return {
      confirming,
      requestDelete: (message: Message, skipConfirm: boolean) =>
        skipConfirm ? remove(message) : setConfirming(message),
      confirmDelete: () => {
        setConfirming(undefined);
        if (confirming) {
          remove(confirming);
        }
      },
      cancelDelete: () => setConfirming(undefined),
    };
  }, [confirming, source, overlay, setNotice]);
}
