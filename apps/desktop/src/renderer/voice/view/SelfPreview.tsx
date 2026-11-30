// The member's own screen share, as they send it, while it is live: small, in a column of
// its own beside the people or streams so it covers none of them, always silent so they
// never hear themselves back, and collapsible to a button in the header, since it competes
// for room with what they watch. It shows the local track, so it costs no encode and no bandwidth, and a
// black frame from a game in exclusive full screen shows here too, which is the point.

import { useEffect, useRef } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { useVoiceView } from '../hooks';

export function SelfPreview() {
  const { t } = useI18n();
  const view = useVoiceView();
  if (view.share.state !== 'on' || view.watch.previewHidden) {
    return null;
  }
  return (
    <aside className="self-preview" aria-label={t('voice.preview.title')}>
      <div className="self-preview__head">
        <span className="self-preview__title">{t('voice.preview.title')}</span>
        <PreviewToggle />
      </div>
      <PreviewVideo />
    </aside>
  );
}

/** Hides the preview, or, in the header while it is hidden, shows it again. */
export function PreviewToggle() {
  const { t } = useI18n();
  const { voice } = useServices();
  const view = useVoiceView();
  if (view.share.state !== 'on') {
    return null;
  }
  const hidden = view.watch.previewHidden;
  return (
    <button
      type="button"
      className={hidden ? 'button button--small' : 'text-button'}
      aria-expanded={!hidden}
      onClick={() => voice.videos.setPreviewHidden(!hidden)}
    >
      {hidden ? t('voice.preview.show') : t('voice.preview.hide')}
    </button>
  );
}

function PreviewVideo() {
  const { t } = useI18n();
  const { voice } = useServices();
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    return element ? voice.preview('screen', element) : undefined;
  }, [voice]);
  return (
    <>
      <video
        ref={video}
        className="self-preview__video"
        autoPlay
        playsInline
        muted
        aria-label={t('voice.preview.title')}
      />
      <p className="self-preview__note">{t('voice.preview.note')}</p>
    </>
  );
}
