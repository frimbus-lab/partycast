// Joining without an invitation link (joining.md §4): the server's address, and its
// fingerprint if an admin gave one. The main process reaches the server, and asks the
// person in a native dialog before it trusts a fingerprint it has not pinned; then the join
// form offers what the server announces: its password, a request, or neither, when only an
// invitation gets in.

import { type FormEvent, useEffect, useRef, useState } from 'react';

import type { AddressPreview, ServerFailure } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { JoinFlowEvents } from './JoinFlow';
import { JoinForm } from './JoinForm';
import { Ticket } from './Ticket';

type Phase =
  | { readonly kind: 'form'; readonly failure?: ServerFailure }
  | { readonly kind: 'reached'; readonly preview: AddressPreview };

export function AddressFlow({ on }: { on: JoinFlowEvents }) {
  const { pendingWork } = useServices();
  // A join under way is work a restart to update would lose.
  useEffect(() => pendingWork.hold(), [pendingWork]);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  return (
    <div className="stage">
      {phase.kind === 'reached' ? (
        <div className="stage__content">
          <Reached
            preview={phase.preview}
            on={on}
            conflict={() => setPhase({ kind: 'form', failure: { reason: 'pin_conflict' } })}
          />
        </div>
      ) : (
        <AddressForm
          failure={phase.failure}
          reached={(preview) => setPhase({ kind: 'reached', preview })}
          back={on.addServer}
        />
      )}
    </div>
  );
}

interface AddressFormProps {
  readonly failure: ServerFailure | undefined;
  reached(preview: AddressPreview): void;
  back(): void;
}

function AddressForm({ failure, reached, back }: AddressFormProps) {
  const { t } = useI18n();
  const form = useAddressForm(reached, failure);
  return (
    <form className="stage__content add-server" onSubmit={form.submit} noValidate>
      <p className="eyebrow">{t('joinAddress.eyebrow')}</p>
      <h1 className="display-title" tabIndex={-1}>
        {t('joinAddress.title')}
      </h1>
      <p className="lede">{t('joinAddress.lede')}</p>
      <AddressFields form={form} />
      <div className="button-row">
        <button type="submit" className="button button--primary" disabled={form.pending}>
          {t(form.pending ? 'joinAddress.reaching' : 'joinAddress.submit')}
        </button>
        <button type="button" className="button button--quiet" onClick={back}>
          {t('joinAddress.back')}
        </button>
      </div>
      {form.failure ? (
        <p className="note note--error" role="alert">
          {failureMessage(t, form.failure)}
        </p>
      ) : null}
    </form>
  );
}

/** What was typed, and reaching the server once there is an address. */
function useAddressForm(reached: (preview: AddressPreview) => void, initial?: ServerFailure) {
  const { bridge } = useServices();
  const [address, setAddress] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [empty, setEmpty] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(initial);
  const input = useAutoFocus();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setEmpty(address.trim() === '');
    if (address.trim() === '') {
      input.current?.focus();
      return;
    }
    setPending(true);
    setFailure(undefined);
    const result = await settle(bridge.servers.reach(address, fingerprint), 'reach the server');
    setPending(false);
    return result.ok ? reached(result.value) : setFailure(result);
  };
  const fields = { address, setAddress, fingerprint, setFingerprint, empty, input };
  return { ...fields, pending, failure, submit };
}

function AddressFields({ form }: { form: ReturnType<typeof useAddressForm> }) {
  const { t } = useI18n();
  const plain = { autoComplete: 'off', spellCheck: false, disabled: form.pending } as const;
  const error = form.empty ? t('joinAddress.addressNeeded') : undefined;
  return (
    <>
      <TextField
        text={{ label: t('joinAddress.address'), hint: t('joinAddress.addressHint'), error }}
        input={{
          ...plain,
          id: 'server-address',
          ref: form.input,
          className: 'text-input',
          value: form.address,
          onChange: (event) => form.setAddress(event.target.value),
          inputMode: 'url',
        }}
      />
      <TextField
        text={{
          label: t('joinAddress.fingerprint'),
          hint: t('joinAddress.fingerprintHint'),
          error: undefined,
        }}
        input={{
          ...plain,
          id: 'server-fingerprint',
          className: 'text-input text-input--code',
          value: form.fingerprint,
          onChange: (event) => form.setFingerprint(event.target.value),
        }}
      />
    </>
  );
}

interface ReachedProps {
  readonly preview: AddressPreview;
  readonly on: JoinFlowEvents;
  /** The server's key changed since this device pinned it. */
  conflict(): void;
}

/** The join form, or why the address is not enough; a joined server just opens. */
function Reached({ preview, on, conflict }: ReachedProps) {
  const { t } = useI18n();
  const opened = useRef(false);
  useEffect(() => {
    if (preview.joined && !opened.current) {
      opened.current = true;
      on.open(preview.origin);
    }
  }, [preview, on]);
  if (preview.joined) {
    return (
      <p className="note" role="status">
        {t('join.opening', { community: preview.name })}
      </p>
    );
  }
  const password = preview.access.includes('password');
  const request = preview.access.includes('request');
  if (!password && !request) {
    return <InvitationOnly preview={preview} addServer={on.addServer} />;
  }
  const way = {
    kind: 'address',
    origin: preview.origin,
    name: preview.name,
    password,
    request,
  } as const;
  return <JoinForm way={way} face={preview} on={{ joined: on.joined, conflict }} />;
}

function InvitationOnly({ preview, addServer }: { preview: AddressPreview; addServer(): void }) {
  const { t } = useI18n();
  return (
    <Ticket face={preview} eyebrow={t('joinAddress.eyebrow')}>
      <p className="note" role="status">
        {t('joinAddress.invitationOnly', { community: preview.name })}
      </p>
      <button type="button" className="button button--primary" onClick={addServer}>
        {t('joinAddress.useInvitation')}
      </button>
    </Ticket>
  );
}
