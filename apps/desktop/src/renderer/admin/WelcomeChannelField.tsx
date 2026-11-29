// Which text channel new members land in, or none (ADR 0024), for admins and owners in
// the server settings. Choosing a channel offers Apply, as a member's role does; the
// server's `serverUpdated` then shows the change everywhere, this select included.
// Shown only by servers with approval.

import { type ChangeEvent, useId, useState } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Select } from '../ui/controls';
import { setWelcomeChannel } from './api';
import { FailureNote } from './Feedback';
import type { AdminServer, TabProps } from './server';
import { useRequest } from './useRequest';

/** The empty option's value: no welcome channel. */
const NONE = '';

export function WelcomeChannelField({ server }: TabProps) {
  const { t } = useI18n();
  const id = useId();
  const choice = useWelcomeChoice(server);
  const refused =
    choice.failure &&
    t('admin.settings.welcomeFailed', { reason: failureMessage(t, choice.failure) });
  return (
    <div className="invite-form__field">
      <label className="field-label" htmlFor={id}>
        {t('admin.settings.welcome')}
      </label>
      <div className="welcome-field__row">
        <Select
          id={id}
          value={choice.shown}
          aria-describedby={`${id}-hint`}
          onChange={({ target }: ChangeEvent<HTMLSelectElement>) => choice.choose(target.value)}
        >
          <option value={NONE}>{t('admin.settings.welcomeNone')}</option>
          {server.state.channels.map((channel) => (
            <option key={channel.id} value={String(channel.id)}>
              #{channel.name}
            </option>
          ))}
        </Select>
        <ApplyWelcome server={server} choice={choice} />
      </div>
      <p id={`${id}-hint`} className="field-hint">
        {t('admin.settings.welcomeHint')}
      </p>
      <FailureNote text={refused} />
    </div>
  );
}

type WelcomeChoice = ReturnType<typeof useWelcomeChoice>;

/** The channel chosen but not applied yet, and applying it. */
function useWelcomeChoice({ state, connection }: AdminServer) {
  const request = useRequest();
  const current = state.server.welcomeChannelId;
  const saved = current === undefined ? NONE : String(current);
  const [chosen, setChosen] = useState<string | undefined>();
  const pendingChoice = chosen === saved ? undefined : chosen;
  const apply = (value: string) => {
    const channel = value === NONE ? null : Number(value);
    request.run(
      () => setWelcomeChannel(connection.rest, channel),
      () => setChosen(undefined),
    );
  };
  return {
    shown: pendingChoice ?? saved,
    chosen: pendingChoice,
    choose: setChosen,
    apply,
    pending: request.pending,
    failure: request.failure,
  };
}

/** Apply, once a channel other than the current one is chosen. */
function ApplyWelcome({ server, choice }: TabProps & { readonly choice: WelcomeChoice }) {
  const { t } = useI18n();
  const { chosen } = choice;
  if (chosen === undefined) {
    return null;
  }
  const channel = server.state.channels.find((candidate) => String(candidate.id) === chosen);
  const label = channel
    ? t('admin.settings.welcomeApplyLabel', { channel: `#${channel.name}` })
    : t('admin.settings.welcomeClearLabel');
  return (
    <button
      type="button"
      className="button button--small button--primary"
      aria-label={label}
      disabled={choice.pending}
      onClick={() => choice.apply(chosen)}
    >
      {t('admin.settings.welcomeApply')}
    </button>
  );
}
