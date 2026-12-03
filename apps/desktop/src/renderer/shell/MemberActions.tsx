// What a moderator or above may do to a member, from the member list and from the
// server settings' members (chat.md §9): a menu on the row with Approve for a new member
// (ADR 0024), the member's devices, "Create a recovery link" and removing their recovery
// phrase where the settings offer them (ADR 0031, 0034, 0033), and Kick
// and Ban for members ranked below them, each of which asks first in an alert dialog with
// Cancel focused. The server's `memberRemoved` takes the row away;
// focus then returns to the list's heading, or wherever `removed` puts it.

import type { Member } from '@partycast/protocol';
import {
  Ban,
  Ellipsis,
  KeyRound,
  MonitorSmartphone,
  ShieldOff,
  UserCheck,
  UserMinus,
} from 'lucide-react';
import { useState } from 'react';
import { ConfirmButtons } from '../admin/ConfirmButtons';
import { FailureNote } from '../admin/Feedback';
import { type Removal, useRemoval, WORDS } from '../admin/MemberRemoval';
import { canApprove, canRemove } from '../admin/roles';
import type { AdminServer } from '../admin/server';
import { useApproval } from '../admin/useApproval';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { Dialog } from '../ui/Dialog';
import { DropdownMenu } from '../ui/DropdownMenu';
import { Icon } from '../ui/Icon';
import type { MenuEntry } from '../ui/Menu';
import { type FocusTarget, useFocusLater } from '../ui/useFocusLater';

export interface MemberActionsOptions {
  /** Where focus goes once the member is gone: the member list's heading unless given. */
  readonly focusAfter?: FocusTarget;
  /** Opens the recovery link dialog for the member; no entry without it. */
  readonly recover?: (() => void) | undefined;
  /** Opens the member's devices (chat.md §11); no entry without it. */
  readonly devices?: (() => void) | undefined;
  /** Asks to remove the member's recovery phrase (chat.md §14); no entry without it. */
  readonly removePhrase?: (() => void) | undefined;
}

export interface MemberActionsProps {
  readonly server: AdminServer;
  readonly member: Member;
  readonly options?: MemberActionsOptions;
}

const memberListTitle: FocusTarget = () => document.getElementById('members-title');

export function MemberActions({ server, member, options = {} }: MemberActionsProps) {
  const { focusAfter = memberListTitle } = options;
  const { t } = useI18n();
  const [asking, setAsking] = useState<Removal>();
  // After the question has closed and handed focus back to the ⋯, which is about to go.
  const focusLater = useFocusLater();
  const approve = useApprove(server, member);
  if (!canRemove(server.state.me, member)) {
    return null;
  }
  const name = member.nickname;
  const entries = () => [
    ...approve.entries(t),
    ...toolEntries(t, name, options),
    ...removalEntries(t, name, setAsking),
  ];
  return (
    <>
      <MemberMenu label={t('shell.memberOptions', { name })} entries={entries} />
      <FailureNote text={approve.refused} />
      {asking ? (
        <RemoveDialog
          target={{ server, member, removal: asking }}
          close={() => setAsking(undefined)}
          removed={() => focusLater(focusAfter)}
        />
      ) : null}
    </>
  );
}

/** The ⋯ button on a member's row, opening their menu. */
function MemberMenu({ label, entries }: { label: string; entries: () => MenuEntry[] }) {
  return (
    <span className="member__menu">
      <DropdownMenu
        trigger={{ label, content: <Icon icon={Ellipsis} /> }}
        label={label}
        entries={entries}
      />
    </span>
  );
}

/** Approve, for a new member the viewer may approve; it applies at once. */
function useApprove(server: AdminServer, member: Member) {
  const approval = useApproval(server, member);
  const entries = (t: Translate): MenuEntry[] =>
    canApprove(server.state.me, member) && !approval.pending
      ? [
          {
            kind: 'item',
            key: 'approve',
            label: t('admin.members.approveLabel', { name: member.nickname }),
            icon: UserCheck,
            select: approval.approve,
          },
        ]
      : [];
  return { entries, refused: approval.refused };
}

/** The member's devices, "Create a recovery link" and removing their phrase, where offered. */
function toolEntries(t: Translate, name: string, options: MemberActionsOptions): MenuEntry[] {
  const tools = [
    { key: 'devices', label: t('memberDevices.menuLabel', { name }), icon: MonitorSmartphone },
    { key: 'recover', label: t('recoveryLinks.menuLabel', { name }), icon: KeyRound },
    { key: 'removePhrase', label: t('memberPhrase.menuLabel', { name }), icon: ShieldOff },
  ] as const;
  return tools.flatMap(({ key, label, icon }) => {
    const select = options[key];
    return select ? [{ kind: 'item', key, label, icon, select } as const] : [];
  });
}

/** Kick and Ban, each opening its question. */
function removalEntries(t: Translate, name: string, ask: (removal: Removal) => void): MenuEntry[] {
  return (['kick', 'ban'] as const).map((removal) => ({
    kind: 'item',
    key: removal,
    label: t(removal === 'kick' ? 'admin.members.kickLabel' : 'admin.members.banLabel', { name }),
    icon: removal === 'kick' ? UserMinus : Ban,
    danger: removal === 'ban',
    select: () => ask(removal),
  }));
}

interface RemoveDialogProps {
  readonly target: { server: AdminServer; member: Member; removal: Removal };
  close(): void;
  removed(): void;
}

/** "Kick Ana?", what it means, Cancel focused, and the refusal if the server says no. */
function RemoveDialog({ target, close, removed }: RemoveDialogProps) {
  const { t } = useI18n();
  const name = target.member.nickname;
  const [title, body, act, acting] = WORDS[target.removal];
  const request = useRemoval(target, () => {
    close();
    removed();
  });
  return (
    <Dialog options={{ label: t(title, { name }), alert: true, close, className: 'confirm' }}>
      <h2 className="dialog__title">{t(title, { name })}</h2>
      <p>{t(body, { name })}</p>
      <FailureNote text={request.refused} />
      <ConfirmButtons
        pending={request.pending}
        words={{ act: t(act), acting: t(acting) }}
        on={{ cancel: close, confirm: request.confirm }}
      />
    </Dialog>
  );
}
