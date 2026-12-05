// Settings > Voice & Video: the microphone, speakers and camera, each "System default"
// first, which follows the operating system, or a device the person picks, remembered by
// its id and label. A remembered device that is not connected stays chosen, and a note
// says the system default is used meanwhile; nothing pops up. Background blur sits under
// the camera.

import { useId } from 'react';

import {
  DEVICE_KINDS,
  type DeviceKind,
  isSystemEntry,
  type RememberedDevice,
  type Resolution,
  resolveDevice,
} from '../../shared/devices';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { Select } from '../ui/controls';
import { Skeleton } from '../ui/placeholders';
import { BlurSetting } from '../voice/BlurSetting';
import { InputSettings } from '../voice/InputSettings';
import { SoundSettings } from '../voice/SoundSettings';
import type { ListedDevice } from './media';
import { useDevices } from './useDevices';

type Change = ReturnType<typeof useSettingChange>['change'];

export function VoiceSection() {
  const { t } = useI18n();
  const { media } = useServices();
  const list = useDevices(media);
  const { settings, failed, change } = useSettingChange();
  return (
    <>
      <p className="user-settings__lede">{t('settings.voice.lede')}</p>
      {list.loading ? (
        <Skeleton kind="row" label={t('settings.voice.loading')} count={3} />
      ) : (
        DEVICE_KINDS.map((kind) => (
          <DevicePicker
            key={kind}
            kind={kind}
            choice={{
              remembered: settings.devices[kind],
              options: choices(kind, list.devices),
              denied: list.denied[kind],
            }}
            change={change}
          />
        ))
      )}
      <BlurSetting />
      <InputSettings />
      <SoundSettings />
      {failed ? <FieldError text={t('settings.voice.failed')} /> : null}
    </>
  );
}

/** The devices of `kind` people can choose: not Chromium's own default entries. */
function choices(kind: DeviceKind, devices: readonly ListedDevice[]): ListedDevice[] {
  return devices.filter((device) => device.kind === kind && !isSystemEntry(device));
}

interface Choice {
  readonly remembered: RememberedDevice | null;
  readonly options: readonly ListedDevice[];
  /** PartyCast may not use this kind, so the system does not name its devices. */
  readonly denied: boolean;
}

interface PickerProps {
  readonly kind: DeviceKind;
  readonly choice: Choice;
  readonly change: Change;
}

function DevicePicker({ kind, choice, change }: PickerProps) {
  const { t } = useI18n();
  const ids = { select: useId(), notes: useId() };
  const resolution = resolveDevice(choice.remembered, choice.options);
  const found = resolution.via === 'id' || resolution.via === 'label';
  const pick = (deviceId: string) => {
    const device = choice.options.find((option) => option.deviceId === deviceId);
    const chosen = device ? { id: device.deviceId, label: device.label } : null;
    void change((current) => ({ devices: { ...current.devices, [kind]: chosen } }));
  };
  const notes = { id: ids.notes, kind, resolution, denied: choice.denied };
  return (
    <div className="user-settings__field" data-setting={kind}>
      <label className="field-label" htmlFor={ids.select}>
        {t(`settings.voice.${kind}`)}
      </label>
      <Select
        id={ids.select}
        value={found ? resolution.device.deviceId : (choice.remembered?.id ?? '')}
        aria-describedby={hasNotes(notes) ? ids.notes : undefined}
        onChange={({ target }) => pick(target.value)}
      >
        <DeviceOptions options={choice.options} resolution={resolution} />
      </Select>
      <DeviceNotes notes={notes} />
    </div>
  );
}

interface Notes {
  readonly id: string;
  readonly kind: DeviceKind;
  readonly resolution: Resolution;
  readonly denied: boolean;
}

const hasNotes = (notes: Notes) => notes.denied || notes.resolution.via === 'missing';

/** Why the devices have no names, and that a remembered device is not connected. */
function DeviceNotes({ notes }: { notes: Notes }) {
  const { t } = useI18n();
  const { resolution } = notes;
  if (!hasNotes(notes)) {
    return null;
  }
  return (
    <div id={notes.id}>
      {notes.denied ? (
        <p className="note note--error" role="alert">
          {t(`settings.voice.denied.${notes.kind}`)}
        </p>
      ) : null}
      {resolution.via === 'missing' ? (
        <p className="field-hint">
          {t('settings.voice.missing', { label: labelOf(t, resolution.remembered.label) })}
        </p>
      ) : null}
    </div>
  );
}

/** A device's label, or a name for one the system does not name. */
function labelOf(t: Translate, label: string): string {
  return label === '' ? t('settings.voice.unknown') : label;
}

/** "System default", each device, and a remembered device that is not connected. */
function DeviceOptions(props: { options: readonly ListedDevice[]; resolution: Resolution }) {
  const { t } = useI18n();
  const { resolution } = props;
  return (
    <>
      <option value="">{t('settings.voice.systemDefault')}</option>
      {props.options.map((device, index) => (
        <option key={device.deviceId} value={device.deviceId}>
          {device.label || t('settings.voice.unnamed', { number: index + 1 })}
        </option>
      ))}
      {resolution.via === 'missing' ? (
        <option value={resolution.remembered.id}>
          {t('settings.voice.notConnected', { label: labelOf(t, resolution.remembered.label) })}
        </option>
      ) : null}
    </>
  );
}
