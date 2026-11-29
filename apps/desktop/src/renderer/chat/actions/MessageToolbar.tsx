// A message's actions: a small toolbar shown on hover or focus (WAI-ARIA toolbar: one tab
// stop, and Left and Right move between its buttons), and the same actions in its
// context menu. The first adds the member's latest reaction in one click; the picker,
// for any other, is the next.

import type { Message } from '@partycast/protocol';
import { type ReactNode, useRef, useState } from 'react';

import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { DeleteIcon, EditIcon, MoreIcon, ReactIcon, ReplyIcon } from '../../ui/icons';
import { type Choice, type MenuEntry, placementBelow } from '../../ui/Menu';
import { moveFocus } from '../../ui/roving';
import { Tooltip } from '../../ui/Tooltip';
import { useKeyDown } from '../../ui/useKeyDown';
import { overLimit } from '../reactions/emoji';
import { type ChatModel, useChatModel } from '../useChat';
import { reacted } from './optimistic';
import { canDelete, canEdit } from './permissions';

interface Action {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly danger?: boolean;
  run(choice: Choice): void;
}

/** The actions the member may take on `message`, in toolbar and menu order. */
export function messageActions(t: Translate, chat: ChatModel, message: Message): Action[] {
  const me = chat.state.me;
  const { actions, reply } = chat;
  const list: (Action | false)[] = [
    quickReaction(t, chat, message),
    {
      key: 'react',
      label: t('chat.react'),
      icon: <ReactIcon />,
      run: () => actions.openPicker(message),
    },
    { key: 'reply', label: t('chat.reply'), icon: <ReplyIcon />, run: () => reply.start(message) },
    canEdit(me, message) && {
      key: 'edit',
      label: t('chat.edit'),
      icon: <EditIcon />,
      run: () => actions.startEdit(message.id, 'message'),
    },
    canDelete(me, message) && {
      key: 'delete',
      label: t('chat.delete'),
      icon: <DeleteIcon />,
      danger: true,
      run: ({ shiftKey }) => actions.requestDelete(message, shiftKey),
    },
  ];
  return list.filter((action): action is Action => action !== false);
}

/**
 * Adds the quick reaction, or takes the member's own back; absent when the message has no
 * room for another emoji.
 */
function quickReaction(t: Translate, chat: ChatModel, message: Message): Action | false {
  const { quickReaction: emoji, toggleReaction } = chat.actions;
  const me = chat.state.me?.id;
  const mine = me !== undefined && reacted(message, emoji, me);
  if (!mine && overLimit(message, emoji)) {
    return false;
  }
  return {
    key: 'quick-react',
    label: t(mine ? 'chat.quickUnreact' : 'chat.quickReact', { emoji }),
    icon: (
      <span className="tool__emoji" aria-hidden="true">
        {emoji}
      </span>
    ),
    run: () => toggleReaction(message, emoji),
  };
}

/** The context menu's entries for `message`. */
export function messageMenuEntries(t: Translate, chat: ChatModel, message: Message): MenuEntry[] {
  return messageActions(t, chat, message).map((action) => ({
    kind: 'item',
    key: action.key,
    label: action.label,
    ...(action.danger ? { danger: true } : {}),
    select: (choice: Choice) => action.run(choice),
  }));
}

export function MessageToolbar({ message, active }: { message: Message; active: boolean }) {
  const { t } = useI18n();
  const chat = useChatModel();
  const ref = useToolbarKeys();
  const [stop, setStop] = useState(0);
  const more: Action = {
    key: 'more',
    label: t('chat.more'),
    icon: <MoreIcon />,
    run: () => {
      const opener = ref.current?.querySelector<HTMLElement>('[aria-haspopup]') ?? null;
      const at = opener ? placementBelow(opener) : { x: 0, y: 0 };
      chat.actions.openMenu({ target: { kind: 'message', message }, at, opener });
    },
  };
  const tools = [...messageActions(t, chat, message), more];
  return (
    <div ref={ref} role="toolbar" aria-label={t('chat.actions')} className="message__toolbar">
      {tools.map((action, index) => (
        <ToolButton
          key={action.key}
          action={action}
          tabbable={active && index === Math.min(stop, tools.length - 1)}
          focused={() => setStop(index)}
        />
      ))}
    </div>
  );
}

/** Left and Right move between the toolbar's buttons, coming around at the ends. */
function useToolbarKeys() {
  const ref = useRef<HTMLDivElement>(null);
  useKeyDown(ref, (event) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    if (moveFocus(event.key, buttons, { orientation: 'horizontal', wrap: true })) {
      event.preventDefault();
    }
  });
  return ref;
}

interface ToolButtonProps {
  readonly action: Action;
  /** The toolbar's one tab stop (WAI-ARIA toolbar): the last button focused in it. */
  readonly tabbable: boolean;
  readonly focused: () => void;
}

function ToolButton({ action, tabbable, focused }: ToolButtonProps) {
  return (
    <Tooltip content={action.label}>
      <button
        type="button"
        className={action.danger ? 'tool tool--danger' : 'tool'}
        aria-label={action.label}
        aria-haspopup={action.key === 'more' ? 'menu' : undefined}
        tabIndex={tabbable ? 0 : -1}
        onFocus={focused}
        onClick={(event) => action.run({ shiftKey: event.shiftKey })}
      >
        {action.icon}
      </button>
    </Tooltip>
  );
}
