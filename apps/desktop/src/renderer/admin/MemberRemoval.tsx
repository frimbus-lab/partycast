// Kicking and banning one member from the members tab (chat.md §9), for moderators and
// above on a member ranked below them. Each action asks first, inside the member's row,
// with Cancel focused: the settings are already a dialog, and a second one on top would
// hide whom the question is about. Once the server has removed the member, its
// `memberRemoved` event takes the row away, and focus returns to the selected tab.

import type { Member } from '@partycast/protocol';
import { Ban, UserMinus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Icon } from '../ui/Icon';
import { banMember, kickMember } from './api';
import { FailureNote } from './Feedback';
import { canRemove } from './roles';
import type { AdminServer } from './server';
import { useRequest } from './useRequest';

export type Removal = 'kick' | 'ban';

export interface MemberRemovalProps {
  readonly server: AdminServer;
  readonly member: Member;
}

/** Kick and Ban for `member`, and the question each asks first. */
export function MemberRemoval({ server, member }: MemberRemovalProps) {
  const [asking, setAsking] = useState<Removal>();
  if (!canRemove(server.state.me, member)) {
    return null;
  }
  return asking ? (
    <RemovalQuestion
      server={server}
      member={member}
      removal={asking}
      cancel={() => setAsking(undefined)}
    />
  ) : (
    <RemovalButtons member={member} ask={setAsking} />
  );
}

function RemovalButtons({ member, ask }: { member: Member; ask(removal: Removal): void }) {
  const { t } = useI18n();
  const { nickname: name } = member;
  return (
    <span className="admin-list__actions">
      <button
        type="button"
        className="button button--small button--quiet"
        aria-label={t('admin.members.kickLabel', { name })}
        onClick={() => ask('kick')}
      >
        <Icon icon={UserMinus} size="sm" />
        {t('admin.members.kick')}
      </button>
      <button
        type="button"
        className="button button--small button--danger"
        aria-label={t('admin.members.banLabel', { name })}
        onClick={() => ask('ban')}
      >
        <Icon icon={Ban} size="sm" />
        {t('admin.members.ban')}
      </button>
    </span>
  );
}

export const WORDS = {
  kick: [
    'admin.members.kickTitle',
    'admin.members.kickBody',
    'admin.members.kick',
    'admin.members.kicking',
  ],
  ban: [
    'admin.members.banTitle',
    'admin.members.banBody',
    'admin.members.ban',
    'admin.members.banning',
  ],
} as const;

interface QuestionProps extends MemberRemovalProps {
  readonly removal: Removal;
  cancel(): void;
}

/** "Kick Ana?" with what it means, Cancel first, and the refusal if the server says no. */
function RemovalQuestion({ server, member, removal, cancel }: QuestionProps) {
  const { t } = useI18n();
  const id = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  // The question replaces the button that asked it, so focus moves to its safe answer.
  useEffect(() => cancelButton.current?.focus(), []);
  const request = useRemoval({ server, member, removal }, focusSelectedTab);
  const name = member.nickname;
  const [title, body, act, acting] = WORDS[removal];
  return (
    <section className="admin-list__question" aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className="admin-list__question-title">
        {t(title, { name })}
      </p>
      <p className="field-hint">{t(body, { name })}</p>
      <FailureNote text={request.refused} />
      <div className="button-row">
        <button
          type="button"
          className="button button--small button--quiet"
          ref={cancelButton}
          onClick={cancel}
        >
          {t('admin.cancel')}
        </button>
        <button
          type="button"
          className="button button--small button--danger"
          disabled={request.pending}
          onClick={request.confirm}
        >
          {t(request.pending ? acting : act)}
        </button>
      </div>
    </section>
  );
}

/** Sends the removal; `done` runs once the server has removed the member. */
export function useRemoval(
  { server, member, removal }: MemberRemovalProps & { removal: Removal },
  done: () => void,
) {
  const { t } = useI18n();
  const request = useRequest();
  const { rest } = server.connection;
  const send = () =>
    removal === 'kick' ? kickMember(rest, member.id) : banMember(rest, member.id);
  const confirm = () => request.run<unknown>(send, done);
  const refused =
    request.failure &&
    t('admin.members.removeFailed', {
      name: member.nickname,
      reason: failureMessage(t, request.failure),
    });
  return { confirm, refused, pending: request.pending };
}

function focusSelectedTab(): void {
  document.querySelector<HTMLElement>('.settings [role="tab"][aria-selected="true"]')?.focus();
}
