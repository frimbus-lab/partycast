// What the member may do to a message, so the views offer only allowed actions
// (docs/spec/chat.md §1). The server checks again and stays authoritative.

import type { Member, Message } from '@partycast/protocol';

/**
 * Roles rank owner > admin > moderator > member > new member; a role a newer server adds
 * ranks as member.
 */
export function rank(role: string): number {
  switch (role) {
    case 'owner':
      return 4;
    case 'admin':
      return 3;
    case 'moderator':
      return 2;
    case 'newMember':
      return 0;
    default:
      return 1;
  }
}

function isOwn(me: Member | undefined, message: Pick<Message, 'authorId'>): boolean {
  return me !== undefined && message.authorId === me.id;
}

/** Only the author edits a message. */
export function canEdit(me: Member | undefined, message: Pick<Message, 'authorId'>): boolean {
  return isOwn(me, message);
}

/** The author deletes their own message; moderators and above delete anyone's. */
export function canDelete(me: Member | undefined, message: Pick<Message, 'authorId'>): boolean {
  return isOwn(me, message) || (me !== undefined && rank(me.role) >= rank('moderator'));
}
