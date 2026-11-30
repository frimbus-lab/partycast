// The button that watches someone's screen share or camera, or stops: a LIVE badge for a
// share, a camera for a camera. At four videos watched it stays focusable but says why it
// does nothing new; pressing it shows that reason in the voice view.

import type { ReactNode } from 'react';

import { useI18n } from '../../i18n/context';
import { Tooltip } from '../../ui/Tooltip';
import { CameraIcon } from '../../ui/voice-icons';
import { MAX_WATCHED, parseVideoKey } from '../videos';
import { useWatchToggle } from './useWatch';

export interface WatchVideoProps {
  /** The server the video is on. */
  readonly origin: string;
  readonly video: { readonly key: string; readonly label: string };
  /** What the button shows; the LIVE badge or the camera when absent. */
  readonly children?: ReactNode;
}

export function WatchVideoButton({ origin, video, children }: WatchVideoProps) {
  const { t } = useI18n();
  const watch = useWatchToggle(origin, video.key);
  const { kind } = parseVideoKey(video.key);
  const label = t(watch.watched ? 'voice.watch.stop' : 'voice.watch.watch', { video: video.label });
  const title = watch.full ? t('voice.watch.full', { count: MAX_WATCHED }) : label;
  return (
    <Tooltip content={title}>
      <button
        type="button"
        className={`watch-video watch-video--${kind}${children ? ' watch-video--named' : ''}`}
        aria-pressed={watch.watched}
        aria-disabled={watch.full || undefined}
        aria-label={label}
        onClick={watch.toggle}
      >
        {children ?? (kind === 'screen' ? t('voice.view.live') : <CameraIcon />)}
      </button>
    </Tooltip>
  );
}
