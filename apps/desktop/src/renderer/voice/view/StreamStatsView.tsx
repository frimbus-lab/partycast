// How a stream is arriving: a signal mark rated good, fair or poor by its loss, whose
// button opens the numbers behind it over the picture: bitrate, size, frame rate and loss.

import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { Tooltip } from '../../ui/Tooltip';
import { SignalIcon } from '../../ui/voice-icons';
import type { VideoStats } from '../stream-stats';

export interface StatsButtonProps {
  readonly video: string;
  readonly stats: VideoStats | undefined;
  readonly open: { readonly open: boolean; toggle(): void };
}

export function StatsButton({ video, stats, open }: StatsButtonProps) {
  const { t } = useI18n();
  const level = stats?.level ?? 'measuring';
  const label = t('voice.stream.quality', { video, level: t(`voice.stream.levels.${level}`) });
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="icon-button stream-bar__button stream-bar__signal"
        data-level={level}
        aria-expanded={open.open}
        aria-label={label}
        onClick={open.toggle}
      >
        <SignalIcon />
      </button>
    </Tooltip>
  );
}

export function StatsPanel({ stats }: { stats: VideoStats | undefined }) {
  const { t } = useI18n();
  return (
    <dl className="stream-stats">
      {statsRows(t, stats).map(([term, value]) => (
        <div key={term} className="stream-stats__row">
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function statsRows(t: Translate, stats: VideoStats | undefined): [string, string][] {
  const none = t('voice.stream.none');
  const { bitrate, width, height, frameRate, loss } = stats ?? {};
  const tenths = (value: number) => Math.round(value * 10) / 10;
  return [
    [
      t('voice.stream.bitrate'),
      bitrate === undefined ? none : t('voice.stream.mbps', { value: tenths(bitrate / 1e6) }),
    ],
    [
      t('voice.stream.size'),
      width && height
        ? t('voice.stream.pixels', { width: String(width), height: String(height) })
        : none,
    ],
    [
      t('voice.stream.frameRate'),
      frameRate === undefined ? none : t('voice.stream.fps', { value: Math.round(frameRate) }),
    ],
    [
      t('voice.stream.loss'),
      loss === undefined ? none : t('voice.stream.percent', { value: tenths(loss * 100) }),
    ],
  ];
}
