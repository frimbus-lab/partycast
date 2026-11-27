// The `@` suggestions above a message field: a listbox whose active option follows the
// arrow keys. Options are chosen with the pointer without taking focus from the field.

import type { Member } from '@partycast/protocol';
import type { ChangeEvent, SyntheticEvent } from 'react';

import { useI18n } from '../../i18n/context';
import { Avatar } from '../../shell/Avatar';
import { presenceOf } from '../../store/server-state';
import { useChatModel } from '../useChat';
import type { MentionModel } from './useMentions';

export function MentionList({ model }: { model: MentionModel }) {
  const { t } = useI18n();
  const { state } = useChatModel();
  const count = model.suggestions.length;
  const shared = sharedNicknames(state.members.values());
  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {count > 0 ? t('chat.suggestions', { count }) : ''}
      </p>
      {count > 0 ? (
        <div
          id={model.listId}
          role="listbox"
          aria-label={t('chat.suggestionsLabel')}
          className="mentions"
        >
          {model.suggestions.map((member, index) => (
            <MentionOption
              key={member.id}
              member={member}
              option={{ index, model, shared: shared.has(member.nickname) }}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

interface OptionPlace {
  readonly index: number;
  readonly model: MentionModel;
  /** Another member has this nickname too: the id tells them apart. */
  readonly shared: boolean;
}

function MentionOption({ member, option }: { member: Member; option: OptionPlace }) {
  const { state } = useChatModel();
  const { index, model, shared } = option;
  return (
    <div
      tabIndex={-1}
      id={model.optionId(index)}
      role="option"
      aria-selected={index === model.active}
      aria-label={shared ? `${member.nickname}, #${member.id}` : undefined}
      className="mentions__option"
      onMouseDown={(event) => {
        event.preventDefault();
        model.choose(member);
      }}
    >
      <Avatar
        name={member.nickname}
        presence={presenceOf(state, member.id)}
        picture={member.avatar}
      />
      <span className="mentions__name">{member.nickname}</span>
      {shared ? <span className="mentions__hint">#{member.id}</span> : null}
    </div>
  );
}

/**
 * Nicknames more than one member has: their suggestions add the member's id, the one
 * thing that tells them apart, so the member mentions the person they mean.
 */
function sharedNicknames(members: Iterable<Member>): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { nickname } of members) {
    (seen.has(nickname) ? shared : seen).add(nickname);
  }
  return shared;
}

/**
 * The field's side of the pattern: what it controls, which option is active, and the
 * text and caret it reports as the member types and moves.
 */
export function mentionField(model: MentionModel) {
  const open = model.suggestions.length > 0;
  return {
    'aria-autocomplete': 'list' as const,
    'aria-controls': open ? model.listId : undefined,
    'aria-activedescendant': open ? model.optionId(model.active) : undefined,
    onChange: ({ target }: ChangeEvent<HTMLTextAreaElement>) =>
      model.edited(target.value, target.selectionStart),
    onSelect: ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>) =>
      model.moved(currentTarget.selectionStart),
  };
}
