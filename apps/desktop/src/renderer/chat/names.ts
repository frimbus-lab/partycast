// Who wrote a message, as the reader knows them now.

import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';

/** The author's current nickname, or a fallback for a former or unknown member. */
export function authorName(t: Translate, state: ServerState, authorId: number | undefined): string {
  const member = authorId === undefined ? undefined : state.members.get(authorId);
  return member?.nickname ?? t('chat.unknownMember');
}
