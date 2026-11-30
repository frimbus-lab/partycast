// Who wrote a message, as the reader knows them now.

import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';

/** The author's current nickname, or a fallback for a former or unknown member. */
export function authorName(t: Translate, state: ServerState, authorId: number | undefined): string {
  return formerName(t, state, authorId, undefined);
}

/**
 * A member's current nickname, else the nickname the server kept for them after they
 * left (`former`), else the unknown-member placeholder.
 */
export function formerName(
  t: Translate,
  state: ServerState,
  id: number | undefined,
  former: string | undefined,
): string {
  const member = id === undefined ? undefined : state.members.get(id);
  return member?.nickname ?? former ?? t('chat.unknownMember');
}
