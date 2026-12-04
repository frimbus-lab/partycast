// The member's devices and when each was last active, in the recovery link dialog, with a
// warning when one may have been online in the last 14 days (ADR 0034): someone who lost
// every device would not have been.

import type { Device, Member } from '@partycast/protocol';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { activityText, isRecent, lastActive, whenActive } from './recovery-activity';
import type { Loaded } from './useAdminData';
import { DevicesLoading, useDayFormat } from './useMemberDevices';

export interface RecoveryDevicesProps {
  readonly member: Member;
  readonly devices: Loaded<Device[]>;
  retry(): void;
}

export function RecoveryDevices({ member, devices, retry }: RecoveryDevicesProps) {
  const { t } = useI18n();
  const name = member.nickname;
  const words = {
    loading: t('recoveryLinks.devicesLoading', { name }),
    failed: (reason: string) => t('recoveryLinks.devicesFailed', { name, reason }),
  };
  return (
    <DevicesLoading devices={devices} words={words} retry={retry}>
      {(list) => <DeviceActivity name={name} devices={list} />}
    </DevicesLoading>
  );
}

function DeviceActivity({ name, devices }: { name: string; devices: readonly Device[] }) {
  const { t } = useI18n();
  const { clock } = useServices();
  const now = Math.floor(clock.now() / 1000);
  const date = useDayFormat();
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
