// The voice controls docked at the foot of the voice view, in a row of their own so they
// never cover a stream: microphone and speakers, each with a menu of devices, the voice
// settings, sharing the screen and the camera, with its menu of cameras and background
// blur; and, apart from them, leaving voice.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Tooltip } from '../../ui/Tooltip';
import { SlidersIcon } from '../../ui/voice-icons';
import { CameraButton } from '../CameraControls';
import { useVoiceView } from '../hooks';
import { ShareButton } from '../ShareControls';
import { DeafenButton, LeaveButton, MuteButton } from '../VoicePanel';
import { DeviceMenu } from './DeviceMenu';

export function VoiceDock() {
  const { t } = useI18n();
  const view = useVoiceView();
  return (
    <fieldset className="voice-dock">
      <legend className="visually-hidden">{t('voice.view.controls')}</legend>
      <MuteButton view={view} />
      <DeviceMenu kind="microphone" />
      <DeafenButton deafened={view.selfDeaf} />
      <DeviceMenu kind="speaker" />
      <SettingsButton />
      <span className="voice-dock__divider" aria-hidden="true" />
      <ShareButton view={view} />
      <CameraButton view={view} />
      {view.camera.allowed ? <DeviceMenu kind="camera" /> : null}
      <span className="voice-dock__divider" aria-hidden="true" />
      <LeaveButton />
    </fieldset>
  );
}

/** The Voice & Video section of the User Settings. */
function SettingsButton() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const label = t('voice.view.settings');
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="icon-button voice-panel__button"
        aria-label={label}
        onClick={() => overlays.openSettings('voice')}
      >
        <SlidersIcon />
      </button>
    </Tooltip>
  );
}
