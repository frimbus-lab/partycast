// The member's camera from the voice panel: the button that turns it on or off, only
// on their click, and a small mirrored preview of what it sends while it is on, blurred
// when blur is on (ADR 0037), with a calm note when blur cannot keep up.

import { useEffect, useRef } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { Tooltip } from '../ui/Tooltip';
import { CameraIcon, CameraOffIcon } from '../ui/voice-icons';
import type { VoiceView } from './voice-session';

/** Turn on camera, or off; offered only when the server lets the member publish one. */
export function CameraButton({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { allowed, state } = view.camera;
  if (!allowed) {
    return null;
  }
  const on = state !== 'off';
  const toggle = () => {
    (on ? voice.cameraOff() : voice.cameraOn()).catch((error: unknown) => {
      console.error('Could not change the camera', error);
    });
  };
  return (
    <Tooltip content={on ? t('voice.camera.off') : t('voice.camera.on')}>
      <button
        type="button"
        className="icon-button voice-panel__button"
        aria-pressed={on}
        aria-label={t('voice.camera.on')}
        disabled={view.phase !== 'connected' || state === 'stopping'}
        onClick={toggle}
      >
        {on ? <CameraIcon /> : <CameraOffIcon />}
      </button>
    </Tooltip>
  );
}

/** What the camera sends, mirrored as in a mirror, while it is on. */
export function CameraPreview({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const video = useRef<HTMLVideoElement>(null);
  const { state } = view.camera;
  useEffect(() => {
    const element = video.current;
    return element && state === 'on' ? voice.preview('camera', element) : undefined;
  }, [voice, state]);
  if (state === 'off' || state === 'stopping') {
    return null;
  }
  if (state === 'starting') {
    return <p className="voice-panel__sharing">{t('voice.camera.starting')}</p>;
  }
  return (
    <>
      <video
        ref={video}
        className="voice-panel__preview"
        autoPlay
        playsInline
        muted
        aria-label={t('voice.camera.preview')}
      />
      {/* Announced politely: the camera works, only choppily; turning blur off is theirs. */}
      <p className="voice-panel__health" role="status">
        {view.camera.blurSlow ? t('voice.blur.slow') : null}
      </p>
    </>
  );
}

/**
 * Turns background blur off, after blur kept the camera off; the member then turns the
 * camera on again themselves (ADR 0037).
 */
export function TurnOffBlurButton() {
  const { t } = useI18n();
  const { settings, voice } = useServices();
  const turnOff = () => {
    settings
      .changeFrom(({ voice: current }) => ({ voice: { ...current, cameraBlur: false } }))
      .then(
        () => voice.dismiss(),
        (error: unknown) => console.error('Could not turn off background blur', error),
      );
  };
  return (
    <button type="button" className="text-button" onClick={turnOff}>
      {t('voice.blur.turnOff')}
    </button>
  );
}
