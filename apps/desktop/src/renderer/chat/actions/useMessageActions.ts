// What the member does to the messages of one channel: edit their own, delete (their
// own, or anyone's as a moderator), react, and open a message's menu. The channel's chat
// (`channel-chat.ts`) makes each change, shown at once and undone with a notice if the
// server refuses it; this holds what is open meanwhile: the editor, the question before a
// deletion, the menu and the reaction picker.

import type { Message } from '@partycast/protocol';
import { useState, useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import type { MenuPlacement } from '../../ui/Menu';
import type { ActionNotice, ChannelChat, ChatSnapshot } from '../channel-chat';
import type { PendingMessage } from '../outbox';
import type { Overlay } from './optimistic';

/** Where an edit started, so focus goes back there when it ends. */
export type EditOrigin = 'composer' | 'message';

export interface Editing {
  readonly id: number;
  readonly from: EditOrigin;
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

export function useMessageActions(
  chat: ChannelChat,
  { overlay, notice }: Pick<ChatSnapshot, 'overlay' | 'notice'>,
  focus: FocusPort,
): MessageActions {
  const [menu, setMenu] = useState<OpenMenu>();
  return {
    ...useEditing(chat, focus),
    ...useDeleting(chat, focus),
    ...useReacting(chat),
    overlay,
    notice,
    menu,
    dismissNotice: chat.dismissNotice,
    openMenu: setMenu,
    closeMenu: () => setMenu(undefined),
  };
}

function useEditing(chat: ChannelChat, focus: FocusPort) {
  const [editing, setEditing] = useState<Editing>();
  const stopEdit = () => {
    setEditing(undefined);
    if (editing?.from === 'composer') {
      focus.composer();
    } else if (editing) {
      focus.message(editing.id);
    }
  };
  return {
    editing,
    startEdit: (id: number, from: EditOrigin) => setEditing({ id, from }),
    stopEdit,
    saveEdit: (message: Message, content: string) => {
      stopEdit();
      if (content !== message.content) {
        chat.edit(message, content);
      }
    },
  };
}

function useDeleting(chat: ChannelChat, focus: FocusPort) {
  const [confirming, setConfirming] = useState<Message>();
  const remove = (message: Message) => {
    focus.message(message.id, true);
    chat.remove(message);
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
}

/**
 * Reactions: toggling the member's own, the quick reaction (the one added last, in one
 * click), and the picker for adding one.
 */
function useReacting(chat: ChannelChat): Reacting {
  const [picking, setPicking] = useState<Message>();
  const { recentReaction } = useServices();
  const quickReaction = useSyncExternalStore(recentReaction.subscribe, recentReaction.get);
  return {
    picking,
    quickReaction,
    openPicker: setPicking,
    closePicker: () => setPicking(undefined),
    toggleReaction: chat.react,
  };
}
