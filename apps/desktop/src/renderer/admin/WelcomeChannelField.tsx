// Which text channel new members land in, or none (ADR 0023), for admins and owners in
// the server settings. Choosing sends the change at once; the server's `serverUpdated`
// then shows it everywhere, this select included. Shown only by servers with approval.

import { type ChangeEvent, useId } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Select } from '../ui/controls';
import { setWelcomeChannel } from './api';
import { FailureNote } from './Feedback';
import type { TabProps } from './server';
import { useRequest } from './useRequest';

export function WelcomeChannelField({ server }: TabProps) {
  const { t } = useI18n();
  const id = useId();
  const request = useRequest();
  const { state, connection } = server;
  const value = state.server.welcomeChannelId;
  const choose = ({ target }: ChangeEvent<HTMLSelectElement>) => {
    const channel = target.value === '' ? null : Number(target.value);
    request.run(
      () => setWelcomeChannel(connection.rest, channel),
      () => undefined,
    );
  };
  const refused =
    request.failure &&
    t('admin.settings.welcomeFailed', { reason: failureMessage(t, request.failure) });
  return (
    <div className="invite-form__field">
      <label className="field-label" htmlFor={id}>
        {t('admin.settings.welcome')}
      </label>
      <Select
        id={id}
        value={value === undefined ? '' : String(value)}
        disabled={request.pending}
        aria-describedby={`${id}-hint`}
        onChange={choose}
      >
        <option value="">{t('admin.settings.welcomeNone')}</option>
        {state.channels.map((channel) => (
          <option key={channel.id} value={String(channel.id)}>
            #{channel.name}
          </option>
        ))}
      </Select>
      <p id={`${id}-hint`} className="field-hint">
        {t('admin.settings.welcomeHint')}
      </p>
      <FailureNote text={refused} />
    </div>
  );
}
