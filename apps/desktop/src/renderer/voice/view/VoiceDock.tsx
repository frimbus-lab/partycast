// The voice controls docked at the foot of the voice view, in a row of their own so they
// never cover a stream: microphone, speakers, the voice settings, sharing the screen and
// the camera.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { SlidersIcon } from '../../ui/voice-icons';
import { CameraButton } from '../CameraControls';
import { useVoiceView } from '../hooks';
import { ShareButton } from '../ShareControls';
import { DeafenButton, MuteButton } from '../VoicePanel';

export function VoiceDock() {
  const { t } = useI18n();
  const view = useVoiceView();
  return (
    <fieldset className="voice-dock">
      <legend className="visually-hidden">{t('voice.view.controls')}</legend>
      <MuteButton view={view} />
      <DeafenButton deafened={view.selfDeaf} />
      <SettingsButton />
      <span className="voice-dock__divider" aria-hidden="true" />
      <ShareButton view={view} />
      <CameraButton view={view} />
    </fieldset>
  );
}

/** The Voice & Video section of the User Settings. */
function SettingsButton() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const label = t('voice.view.settings');
  return (
    <button
      type="button"
      className="icon-button voice-panel__button"
      aria-label={label}
      title={label}
      onClick={() => overlays.openSettings('voice')}
    >
      <SlidersIcon />
    </button>
  );
}
