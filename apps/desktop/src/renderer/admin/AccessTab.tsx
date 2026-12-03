// Server settings → Access, for admins (joining.md §4, ADR 0035): who can join and how.
// Invitations always work; the server password, which admins set, change or remove here,
// with the role people who join with it get; and requests to join with a nickname alone,
// which only the host turns on or off in the configuration, so they are shown, not
// changed. Whether a password is set comes from `GET /server/access`, which changes with
// every set or remove here; requests come from the discovery document at sign-in.

import type { PasswordAccess } from '@partycast/protocol';
import { useState } from 'react';

import { useI18n } from '../i18n/context';
import { passwordRole } from './access-api';
import { roleWords } from './access-words';
import { Loading } from './Feedback';
import { PasswordForm } from './PasswordForm';
import type { TabProps } from './server';
import { useServerAccess } from './useAdminData';

export function AccessTab({ server }: TabProps) {
  const { t } = useI18n();
  const access = useServerAccess(server.connection.rest);
  const [notice, setNotice] = useState<string>();
  const requests = server.state.access.includes('request');
  const changed = (text: string) => {
    setNotice(text);
    access.reload();
  };
  return (
    <div className="access">
      <p className="field-hint">{t('access.lede', { community: server.connection.server.name })}</p>
      <Loading loaded={access.list} retry={access.reload}>
        {({ password }) => (
          <>
            <WaysIn password={password} requests={requests} />
            <PasswordForm
              server={server}
              current={{ ...password, requests }}
              on={{ changed, editing: () => setNotice(undefined) }}
            />
          </>
        )}
      </Loading>
      <p className="note" role="status">
        {notice}
      </p>
    </div>
  );
}

interface WaysInProps {
  readonly password: PasswordAccess;
  readonly requests: boolean;
}

/** Each way in, and whether it is on. */
function WaysIn({ password, requests }: WaysInProps) {
  const { t } = useI18n();
  const role = roleWords(t, passwordRole(password.role));
  return (
    <section aria-labelledby="access-ways">
      <h3 id="access-ways" className="admin-heading">
        {t('access.ways')}
      </h3>
      <ul className="access__ways">
        <li>{t('access.invitations')}</li>
        <li>{password.set ? t('access.passwordOn', { role }) : t('access.passwordOff')}</li>
        <li>{t(requests ? 'access.requestOn' : 'access.requestOff')}</li>
      </ul>
      <p className="field-hint">{t('access.requestHint')}</p>
    </section>
  );
}
