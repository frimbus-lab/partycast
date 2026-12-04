// Where an invitation link is pasted: the first-run screen, and "Add a server" later.
// The link is checked by the main process on the next screen; joining with a pasted
// link also needs the user's yes in a native dialog.

import { type FormEvent, useState } from 'react';

import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { FirstRunRecover } from '../my-phrase/FirstRunRecover';

export interface AddServerOptions {
  /** No server joined yet: welcome the user instead of offering a way back. */
  readonly firstRun: boolean;
  readonly submit: (link: string) => void;
  /** Joins with the server's address instead, without an invitation (joining.md §4). */
  readonly byAddress: () => void;
  /** First run: link this device to one that already has the servers (ADR 0030). */
  readonly linkDevice: () => void;
  /** First run: memberships came back with the recovery phrase (ADR 0033). */
  readonly recovered: () => void;
  readonly back: () => void;
}

export function AddServerScreen({ options }: { options: AddServerOptions }) {
  const { t } = useI18n();
  const form = useLinkForm(options.submit);
  return (
    <div className="stage">
      <form className="stage__content add-server" onSubmit={form.submit} noValidate>
        <Welcome firstRun={options.firstRun} />
        <LinkField form={form} />
        <div className="button-row">
          <button type="submit" className="button button--primary">
            {t('add.submit')}
          </button>
          {options.firstRun ? null : (
            <button type="button" className="button button--quiet" onClick={options.back}>
              {t('add.back')}
            </button>
          )}
        </div>
        <ByAddress open={options.byAddress} />
        {options.firstRun ? <OtherWays options={options} /> : null}
      </form>
    </div>
  );
}

/** For people without an invitation: a community's address is enough if it takes others. */
function ByAddress({ open }: { open(): void }) {
  const { t } = useI18n();
  return (
    <p className="field-hint">
      {t('joinAddress.offerHint')}{' '}
      <button type="button" className="text-button" onClick={open}>
        {t('joinAddress.offer')}
      </button>
    </p>
  );
}

/** At first run, for people who already use PartyCast: another device, or the phrase. */
function OtherWays({ options }: { options: AddServerOptions }) {
  const { t } = useI18n();
  return (
    <>
      <p className="field-hint">
        {t('linkGuest.offerHint')}{' '}
        <button type="button" className="text-button" onClick={options.linkDevice}>
          {t('linkGuest.offer')}
        </button>
      </p>
      <FirstRunRecover recovered={options.recovered} />
    </>
  );
}

/** The pasted link, trimmed, or a request to paste one first. */
function useLinkForm(submitLink: (link: string) => void) {
  const [link, setLink] = useState('');
  const [empty, setEmpty] = useState(false);
  const input = useAutoFocus();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = link.trim();
    setEmpty(trimmed === '');
    if (trimmed === '') {
      input.current?.focus();
    } else {
      submitLink(trimmed);
    }
  };
  return { link, setLink, empty, input, submit };
}

function LinkField({ form }: { form: ReturnType<typeof useLinkForm> }) {
  const { t } = useI18n();
  return (
    <TextField
      text={{
        label: t('add.linkLabel'),
        hint: t('add.linkHint'),
        error: form.empty ? t('add.empty') : undefined,
      }}
      input={{
        id: 'invitation-link',
        ref: form.input,
        className: 'text-input text-input--code',
        value: form.link,
        onChange: (event) => form.setLink(event.target.value),
        type: 'url',
        inputMode: 'url',
        autoComplete: 'off',
        spellCheck: false,
      }}
    />
  );
}

function Welcome({ firstRun }: { firstRun: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <p className="eyebrow">{firstRun ? t('add.firstRunEyebrow') : t('shell.servers')}</p>
      <h1 className="display-title" tabIndex={-1}>
        {firstRun ? t('add.firstRunTitle') : t('add.title')}
      </h1>
      <p className="lede">{firstRun ? t('add.firstRunLede') : t('add.lede')}</p>
    </>
  );
}
