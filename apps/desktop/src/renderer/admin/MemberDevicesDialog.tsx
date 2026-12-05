// A member's devices, from Server settings → Members (chat.md §11, ADR 0031): each one's
// name, how it was added, when, and the day it was last active, with Revoke for moderators
// and above on members ranked below them. Revoking asks first, saying what happens to that
// device, and that the others stay, or, for the last one, how the member comes back. The
// server tells only the member's own connections when their devices change, so the list
// loads again after each revoke, whatever the answer. A revoke takes its row and Revoke
// button away, so focus moves to Done.

import type { Device, Member } from '@partycast/protocol';
import { type RefObject, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { Dialog } from '../ui/Dialog';
import { useFocusLater } from '../ui/useFocusLater';
import { ConfirmButtons } from './ConfirmButtons';
import { FailureNote } from './Feedback';
import { revokeMemberDevice } from './member-api';
import { activityText } from './recovery-activity';
import type { AdminServer } from './server';
import { DevicesLoading, useDayFormat, useMemberDevices } from './useMemberDevices';
import { useRequest } from './useRequest';

export interface MemberTarget {
  readonly server: AdminServer;
  readonly member: Member;
}

export function MemberDevicesDialog({ target, close }: { target: MemberTarget; close(): void }) {
  const { t } = useI18n();
  const { server, member } = target;
  const name = member.nickname;
  const devices = useMemberDevices(server.connection.rest, member.id);
  const { revoked, done, settled } = useRevokeOutcome(devices.refresh);
  const title = t('memberDevices.title', { name });
  const words = {
    loading: t('memberDevices.loading', { name }),
    failed: (reason: string) => t('memberDevices.failed', { name, reason }),
  };
  return (
    <Dialog options={{ label: title, close, className: 'member-devices' }}>
      <h2 className="dialog__title">{title}</h2>
      <p className="field-hint">{t('memberDevices.lede', { name })}</p>
      <DevicesLoading devices={devices.devices} words={words} retry={devices.retry}>
        {(list) => <DeviceList target={target} devices={list} settled={settled} />}
      </DevicesLoading>
      <DialogEnd
        revoked={revoked && t('memberDevices.revoked', { device: revoked, name })}
        done={done}
        close={close}
      />
    </Dialog>
  );
}

/**
 * The device the last revoke signed out, and what happens once a revoke settles: the list
 * loads again, and after a revoke, focus moves to Done before the row goes.
 */
function useRevokeOutcome(refresh: () => void) {
  const [revoked, setRevoked] = useState<string>();
  const done = useRef<HTMLButtonElement>(null);
  const focusLater = useFocusLater();
  const settled = (device?: string) => {
    setRevoked(device);
    refresh();
    if (device) {
      focusLater(() => done.current);
    }
  };
  return { revoked, done, settled };
}

interface DialogEndProps {
  readonly revoked: string | undefined;
  readonly done: RefObject<HTMLButtonElement | null>;
  close(): void;
}

/** What the last revoke did, announced, and Done. */
function DialogEnd({ revoked, done, close }: DialogEndProps) {
  const { t } = useI18n();
  return (
    <>
      <p className="note" role="status">
        {revoked}
      </p>
      <div className="button-row dialog__buttons">
        <button ref={done} type="button" className="button" onClick={close}>
          {t('memberDevices.done')}
        </button>
      </div>
    </>
  );
}

interface DeviceListProps {
  readonly target: MemberTarget;
  readonly devices: readonly Device[];
  /** A revoke settled: with the device's name once it was revoked. */
  settled(revoked?: string): void;
}

function DeviceList({ target, devices, settled }: DeviceListProps) {
  const { t } = useI18n();
  if (devices.length === 0) {
    return <p className="note">{t('memberDevices.none', { name: target.member.nickname })}</p>;
  }
  return (
    <ul className="admin-list member-devices__list">
      {devices.map((device) => (
        <DeviceRow
          key={device.id}
          target={target}
          device={{ device, last: devices.length === 1 }}
          settled={settled}
        />
      ))}
    </ul>
  );
}

interface DeviceRowProps {
  readonly target: MemberTarget;
  readonly device: { readonly device: Device; readonly last: boolean };
  settled(revoked?: string): void;
}

function DeviceRow({ target, device: { device, last }, settled }: DeviceRowProps) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const label = deviceName(t, device);
  const name = target.member.nickname;
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <span className="member-devices__what">
          <span className="admin-list__name">{label}</span>
          <span className="member-devices__facts">
            <DeviceFacts device={device} />
          </span>
        </span>
        <button
          type="button"
          className="button button--small button--danger admin-list__revoke"
          aria-label={t('memberDevices.revokeLabel', { device: label, name })}
          onClick={() => setConfirming(true)}
        >
          {t('memberDevices.revoke')}
        </button>
      </div>
      {confirming ? (
        <RevokeDeviceDialog
          revoke={{ ...target, device, label, last }}
          on={{ close: () => setConfirming(false), settled }}
        />
      ) : null}
    </li>
  );
}

/** A device's name, or that it has none. */
export function deviceName(t: Translate, device: Device): string {
  return device.label ?? t('memberDevices.unnamed');
}

/** How and when it was added, and when it was last active, to the day. */
function DeviceFacts({ device }: { device: Device }) {
  const { t, formatDate } = useI18n();
  const { clock } = useServices();
  const date = useDayFormat();
  const now = Math.floor(clock.now() / 1000);
  return [
    t(`memberDevices.via.${device.enrolledVia}`),
    t('memberDevices.added', { date: formatDate(device.addedAt) }),
    activityText(t, device, { now, date }),
  ].join(' · ');
}

interface RevokeDeviceProps {
  readonly revoke: MemberTarget & {
    readonly device: Device;
    readonly label: string;
    readonly last: boolean;
  };
  readonly on: { close(): void; settled(revoked?: string): void };
}

/** Asks before revoking, Cancel focused first; a refusal stays shown with the reason. */
function RevokeDeviceDialog({ revoke, on }: RevokeDeviceProps) {
  const { t } = useI18n();
  const request = useRequest();
  const { server, member, device, label } = revoke;
  const words = { device: label, name: member.nickname, community: server.connection.server.name };
  const title = t('memberDevices.revokeTitle', { device: label });
  const confirm = () =>
    request.run(
      () => revokeMemberDevice(server.connection.rest, member.id, device.id),
      () => {
        on.close();
        on.settled(label);
      },
      () => on.settled(),
    );
  const refused =
    request.failure &&
    t('memberDevices.revokeFailed', { device: label, reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close: on.close, className: 'confirm' }}>
      <h2 className="dialog__title">{title}</h2>
      <p>{t(revoke.last ? 'memberDevices.revokeLastBody' : 'memberDevices.revokeBody', words)}</p>
      <FailureNote text={refused} />
      <ConfirmButtons
        pending={request.pending}
        words={{ act: t('memberDevices.revoke'), acting: t('memberDevices.revoking') }}
        on={{ cancel: on.close, confirm }}
      />
    </Dialog>
  );
}
