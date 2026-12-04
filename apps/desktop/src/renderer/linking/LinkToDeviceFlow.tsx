// "Link to an existing device" at first run (ADR 0030): the person types the short code
// another of their devices shows, or opens its `/link/` link, and names this device. The
// main process asks before connecting, shows the six digits to compare in a native
// dialog, then signs this device in to every server; this screen follows it and opens
// the app once it is done.

import { type FormEvent, useState } from 'react';

import type { LinkingJoin, LinkingState } from '../../shared/device-linking';
import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { useServices } from '../app/services';
import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { nicknameMessage } from '../join/useJoin';
import { LinkProgress } from './LinkProgress';
import { useLinkingState } from './useLinkingState';

export interface LinkFlowProps {
  /** A pairing link the app was opened with, to start from. */
  readonly code: string | null;
  readonly on: { done(): void; back(): void };
}

export function LinkToDeviceFlow({ code, on }: LinkFlowProps) {
  const state = useLinkingState();
  const [connected, setConnected] = useState(false);
  const guest = connected && state?.role === 'guest' ? state : null;
  return (
    <div className="stage">
      {guest ? (
        <GuestProgress state={guest} on={{ ...on, again: () => setConnected(false) }} />
      ) : (
        <LinkForm code={code} on={{ connected: () => setConnected(true), back: on.back }} />
      )}
    </div>
  );
}

function Heading({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <>
      <p className="eyebrow">{t('linkGuest.eyebrow')}</p>
      <h1 className="display-title" tabIndex={-1}>
        {title}
      </h1>
    </>
  );
}

/** Where a refusal shows: under its field, or beside the button. */
type Problem = { readonly at: 'code' | 'label' | 'error' | 'note'; readonly text: string };

const PROBLEM_AT: Readonly<Record<Exclude<LinkingJoin['outcome'], 'connecting'>, Problem['at']>> = {
  invalidCode: 'code',
  invalidLabel: 'label',
  cancelled: 'note',
  unreachable: 'error',
  unsupported: 'error',
  relayMismatch: 'error',
  busy: 'error',
};

/** Joins the pairing a code names; says why not, where the person should look. */
function useJoinPairing(label: string, connected: () => void, setProblem: (p: Problem) => void) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [pending, setPending] = useState(false);
  const join = (typed: string) => {
    setPending(true);
    bridge.linking
      .join(typed, label.trim())
      .then(
        (result) =>
          result.outcome === 'connecting'
            ? connected()
            : setProblem({
                at: PROBLEM_AT[result.outcome],
                text: t(`linkGuest.${result.outcome}`),
              }),
        (error: unknown) => {
          console.error('Could not join the pairing', error);
          setProblem({ at: 'error', text: t('linkGuest.failed') });
        },
      )
      .finally(() => setPending(false));
  };
  return { pending, join };
}

function useLinkForm(code: string | null, connected: () => void) {
  const { t } = useI18n();
  const [fields, setFields] = useState({ code: code ?? '', label: '' });
  const [problem, setProblem] = useState<Problem>();
  const { pending, join } = useJoinPairing(fields.label, connected, setProblem);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = fields.code.trim();
    const check = fields.label.trim() === '' ? undefined : checkNickname(fields.label);
    if (typed === '') {
      setProblem({ at: 'code', text: t('linkGuest.empty') });
    } else if (check && !check.ok) {
      setProblem({ at: 'label', text: nicknameMessage(t, check) });
    } else {
      setProblem(undefined);
      join(typed);
    }
  };
  return { fields, setFields, problem, pending, submit };
}

interface LinkFormProps {
  readonly code: string | null;
  readonly on: { connected(): void; back(): void };
}

function LinkForm({ code, on }: LinkFormProps) {
  const { t } = useI18n();
  const form = useLinkForm(code, on.connected);
  return (
    <form className="stage__content add-server" onSubmit={form.submit} noValidate>
      <Heading title={t('linkGuest.title')} />
      <p className="lede">{t('linkGuest.lede')}</p>
      <Fields form={form} />
      <FormEnd problem={form.problem} pending={form.pending} back={on.back} />
    </form>
  );
}

