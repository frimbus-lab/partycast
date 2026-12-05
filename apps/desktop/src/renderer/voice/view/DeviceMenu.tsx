// A small menu beside the dock's microphone, speakers and camera buttons: switch to another
// device mid-call, turn background blur on or off (the camera's), or open the voice
// settings. A choice is stored in the settings, as Settings > Voice & Video stores it, and
// the voice session follows it.

import { useState } from 'react';

import { type DeviceKind, isSystemEntry, type RememberedDevice } from '../../../shared/devices';
import { useServices } from '../../app/services';
import type { ListedDevice } from '../../devices/media';
import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import type { SettingsClient } from '../../settings/settings-client';
import { useSettings } from '../../store/hooks';
import { useMenuOpen } from '../../ui/DropdownMenu';
import { ChevronDownIcon } from '../../ui/icons';
import { Menu, type MenuEntry } from '../../ui/Menu';
import { Tooltip } from '../../ui/Tooltip';

type Changer = Pick<SettingsClient, 'changeFrom'>;

export function DeviceMenu({ kind }: { kind: DeviceKind }) {
  const { t } = useI18n();
  const menu = useMenuOpen();
  const [listed, list] = useListedDevices();
  const entries = useEntries(kind, listed);
  const label = t(`voice.view.devices.${kind}`);
  return (
    <>
      <Tooltip content={label}>
        <button
          type="button"
          className="icon-button voice-dock__more"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={menu.at !== undefined}
          onClick={(event) => menu.toggle(event.currentTarget, list)}
        >
          <ChevronDownIcon />
        </button>
      </Tooltip>
      {menu.at ? <Menu options={{ label, entries, at: menu.at, close: menu.close }} /> : null}
    </>
  );
}

/** The devices connected, as last listed, and listing them again; none if that fails. */
function useListedDevices() {
  const { media } = useServices();
  const [listed, setListed] = useState<readonly ListedDevice[]>([]);
  const list = () =>
    media.list().then(setListed, (error: unknown) => {
      console.error('Could not list the media devices', error);
      setListed([]);
    });
  return [listed, list] as const;
}

/** The system default, each device of `kind` connected, blur for a camera, and settings. */
function useEntries(kind: DeviceKind, listed: readonly ListedDevice[]): MenuEntry[] {
  const { t } = useI18n();
  const { settings, overlays } = useServices();
  const current = useSettings(settings);
  const chosen = current.devices[kind];
  const choose = (device: RememberedDevice | null) => {
    settings
      .changeFrom((current) => ({ devices: { ...current.devices, [kind]: device } }))
      .catch((error: unknown) => console.error(`Could not change the ${kind}`, error));
  };
  const devices = listed.filter((device) => device.kind === kind && !isSystemEntry(device));
  const entry = (key: string, label: string, device: RememberedDevice | null) =>
    radio({ key, label, checked: (chosen?.id ?? null) === (device?.id ?? null) }, () =>
      choose(device),
    );
  return [
    { kind: 'heading', key: 'heading', label: t(`voice.view.devices.${kind}`) },
    entry('default', t('voice.view.devices.default'), null),
    ...devices.map((device) =>
      entry(device.deviceId, deviceLabel(t, device), { id: device.deviceId, label: device.label }),
    ),
    ...(kind === 'camera' ? [blurEntry(t, current.voice.cameraBlur, settings)] : []),
    { kind: 'separator', key: 'separator' },
    {
      kind: 'item',
      key: 'settings',
      label: t('voice.view.settings'),
      select: () => overlays.openSettings('voice'),
    },
  ];
}

/** Background blur, on or off (ADR 0037). */
function blurEntry(t: Translate, on: boolean, settings: Changer): MenuEntry {
  const select = () => {
    settings
      .changeFrom(({ voice }) => ({ voice: { ...voice, cameraBlur: !voice.cameraBlur } }))
      .catch((error: unknown) => console.error('Could not change background blur', error));
  };
  return { kind: 'checkbox', key: 'blur', label: t('voice.blur.menu'), checked: on, select };
}

function radio(entry: { key: string; label: string; checked: boolean }, select: () => void) {
  return { kind: 'radio', ...entry, select } as const;
}

const deviceLabel = (t: Translate, device: ListedDevice) =>
  device.label || t('voice.view.devices.unnamed');
