// Creating, renaming and deleting a channel (docs/spec/chat.md §2). Names follow the
// nickname rules (joining.md §2), checked here first; the server checks them again.
// The store learns of every change from the realtime events, like other members' apps.

import type { Channel } from '@partycast/protocol';
import { type ChangeEvent, type FormEvent, useId, useState } from 'react';
import { checkNickname, type NicknameCheck } from '../../shared/nickname';
import { TextField } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import type { ServerConnection } from '../store/server-connection';
import { isVoiceChannel as isVoice } from '../store/server-state';
import { Dialog } from '../ui/Dialog';
import { createChannel, deleteChannel, updateChannel } from './api';
import { FailureNote } from './Feedback';
import { useRequest } from './useRequest';

export interface ChannelNameProps {
  readonly connection: ServerConnection;
  /** The channel to rename; absent to create one. */
  readonly channel?: Channel;
  /** Creates a voice channel rather than a text one. */
  readonly voice?: boolean;
  /** Closes the dialog, with the channel when it was created or renamed. */
  close(saved?: Channel): void;
}

/** A name for a new channel, or a new name for `channel`. */
export function ChannelNameDialog(props: ChannelNameProps) {
  const { t } = useI18n();
  const form = useChannelName(props);
  const { channel, close } = props;
  const title = channel
    ? t(isVoice(channel) ? 'admin.channels.renameVoiceTitle' : 'admin.channels.renameTitle', {
        name: channel.name,
      })
    : t(props.voice ? 'admin.channels.createVoiceTitle' : 'admin.channels.createTitle');
  return (
    <Dialog options={{ label: title, close: () => close() }}>
      <form className="admin-form" onSubmit={form.submit} noValidate>
        <h2 className="dialog__title">{title}</h2>
        <NameField form={form} />
        <SubmitRow pending={form.pending} label={channel ? 'save' : 'create'} cancel={close} />
      </form>
    </Dialog>
  );
}

/** The channel name, with its hint and its problem or the server's refusal. */
function NameField({ form }: { form: ReturnType<typeof useChannelName> }) {
  const { t } = useI18n();
  const id = useId();
  const text = {
    label: t('admin.channels.name'),
    hint: t('admin.channels.nameHint'),
    error: form.error,
  };
  const input = {
    id,
    className: 'text-input',
    value: form.name,
    autoComplete: 'off',
    spellCheck: false,
    onChange: (event: ChangeEvent<HTMLInputElement>) => form.setName(event.target.value),
  };
  return <TextField text={text} input={input} />;
}

/** The name being typed, its problem or the server's refusal, and submitting it. */
function useChannelName({ connection, channel, voice, close }: ChannelNameProps) {
  const { t } = useI18n();
  const [name, setName] = useState(channel?.name ?? '');
  const [problem, setProblem] = useState<string>();
  const request = useRequest();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const check = checkNickname(name);
    setProblem(check.ok ? undefined : problemText(t, check));
    if (!check.ok) {
      return;
    }
    const { rest } = connection;
    request.run(
      channel
        ? () => updateChannel(rest, channel.id, { name: check.nickname })
        : () => createChannel(rest, check.nickname, voice ? 'voice' : 'text'),
      close,
    );
  };
  const refused =
    request.failure && t('admin.channels.failed', { reason: failureMessage(t, request.failure) });
  return { name, setName, submit, pending: request.pending, error: problem ?? refused };
}

function problemText(t: Translate, check: Extract<NicknameCheck, { ok: false }>): string {
  return check.problem === 'tooLong'
    ? t('admin.channels.problem.tooLong', { length: check.length })
    : t(`admin.channels.problem.${check.problem}`);
}

const SUBMIT = {
  create: ['admin.channels.create', 'admin.channels.creating'],
  save: ['admin.channels.save', 'admin.channels.saving'],
} as const;

interface SubmitRowProps {
  readonly pending: boolean;
  readonly label: keyof typeof SUBMIT;
  cancel(): void;
}

/** Cancel, and the button that submits the form, disabled while it is sent. */
function SubmitRow({ pending, label, cancel }: SubmitRowProps) {
  const { t } = useI18n();
  const [idle, busy] = SUBMIT[label];
  return (
    <div className="button-row dialog__buttons">
      <button type="button" className="button button--quiet" onClick={() => cancel()}>
        {t('admin.cancel')}
      </button>
      <button type="submit" className="button button--primary" disabled={pending}>
        {t(pending ? busy : idle)}
      </button>
    </div>
  );
}

export interface DeleteChannelProps {
  readonly connection: ServerConnection;
  readonly channel: Channel;
  /** `close` when the member cancels, `deleted` once the server has deleted it. */
  readonly on: { close(): void; deleted(): void };
}

/** Asks before deleting `channel` and every message in it; Cancel has focus first. */
export function DeleteChannelDialog({ connection, channel, on }: DeleteChannelProps) {
  const { t } = useI18n();
  const request = useRequest();
  const voice = isVoice(channel);
  const title = t(voice ? 'admin.channels.deleteVoiceTitle' : 'admin.channels.deleteTitle', {
    name: channel.name,
  });
  const close = () => on.close();
  const confirm = () => request.run(() => deleteChannel(connection.rest, channel.id), on.deleted);
  const refused =
    request.failure && t('admin.channels.failed', { reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close, className: 'confirm' }}>
      <h2 className="dialog__title">{title}</h2>
      <p>
        {t(voice ? 'admin.channels.deleteVoiceBody' : 'admin.channels.deleteBody', {
          name: channel.name,
        })}
      </p>
      <FailureNote text={refused} />
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--quiet" data-autofocus onClick={close}>
          {t('admin.cancel')}
        </button>
        <button
          type="button"
          className="button button--danger"
          disabled={request.pending}
          onClick={confirm}
        >
          {t(request.pending ? 'admin.channels.deleting' : 'admin.channels.delete')}
        </button>
      </div>
    </Dialog>
  );
}