/** The code or link, focused first, and this device's optional name. */
function Fields({ form }: { form: ReturnType<typeof useLinkForm> }) {
  const { t } = useI18n();
  const input = useAutoFocus();
  const { fields, problem } = form;
  const at = (where: Problem['at']) => (problem?.at === where ? problem.text : undefined);
  return (
    <>
      <TextField
        text={{ label: t('linkGuest.codeLabel'), hint: t('linkGuest.codeHint'), error: at('code') }}
        input={{
          ...PLAIN,
          id: 'linking-code',
          ref: input,
          className: 'text-input text-input--code',
          value: fields.code,
          onChange: (event) => form.setFields({ ...fields, code: event.target.value }),
        }}
      />
      <LabelField form={form} error={at('label')} />
    </>
  );
}

const PLAIN = { autoComplete: 'off', spellCheck: false } as const;

function LabelField({
  form,
  error,
}: {
  form: ReturnType<typeof useLinkForm>;
  error?: string | undefined;
}) {
  const { t } = useI18n();
  const { fields } = form;
  return (
    <TextField
      text={{ label: t('linkGuest.labelLabel'), hint: t('linkGuest.labelHint'), error }}
      input={{
        ...PLAIN,
        id: 'linking-label',
        className: 'text-input',
        value: fields.label,
        onChange: (event) => form.setFields({ ...fields, label: event.target.value }),
        maxLength: MAX_NICKNAME_LENGTH * 4,
      }}
    />
  );
}

interface FormEndProps {
  readonly problem: Problem | undefined;
  readonly pending: boolean;
  back(): void;
}

function FormEnd({ problem, pending, back }: FormEndProps) {
  const { t } = useI18n();
  return (
    <>
      <div className="button-row">
        <button type="submit" className="button button--primary" disabled={pending}>
          {pending ? t('linkGuest.connecting') : t('linkGuest.submit')}
        </button>
        <button type="button" className="button button--quiet" onClick={back}>
          {t('linkGuest.back')}
        </button>
      </div>
      {problem?.at === 'note' ? (
        <p className="note" role="status">
          {problem.text}
        </p>
      ) : null}
      {problem?.at === 'error' ? (
        <p className="note note--error" role="alert">
          {problem.text}
        </p>
      ) : null}
    </>
  );
}

interface GuestProgressProps {
  readonly state: LinkingState;
  readonly on: { done(): void; back(): void; again(): void };
}

/** The pairing on this device, to its end: open the app, or start again. */
function GuestProgress({ state, on }: GuestProgressProps) {
  const { bridge } = useServices();
  const retry = (origin: string) => {
    bridge.linking.retry(origin).catch((error: unknown) => {
      console.error('Could not retry the server', error);
    });
  };
  return (
    <div className="stage__content add-server">
      <Heading title={state.relay.name} />
      <LinkProgress state={state} retry={retry} />
      <div className="button-row">
        <GuestButtons state={state} on={on} />
      </div>
    </div>
  );
}

function GuestButtons({ state, on }: GuestProgressProps) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const cancel = () => {
    bridge.linking.cancel().catch((error: unknown) => console.error('Could not cancel', error));
  };
  if (state.phase === 'done') {
    return (
      <button type="button" className="button button--primary" onClick={on.done}>
        {t('linkGuest.open')}
      </button>
    );
  }
  if (state.phase === 'ended') {
    return (
      <>
        <button type="button" className="button button--primary" onClick={on.again}>
          {t('linkGuest.startAgain')}
        </button>
        <button type="button" className="button button--quiet" onClick={on.back}>
          {t('linkGuest.back')}
        </button>
      </>
    );
  }
  return (
    <button type="button" className="button button--quiet" onClick={cancel}>
      {t('linking.cancel')}
    </button>
  );
}
