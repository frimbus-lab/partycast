// The member's devices and when each was last active, in the recovery link dialog, with a
// warning when one may have been online in the last 14 days (ADR 0034): someone who lost
// every device would not have been.

import type { Device, Member } from '@partycast/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useServices } from '../app/services';
import type { RestClient } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { activityText, isRecent, lastActive, whenActive } from './recovery-activity';
import { listMemberDevices } from './recovery-api';
import type { Loaded } from './useAdminData';

/** The member's devices, loaded when the dialog opens, and again on `retry`. */
export function useMemberDevices(rest: RestClient, member: number) {
  const [devices, setDevices] = useState<Loaded<Device[]>>({ state: 'loading' });
  const load = useCallback(() => {
    setDevices({ state: 'loading' });
    listMemberDevices(rest, member).then(
      (result) => {
        if (result.ok) {
          setDevices({ state: 'loaded', value: result.value });
        } else {
          const { ok: _, ...failure } = result;
          setDevices({ state: 'failed', failure });
        }
      },
      () => setDevices({ state: 'failed', failure: { reason: 'unexpected' } }),
    );
  }, [rest, member]);
  useEffect(load, [load]);
  return { devices, retry: load };
}

export interface RecoveryDevicesProps {
  readonly member: Member;
  readonly devices: Loaded<Device[]>;
  retry(): void;
}

export function RecoveryDevices({ member, devices, retry }: RecoveryDevicesProps) {
  const { t } = useI18n();
  const name = member.nickname;
  if (devices.state === 'loading') {
    return (
      <p className="note" role="status">
        {t('recoveryLinks.devicesLoading', { name })}
      </p>
    );
  }
  if (devices.state === 'failed') {
    return (
      <p className="note note--error" role="alert">
        {t('recoveryLinks.devicesFailed', { name, reason: failureMessage(t, devices.failure) })}{' '}
        <button type="button" className="text-button" onClick={retry}>
          {t('admin.retry')}
        </button>
      </p>
    );
  }
  return <DeviceActivity name={name} devices={devices.value} />;
}

function DeviceActivity({ name, devices }: { name: string; devices: readonly Device[] }) {
  const { t, locale } = useI18n();
  const { clock } = useServices();
  const now = Math.floor(clock.now() / 1000);
  const date = useDayFormat(locale);
  const latest = lastActive(devices);
  const when = latest?.lastSeenAt === undefined ? undefined : whenActive(t, latest.lastSeenAt, now);
  return (
    <>
      <h3 className="admin-heading">{t('recoveryLinks.devices', { name })}</h3>
      {devices.length === 0 ? (
        <p className="note">{t('recoveryLinks.noDevices', { name })}</p>
      ) : (
        <ul className="recovery-devices">
          {devices.map((device) => (
            <li key={device.id} className="recovery-devices__item">
              <span>{device.label ?? t('recoveryLinks.unnamed')}</span>
              <span className="recovery-devices__when">
                {activityText(t, device, { now, date })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {isRecent(latest, now) && when !== undefined ? (
        <p className="note note--error" role="alert">
          {t('recoveryLinks.recent', { name, when })}
        </p>
      ) : null}
    </>
  );
}

/** A day the server gives as 00:00 UTC, as a date in the reader's language. */
function useDayFormat(locale: string): (seconds: number) => string {
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    return (seconds: number) => format.format(new Date(seconds * 1000));
  }, [locale]);
}
