// What Server settings → Members opens for one member from their row's menu: the recovery
// link dialog (ADR 0034), their devices (chat.md §11) and removing their recovery phrase
// (§14), each offered only where the server announces it and the rank rules allow.

import type { Member } from '@partycast/protocol';
import { useState } from 'react';

import { useI18n } from '../i18n/context';
import type { MemberActionsOptions } from '../shell/MemberActions';
import { MemberDevicesDialog } from './MemberDevicesDialog';
import { MemberPhraseDialog } from './MemberPhraseDialog';
import { RecoveryAdmin } from './RecoveryLinks';
import { canMakeRecoveryLink, canManageDevices, canManageServer, canRemovePhrase } from './roles';
import type { AdminServer } from './server';

type Tool = 'recover' | 'devices' | 'phrase';

interface Open {
  readonly tool: Tool;
  readonly member: Member;
}

/** Which tools `server` offers its viewer for `member`. */
export function offeredTools(server: AdminServer, member: Member): readonly Tool[] {
  const { state } = server;
  const admin = canManageServer(state.me);
  const tools: Tool[] = [];
  if (state.devices && canManageDevices(state.me, member)) {
    tools.push('devices');
  }
  if (admin && state.recoveryLinks && canMakeRecoveryLink(state.me, member)) {
    tools.push('recover');
  }
  if (admin && state.recovery && canRemovePhrase(state.me, member)) {
    tools.push('phrase');
  }
  return tools;
}

/** The menu options that open each tool for a member, and the tool open now. */
export function useMemberTools(server: AdminServer) {
  const [open, setOpen] = useState<Open>();
  const [notice, setNotice] = useState<string>();
  const options = (member: Member): MemberActionsOptions => {
    const offered = offeredTools(server, member);
    const opens = (tool: Tool) =>
      offered.includes(tool) ? () => setOpen({ tool, member }) : undefined;
    return { devices: opens('devices'), recover: opens('recover'), removePhrase: opens('phrase') };
  };
  return { open, close: () => setOpen(undefined), notice, setNotice, options };
}

export interface MemberToolsProps {
  readonly server: AdminServer;
  readonly tools: ReturnType<typeof useMemberTools>;
}

/** The open tool's dialog, the recovery links list where offered, and the last outcome. */
export function MemberTools({ server, tools }: MemberToolsProps) {
  const { t } = useI18n();
  const { open, close } = tools;
  const target = open && { server, member: open.member };
  const removed = () => {
    close();
    tools.setNotice(t('memberPhrase.removed', { name: open?.member.nickname ?? '' }));
  };
  return (
    <>
      <p className="note" role="status">
        {tools.notice}
      </p>
      {canManageServer(server.state.me) && server.state.recoveryLinks ? (
        <RecoveryAdmin
          server={server}
          recovering={open?.tool === 'recover' ? open.member : undefined}
          close={close}
        />
      ) : null}
      {target && open.tool === 'devices' ? (
        <MemberDevicesDialog target={target} close={close} />
      ) : null}
      {target && open.tool === 'phrase' ? (
        <MemberPhraseDialog target={target} on={{ close, removed }} />
      ) : null}
    </>
  );
}
