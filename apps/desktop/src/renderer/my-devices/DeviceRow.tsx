// One device in User Settings → Devices: its name, when it was linked and last active,
// where it stands on each server, Rename, and Sign out where signing out would reach a
// server. Where it is the only device signed in, the row says why it stays there.

import { type FormEvent, useId, useState } from 'react';

import type { DeviceOnServer, LinkedDevice } from '../../shared/linked-devices';
import { checkNickname, MAX_NICKNAME_LENGTH, type NicknameCheck } from '../../shared/nickname';
import type { ShareOutcome } from '../../shared/sibling-sync';
import { useServices } from '../app/services';
import { TextField } from '../app/TextField';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import type { DeviceActions } from './DevicesSection';
import { aloneOn, canSignOut, deviceFacts, deviceName } from './device-text';

export interface DeviceRowProps {
  readonly device: LinkedDevice;
  readonly list: readonly LinkedDevice[];
  readonly actions: DeviceActions;
}

export function DeviceRow({ device, list, actions }: DeviceRowProps) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const name = deviceName(t, device);
  const alone = list.length > 1 ? aloneOn(device, list) : [];
  return (
    <li className="admin-list__item my-device">
      <div className="admin-list__row">
        <Summary device={device} name={name} list={list} />
        <RowButtons
          row={{ device, name, list }}
          actions={actions}
          rename={() => setRenaming(true)}
        />
      </div>
      {renaming ? (
        <RenameForm device={{ device, name }} actions={actions} close={() => setRenaming(false)} />
      ) : null}
      <Standings servers={device.servers} name={name} />
      {alone.length > 0 ? (
        <p className="field-hint">
          {t('myDevices.lastDevice', { servers: alone.map((server) => server.name).join(', ') })}
        </p>
      ) : null}
    </li>
  );
}

/** The device's name, whether it is this one, and its facts. */
function Summary({ device, name, list }: SummaryProps) {
  const { t, formatDate } = useI18n();
  const { clock } = useServices();
  const facts = deviceFacts(t, device, { list, now: Math.floor(clock.now() / 1000), formatDate });
  return (
    <span className="member-devices__what">
      <span className="admin-list__name">
        {name}
        {device.current && device.label !== null ? (
          <span className="my-device__tag"> ({t('myDevices.thisDeviceTag')})</span>
        ) : null}
      </span>
      {facts.length > 0 ? <span className="member-devices__facts">{facts.join(' · ')}</span> : null}
    </span>
  );
}

interface SummaryProps {
  readonly device: LinkedDevice;
  readonly name: string;
  readonly list: readonly LinkedDevice[];
}

interface RowButtonsProps {
  readonly row: {
    readonly device: LinkedDevice;
    readonly name: string;
    readonly list: readonly LinkedDevice[];
  };
  readonly actions: DeviceActions;
  rename(): void;
}

function RowButtons({ row: { device, name, list }, actions, rename }: RowButtonsProps) {
  const { t } = useI18n();
  const busy = actions.busy !== null;
  return (
    <span className="user-settings__actions my-device__buttons">
      <button
        type="button"
        className="button button--small"
        aria-label={t('myDevices.renameLabel', { device: name })}
        disabled={busy}
        onClick={rename}
      >
        {t('myDevices.rename')}
      </button>
      {canSignOut(device, list) ? (
        <button
          type="button"
          className="button button--small button--danger"
          aria-label={device.current ? undefined : t('myDevices.signOutLabel', { device: name })}
          disabled={busy}
          onClick={() => void actions.signOut(device)}
        >
          {actions.busy === device.ref
            ? t('myDevices.working')
            : t(device.current ? 'myDevices.signOutThis' : 'myDevices.signOut')}
        </button>
      ) : null}
    </span>
  );
}

interface RenameFormProps {
  readonly device: { readonly device: LinkedDevice; readonly name: string };
  readonly actions: DeviceActions;
  close(): void;
}

/** The new name, under the nickname rules (identity §12), then the native question. */
function RenameForm({ device: { device, name }, actions, close }: RenameFormProps) {
  const { t } = useI18n();
  const [label, setLabel] = useState(device.label ?? '');
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const check = checkNickname(label);
    setError(check.ok ? undefined : problemText(t, check));
    if (check.ok) {
      void actions.rename(device, check.nickname).then(close);
    }
  };
  return (
    <form
      className="my-device__rename"
      onSubmit={submit}
      noValidate
      aria-label={t('myDevices.renameLabel', { device: name })}
    >
      <NameField field={{ value: label, error }} change={setLabel} />
      <RenameButtons busy={actions.busy !== null} close={close} />
    </form>
  );
}

function RenameButtons({ busy, close }: { busy: boolean; close(): void }) {
  const { t } = useI18n();
  return (
    <div className="user-settings__actions">
      <button type="submit" className="button button--small button--primary" disabled={busy}>
        {t('myDevices.save')}
      </button>
      <button type="button" className="button button--small button--quiet" onClick={close}>
        {t('myDevices.cancel')}
      </button>
    </div>
  );
}

interface NameFieldProps {
  readonly field: { readonly value: string; readonly error: string | undefined };
  change(label: string): void;
}

function NameField({ field, change }: NameFieldProps) {
  const { t } = useI18n();
  const id = useId();
  return (
    <TextField
      text={{ label: t('myDevices.nameLabel'), hint: t('myDevices.nameHint'), error: field.error }}
      input={{
        id: `${id}-label`,
        className: 'text-input',
        value: field.value,
        onChange: (event) => change(event.target.value),
        maxLength: MAX_NICKNAME_LENGTH * 4,
        autoComplete: 'off',
        spellCheck: false,
        autoFocus: true,
      }}
    />
  );
}

function problemText(t: Translate, check: Extract<NicknameCheck, { ok: false }>): string {
  return check.problem === 'tooLong'
    ? t('myDevices.problem.tooLong', { length: check.length })
    : t(`myDevices.problem.${check.problem}`);
}

/** Where the device stands on each server; one not told of it yet can be invited. */
function Standings({ servers, name }: { servers: readonly DeviceOnServer[]; name: string }) {
  const { t } = useI18n();
  if (servers.length === 0) {
    return null;
  }
  return (
    <ul className="my-device__servers" aria-label={t('myDevices.serversLabel', { device: name })}>
      {servers.map((server) => (
        <li key={server.origin} className="my-device__server">
          <span>{server.name}</span>
          <span className="my-device__standing">{t(`myDevices.standing.${server.standing}`)}</span>
          {server.standing === 'notTold' ? <ShareButton server={server} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** Invites the linked devices not on a server yet, after the native question. */
function ShareButton({ server }: { server: DeviceOnServer }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [said, setSaid] = useState<ShareOutcome | 'failed'>();
  const share = () =>
    bridge.devices.shareServer(server.origin).then(setSaid, (error: unknown) => {
      console.error('Could not share the server', error);
      setSaid('failed');
    });
  const words = {
    shared: t('myDevices.shared', { server: server.name }),
    declined: t('myDevices.shareDeclined'),
    nothing: t('myDevices.shareNothing', { server: server.name }),
    failed: t('myDevices.actionFailed'),
  };
  return (
    <>
      <button type="button" className="text-button" onClick={() => void share()}>
        {t('myDevices.share', { server: server.name })}
      </button>
      <span className="my-device__said" role="status">
        {said ? words[said] : null}
      </span>
    </>
  );
}
