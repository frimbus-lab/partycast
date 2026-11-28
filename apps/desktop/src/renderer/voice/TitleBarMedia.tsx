// "Sharing your screen" and "Camera on", each with its Stop, in the title bar while on:
// everywhere in the app, User Settings and the join screens included, a live capture can
// be seen and ended (ADR 0008).

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useVoiceView } from './hooks';

export function TitleBarMedia() {
  const { t } = useI18n();
  const { voice } = useServices();
  const { share, camera } = useVoiceView();
  const run = (action: () => Promise<void>) => () => {
    action().catch((error: unknown) => console.error('Could not stop the capture', error));
  };
  return (
    <>
      {share.state === 'off' ? null : (
        <Capture
          text={t(share.state === 'starting' ? 'voice.share.starting' : 'voice.share.titleBar')}
          stop={{ label: t('voice.share.stop'), run: run(() => voice.stopSharing()) }}
        />
      )}
      {camera.state === 'off' ? null : (
        <Capture
          text={t(CAMERA_TEXT[camera.state])}
          // Turning off already: the device stays shown until it is released.
          stop={
            camera.state === 'stopping'
              ? undefined
              : { label: t('voice.camera.off'), run: run(() => voice.cameraOff()) }
          }
        />
      )}
    </>
  );
}

const CAMERA_TEXT = {
  starting: 'voice.camera.starting',
  on: 'voice.camera.titleBar',
  stopping: 'voice.camera.stopping',
} as const;

interface Stop {
  readonly label: string;
  readonly run: () => void;
}

/** One live capture: what it is, and the button that stops it, unless it is stopping. */
function Capture({ text, stop }: { text: string; stop: Stop | undefined }) {
  return (
    <div className="title-bar__share">
      <span className="title-bar__share-text">{text}</span>
      {stop ? (
        <button type="button" className="title-bar__stop" onClick={stop.run}>
          {stop.label}
        </button>
      ) : null}
    </div>
  );
}
