// The button that watches someone's screen share or camera, or stops: a LIVE badge for a
// share, a camera for a camera. At four videos watched it stays focusable but says why it
// does nothing new; pressing it shows that reason in the voice view.

import type { ReactNode } from 'react';

import { useI18n } from '../../i18n/context';
import { CameraIcon } from '../../ui/voice-icons';
import { MAX_WATCHED, type VideoKind } from '../videos';

export interface WatchVideoProps {
  readonly video: { readonly label: string; readonly kind: VideoKind };
  readonly watch: { readonly watched: boolean; readonly full: boolean; toggle(): void };
  /** What the button shows; the LIVE badge or the camera when absent. */
  readonly children?: ReactNode;
}

export function WatchVideoButton({ video, watch, children }: WatchVideoProps) {
  const { t } = useI18n();
  const label = t(watch.watched ? 'voice.watch.stop' : 'voice.watch.watch', { video: video.label });
  const title = watch.full ? t('voice.watch.full', { count: MAX_WATCHED }) : label;
  return (
    <button
      type="button"
      className={`watch-video watch-video--${video.kind}${children ? ' watch-video--named' : ''}`}
      aria-pressed={watch.watched}
      aria-disabled={watch.full || undefined}
      aria-label={label}
      title={title}
      onClick={watch.toggle}
    >
      {children ?? (video.kind === 'screen' ? t('voice.view.live') : <CameraIcon />)}
    </button>
  );
}
