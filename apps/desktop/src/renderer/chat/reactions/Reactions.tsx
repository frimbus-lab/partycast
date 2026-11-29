// A message's reactions: each emoji with its count, as a toggle button that is pressed
// when the reader reacted with it, and a button that opens the picker. Like the toolbar,
// only the active message's buttons take Tab.

import type { Message, Reaction } from '@partycast/protocol';

import { useI18n } from '../../i18n/context';
import { ReactIcon } from '../../ui/icons';
import { Tooltip } from '../../ui/Tooltip';
import { useChatModel } from '../useChat';

export function Reactions({ message, active }: { message: Message; active: boolean }) {
  const { t } = useI18n();
  const { actions } = useChatModel();
  const reactions = message.reactions.filter((reaction) => reaction.memberIds.length > 0);
  if (reactions.length === 0) {
    return null;
  }
  const tabIndex = active ? 0 : -1;
  return (
    <ul className="reactions">
      {reactions.map((reaction) => (
        <li key={reaction.emoji}>
          <ReactionButton reaction={reaction} message={message} tabIndex={tabIndex} />
        </li>
      ))}
      <li>
        <Tooltip content={t('chat.react')}>
          <button
            type="button"
            className="reaction reaction--add"
            aria-label={t('chat.react')}
            tabIndex={tabIndex}
            onClick={() => actions.openPicker(message)}
          >
            <ReactIcon />
          </button>
        </Tooltip>
      </li>
    </ul>
  );
}

interface ReactionButtonProps {
  readonly reaction: Reaction;
  readonly message: Message;
  readonly tabIndex: number;
}

/** One emoji with its count, pressed when the reader reacted with it. */
function ReactionButton({
  reaction: { emoji, memberIds },
  message,
  tabIndex,
}: ReactionButtonProps) {
  const { t } = useI18n();
  const { state, actions } = useChatModel();
  const me = state.me?.id;
  const mine = me !== undefined && memberIds.includes(me);
  const count = memberIds.length;
  return (
    <button
      type="button"
      className={mine ? 'reaction reaction--mine' : 'reaction'}
      aria-pressed={mine}
      aria-label={t(mine ? 'chat.reactionMine' : 'chat.reaction', { count, emoji })}
      tabIndex={tabIndex}
      onClick={() => actions.toggleReaction(message, emoji)}
    >
      <span className="reaction__emoji" aria-hidden="true">
        {emoji}
      </span>
      <span className="reaction__count" aria-hidden="true">
        {count}
      </span>
    </button>
  );
}
