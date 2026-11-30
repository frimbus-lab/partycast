// A small menu beside the dock's microphone and speakers buttons: switch to another
// microphone or speakers mid-call, or open the voice settings. A choice is stored in the
// settings, as Settings > Voice & Video stores it, and the voice session follows it.

import { useState } from 'react';

import { isSystemEntry, type RememberedDevice } from '../../../shared/devices';
import { useServices } from '../../app/services';
import type { ListedDevice } from '../../devices/media';
import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { useSettings } from '../../store/hooks';
import { useMenuOpen } from '../../ui/DropdownMenu';
import { ChevronDownIcon } from '../../ui/icons';
import { Menu, type MenuEntry } from '../../ui/Menu';
import { Tooltip } from '../../ui/Tooltip';

type AudioKind = 'microphone' | 'speaker';

export function DeviceMenu({ kind }: { kind: AudioKind }) {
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

/** The system default, each device of `kind` connected, and the voice settings. */
function useEntries(kind: AudioKind, listed: readonly ListedDevice[]): MenuEntry[] {
  const { t } = useI18n();
  const { settings, overlays } = useServices();
  const chosen = useSettings(settings).devices[kind];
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
    { kind: 'separator', key: 'separator' },
    {
      kind: 'item',
      key: 'settings',
      label: t('voice.view.settings'),
      select: () => overlays.openSettings('voice'),
    },
  ];
}

function radio(entry: { key: string; label: string; checked: boolean }, select: () => void) {
  return { kind: 'radio', ...entry, select } as const;
}

const deviceLabel = (t: Translate, device: ListedDevice) =>
  device.label || t('voice.view.devices.unnamed');
