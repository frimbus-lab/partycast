// User Settings → Devices (ADR 0031): this device and each linked one, merged from every
// server by the main process, with rename and sign out; linking a new device; and what
// linked devices left for this one to see (ADR 0032). Every change is confirmed in a
// native dialog the main process draws, so a press here only asks; the line under the
// list says what it came to, server by server.

import { useState } from 'react';

import type { DeviceAction, LinkedDevice } from '../../shared/linked-devices';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { LinkPanel } from '../linking/LinkPanel';
import { DeviceRow } from './DeviceRow';
import { actionText, canSignOut, type DeviceActionKind, deviceName } from './device-text';
import { Notices } from './Notices';
import { type LoadedDevices, useLinkedDevices } from './useLinkedDevices';

export function DevicesSection() {
  const { t } = useI18n();
  const { devices, notices, refresh, retry } = useLinkedDevices();
  return (
    <>
      <p className="user-settings__lede">{t('myDevices.lede')}</p>
      <div data-setting="linkedDevices">
        <Devices devices={devices} refresh={refresh} retry={retry} />
      </div>
      <LinkPanel />
      <Notices notices={notices} />
    </>
  );
}

interface DevicesProps {
  readonly devices: LoadedDevices;
  refresh(): void;
  retry(): void;
}

function Devices({ devices, refresh, retry }: DevicesProps) {
  const { t } = useI18n();
  if (devices.state === 'loading') {
    return (
      <p className="note" role="status">
        {t('myDevices.loading')}
      </p>
    );
  }
  if (devices.state === 'failed') {
    return (
      <p className="note note--error" role="alert">
        {t('myDevices.failed')}{' '}
        <button type="button" className="text-button" onClick={retry}>
          {t('myDevices.retry')}
        </button>
      </p>
    );
  }
  return <DeviceList list={devices.value.devices} refresh={refresh} />;
}

/** What the last action came to, and the devices the signed-out one had linked. */
interface Report {
  readonly text: string;
  readonly device: string;
  readonly children: readonly LinkedDevice[];
}

function DeviceList({ list, refresh }: { list: readonly LinkedDevice[]; refresh(): void }) {
  const { t } = useI18n();
  const [report, setReport] = useState<Report>();
  const actions = useDeviceActions(list, { report: setReport, refresh });
  return (
    <>
      <ul className="admin-list my-devices" aria-label={t('settings.sections.devices')}>
        {list.map((device) => (
          <DeviceRow key={device.ref} device={device} list={list} actions={actions} />
        ))}
      </ul>
      <ReportNote report={report} signOut={actions.signOut} />
    </>
  );
}

export interface DeviceActions {
  /** The device being acted on, while the main process asks and acts. */
  readonly busy: string | null;
  rename(device: LinkedDevice, label: string): Promise<void>;
  signOut(device: LinkedDevice): Promise<void>;
}

interface ActionPorts {
  report(report: Report): void;
  refresh(): void;
}

function useDeviceActions(list: readonly LinkedDevice[], ports: ActionPorts): DeviceActions {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [busy, setBusy] = useState<string | null>(null);
  const run = (device: LinkedDevice, kind: DeviceActionKind, call: () => Promise<DeviceAction>) => {
    setBusy(device.ref);
    const name = deviceName(t, device);
    return call()
      .then(
        (result) => ports.report(reportOf(t, { kind, device, list }, result)),
        (error: unknown) => {
          console.error('Could not change the device', error);
          ports.report({ text: t('myDevices.actionFailed'), device: name, children: [] });
        },
      )
      .finally(() => {
        setBusy(null);
        ports.refresh();
      });
  };
  return {
    busy,
    rename: (device, label) =>
      run(device, 'rename', () => bridge.devices.rename(device.ref, label)),
    signOut: (device) =>
      device.current
        ? run(device, 'signOut', () => bridge.devices.signOut())
        : run(device, 'revoke', () => bridge.devices.revoke(device.ref)),
  };
}

interface Acted {
  readonly kind: DeviceActionKind;
  readonly device: LinkedDevice;
  readonly list: readonly LinkedDevice[];
}

/** What an action came to and, once a device is signed out, the ones it linked. */
function reportOf(t: Translate, { kind, device, list }: Acted, result: DeviceAction): Report {
  const name = deviceName(t, device);
  const revoked = kind === 'revoke' && result.outcome === 'done';
  const children = revoked
    ? list.filter((other) => other.linkedBy === device.ref && canSignOut(other, list))
    : [];
  return { text: actionText(t, { kind, device: name }, result), device: name, children };
}

function ReportNote({
  report,
  signOut,
}: {
  report: Report | undefined;
  signOut(d: LinkedDevice): void;
}) {
  const { t } = useI18n();
  const children = report?.children ?? [];
  const names = children.map((child) => deviceName(t, child));
  return (
    <div className="my-devices__report">
      <p className="note" role="status">
        {report?.text}
      </p>
      {report && children.length > 0 ? (
        <>
          <p className="field-hint">
            {t('myDevices.children', { device: report.device, devices: names.join(', ') })}
          </p>
          <div className="user-settings__actions">
            {children.map((child, index) => (
              <button
                key={child.ref}
                type="button"
                className="button button--small button--danger"
                onClick={() => signOut(child)}
              >
                {t('myDevices.signOutLabel', { device: names[index] ?? '' })}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
