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
import { ChevronDownIcon } from '../../ui/icons';
import { Menu, type MenuEntry, type MenuPlacement } from '../../ui/Menu';

type AudioKind = 'microphone' | 'speaker';

export function DeviceMenu({ kind }: { kind: AudioKind }) {
  const { t } = useI18n();
  const { media } = useServices();
  const [open, setOpen] = useState<{ at: MenuPlacement; listed: readonly ListedDevice[] }>();
  const entries = useEntries(kind, open?.listed ?? []);
  const label = t(`voice.view.devices.${kind}`);
  const show = (button: HTMLElement) => {
    const { left, top } = button.getBoundingClientRect();
    media
      .list()
      .then((listed) => setOpen({ at: { x: left, y: top }, listed }))
      .catch((error: unknown) => {
        console.error('Could not list the media devices', error);
        setOpen({ at: { x: left, y: top }, listed: [] });
      });
  };
  return (
    <>
      <button
        type="button"
        className="icon-button voice-dock__more"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open !== undefined}
        title={label}
        onClick={(event) => show(event.currentTarget)}
      >
        <ChevronDownIcon />
      </button>
      {open ? (
        <Menu options={{ label, entries, at: open.at, close: () => setOpen(undefined) }} />
      ) : null}
    </>
  );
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
  return [
    { kind: 'heading', key: 'heading', label: t(`voice.view.devices.${kind}`) },
    radio(
      { key: 'default', label: t('voice.view.devices.default'), checked: chosen === null },
      () => choose(null),
    ),
    ...devices.map((device) =>
      radio(
        {
          key: device.deviceId,
          label: deviceLabel(t, device),
          checked: chosen?.id === device.deviceId,
        },
        () => choose({ id: device.deviceId, label: device.label }),
      ),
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
