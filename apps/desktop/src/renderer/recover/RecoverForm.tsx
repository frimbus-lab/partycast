// The community a recovery link points to, what recovering does, and a name for this
// device (under the nickname rules, optional). Recovering asks again in a native dialog,
// which the main process draws, before anything is signed.

import { type FormEvent, useState } from 'react';

import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import type { Recovered, RecoveryPreview } from '../../shared/recovery';
import type { Result, ServerFailure } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { TextField, useAutoFocus } from '../app/TextField';
import { usePending } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Ticket } from '../join/Ticket';
import { nicknameMessage } from '../join/useJoin';
import { Button } from '../ui/buttons';
import { ErrorNote } from '../ui/fields';
import { useFocusLater } from '../ui/useFocusLater';
import { isPassing } from './recover-text';

export interface RecoverFormEvents {
  recovered(recovered: Recovered): void;
  /** A refusal that ends the recovery. */
  refused(failure: ServerFailure): void;
}

export interface RecoverFormProps {
  readonly handle: string;
  readonly preview: RecoveryPreview;
  readonly on: RecoverFormEvents;
}

type Note =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly failure: ServerFailure };

export function RecoverForm({ handle, preview, on }: RecoverFormProps) {
  const { t } = useI18n();
  const [label, setLabel] = useState('');
  const input = useAutoFocus();
  const { submit, pending, fieldError, note } = useRedeem(handle, on, input);
  return (
    <Ticket face={preview} eyebrow={t('recover.eyebrow')}>
      <form className="join-form" onSubmit={(event) => submit(event, label)} noValidate>
        <p>{t('recover.what')}</p>
        <p>{t('recover.signOut')}</p>
        <p className="note note--warning">{t('recover.trust', { community: preview.name })}</p>
        <LabelField
          field={{ value: label, error: fieldError, disabled: pending, input }}
          change={setLabel}
        />
        <Button type="submit" variant="primary" className="button--wide" disabled={pending}>
          {pending ? t('recover.recovering') : t('recover.submit')}
        </Button>
        <RedeemNote note={note} />
      </form>
    </Ticket>
  );
}

/** Redeeming: the label checked here first, then the main process asks and redeems. */
function useRedeem(handle: string, on: RecoverFormEvents, input: ReturnType<typeof useAutoFocus>) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const { pending, run } = usePending();
  const outcome = useOutcome(on, input);
  const submit = (event: FormEvent, label: string) => {
    event.preventDefault();
    const check = label.trim() === '' ? undefined : checkNickname(label);
    outcome.setFieldError(check && !check.ok ? nicknameMessage(t, check) : undefined);
    if (check && !check.ok) {
      input.current?.focus();
      return;
    }
    outcome.setNote(undefined);
    const redeem = () => settle(bridge.recovery.redeem(handle, label), 'recover the membership');
    run(redeem, outcome.settled);
  };
  return { submit, pending, fieldError: outcome.fieldError, note: outcome.note };
}

/** What follows a redemption: the next step, a field error, or a note beside the button. */
function useOutcome(on: RecoverFormEvents, input: ReturnType<typeof useAutoFocus>) {
  const { t } = useI18n();
  const [fieldError, setFieldError] = useState<string>();
  const [note, setNote] = useState<Note>();
  const focusLater = useFocusLater();
  const settled = (result: Result<Recovered>) => {
    if (result.ok) {
      on.recovered(result.value);
    } else if (result.reason === 'invalid_nickname') {
      setFieldError(t('recover.labelInvalid'));
      focusLater(() => input.current);
    } else if (result.reason === 'cancelled') {
      setNote({ kind: 'cancelled' });
    } else if (isPassing(result)) {
      setNote({ kind: 'failed', failure: result });
    } else {
      on.refused(result);
    }
  };
  return { fieldError, setFieldError, note, setNote, settled };
}

interface LabelFieldProps {
  readonly field: {
    readonly value: string;
    readonly error: string | undefined;
    readonly disabled: boolean;
    readonly input: ReturnType<typeof useAutoFocus>;
  };
  change(label: string): void;
}

/** This device's name, under the nickname rules; empty for none. */
function LabelField({ field, change }: LabelFieldProps) {
  const { t } = useI18n();
  return (
    <TextField
      text={{ label: t('recover.labelLabel'), hint: t('recover.labelHint'), error: field.error }}
      input={{
        id: 'device-label',
        ref: field.input,
        className: 'text-input',
        value: field.value,
        onChange: (event) => change(event.target.value),
        maxLength: MAX_NICKNAME_LENGTH * 4,
        autoComplete: 'off',
        spellCheck: false,
        disabled: field.disabled,
      }}
    />
  );
}

function RedeemNote({ note }: { note: Note | undefined }) {
  const { t } = useI18n();
  if (note?.kind === 'cancelled') {
    return (
      <p className="note" role="status">
        {t('recover.cancelled')}
      </p>
    );
  }
  return note ? <ErrorNote>{failureMessage(t, note.failure)}</ErrorNote> : null;
}
