// Approving a new member (ADR 0024): one request at a time, however often Approve is
// pressed, and why the server refused. Approving someone already approved succeeds.

import type { Member } from '@partycast/protocol';
import { useRef } from 'react';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { changeRole } from './api';
import type { AdminServer } from './server';

export function useApproval(server: AdminServer, member: Member) {
  const { t } = useI18n();
  const request = useRequest();
  const sending = useRef(false);
  const approve = () => {
    if (sending.current) {
      return;
    }
    sending.current = true;
    const settled = () => {
      sending.current = false;
    };
    request.run(() => changeRole(server.connection.rest, member.id, 'member'), settled, settled);
  };
  const refused =
    request.failure &&
    t('admin.members.approveFailed', {
      name: member.nickname,
      reason: failureMessage(t, request.failure),
    });
  return { approve, pending: request.pending, refused };
}
