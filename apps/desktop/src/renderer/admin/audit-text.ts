// One audit entry as a sentence (docs/spec/chat.md §4): who did what, to whom or to
// which channel. `detail` is the new role, the invitation's role, the channel's name, a
// deleted message's author id, the nickname a renamed, removed or banned member had, the
// server field changed, a device's id, how a member recovered (`link` or `phrase`), the
// role the server password grants, or the recovery change asked for; an action a newer
// server adds reads as unknown.

import type { AuditEntry } from '@partycast/protocol';

import { authorName, formerName } from '../chat/names';
import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';
import { adminRoleLabel } from './roles';

interface Parts {
  readonly t: Translate;
  readonly actor: string;
  readonly detail: string;
  /** A member's current nickname, or a fallback for a former member. */
  readonly name: (id: number | undefined) => string;
  readonly targetId: number | undefined;
  readonly actorId: number | undefined;
}

/** The sentence for each change a member asked for (chat.md §14); `set` for any other. */
const REQUESTED = {
  set: 'admin.audit.action.recoveryChangeRequestedSet',
  replace: 'admin.audit.action.recoveryChangeRequestedReplace',
  remove: 'admin.audit.action.recoveryChangeRequestedRemove',
} as const;

const requested = (detail: string) =>
  detail === 'replace' || detail === 'remove' ? REQUESTED[detail] : REQUESTED.set;

const SENTENCES: Readonly<Record<string, (parts: Parts) => string>> = {
  memberJoined: ({ t, actor, detail }) =>
    t('admin.audit.action.memberJoined', { actor, role: adminRoleLabel(t, detail) }),
  roleChanged: ({ t, actor, detail, name, targetId }) =>
    t('admin.audit.action.roleChanged', {
      actor,
      target: name(targetId),
      role: adminRoleLabel(t, detail),
    }),
  invitationCreated: ({ t, actor, detail }) =>
    t('admin.audit.action.invitationCreated', { actor, role: adminRoleLabel(t, detail) }),
  invitationRevoked: ({ t, actor }) => t('admin.audit.action.invitationRevoked', { actor }),
  channelCreated: ({ t, actor, detail }) =>
    t('admin.audit.action.channelCreated', { actor, channel: detail }),
  channelUpdated: ({ t, actor, detail }) =>
    t('admin.audit.action.channelUpdated', { actor, channel: detail }),
  channelDeleted: ({ t, actor, detail }) =>
    t('admin.audit.action.channelDeleted', { actor, channel: detail }),
  messageDeleted: ({ t, actor, detail, name }) =>
    t('admin.audit.action.messageDeleted', { actor, author: name(Number(detail)) }),
  memberRenamed: ({ t, actor, detail }) =>
    t('admin.audit.action.memberRenamed', { actor, previous: detail }),
  memberKicked: ({ t, actor, detail }) =>
    t('admin.audit.action.memberKicked', { actor, previous: detail }),
  memberBanned: ({ t, actor, detail }) =>
    t('admin.audit.action.memberBanned', { actor, previous: detail }),
  memberUnbanned: ({ t, actor, detail }) =>
    t('admin.audit.action.memberUnbanned', { actor, previous: detail }),
  memberLeft: ({ t, detail }) => t('admin.audit.action.memberLeft', { previous: detail }),
  deviceAdded: ({ t, actor }) => t('admin.audit.action.deviceAdded', { actor }),
  deviceRevoked: ({ t, actor, name, targetId }) =>
    t('admin.audit.action.deviceRevoked', { actor, target: name(targetId) }),
  recoveryLinkCreated: ({ t, actor, name, targetId }) =>
    t('admin.audit.action.recoveryLinkCreated', { actor, target: name(targetId) }),
  recoveryLinkRevoked: ({ t, actor, name, targetId }) =>
    t('admin.audit.action.recoveryLinkRevoked', { actor, target: name(targetId) }),
  memberRecovered: ({ t, detail, name, targetId }) =>
    t(
      detail === 'phrase'
        ? 'admin.audit.action.memberRecoveredPhrase'
        : 'admin.audit.action.memberRecovered',
      { target: name(targetId) },
    ),
  attachmentDeleted: ({ t, actor, detail, name }) =>
    t('admin.audit.action.attachmentDeleted', { actor, author: name(Number(detail)) }),
  passwordSet: ({ t, actor, detail }) =>
    t('admin.audit.action.passwordSet', { actor, role: adminRoleLabel(t, detail) }),
  passwordRemoved: ({ t, actor }) => t('admin.audit.action.passwordRemoved', { actor }),
  recoveryChangeRequested: ({ t, detail, name, targetId }) =>
    t(requested(detail), { target: name(targetId) }),
  recoverySet: ({ t, name, targetId }) =>
    t('admin.audit.action.recoverySet', { target: name(targetId) }),
  recoveryApproved: ({ t, name, targetId }) =>
    t('admin.audit.action.recoveryApproved', { target: name(targetId) }),
  recoveryReplaced: ({ t, name, targetId }) =>
    t('admin.audit.action.recoveryReplaced', { target: name(targetId) }),
  recoveryRemoved: ({ t, actor, name, targetId, actorId }) =>
    actorId === targetId
      ? t('admin.audit.action.recoveryRemoved', { target: name(targetId) })
      : t('admin.audit.action.recoveryRemovedBy', { actor, target: name(targetId) }),
  watchLinkCreated: ({ t, actor }) => t('admin.audit.action.watchLinkCreated', { actor }),
  watchLinkEnded: ({ t, actor, actorId }) =>
    actorId === undefined
      ? t('admin.audit.action.watchLinkEndedByServer')
      : t('admin.audit.action.watchLinkEnded', { actor }),
  serverUpdated: ({ t, actor, detail }) =>
    t(
      detail === 'welcomeChannel'
        ? 'admin.audit.action.serverUpdatedWelcome'
        : 'admin.audit.action.serverUpdated',
      { actor },
    ),
};

export function describeEntry(t: Translate, state: ServerState, entry: AuditEntry): string {
  const name = (id: number | undefined) => authorName(t, state, id);
  const actor =
    entry.actorId === undefined
      ? t('admin.someone')
      : formerName(t, state, entry.actorId, entry.actorNickname);
  const { targetId, actorId } = entry;
  const parts = { t, actor, detail: entry.detail ?? '', name, targetId, actorId };
  const sentence = Object.hasOwn(SENTENCES, entry.action) ? SENTENCES[entry.action] : undefined;
  return sentence ? sentence(parts) : t('admin.audit.action.unknown', { actor });
}
