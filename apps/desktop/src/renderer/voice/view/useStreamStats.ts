// The statistics of the videos watched, measured every two seconds while any is, and
// whether together they look like more than the connection sustains.

import { useServices } from '../../app/services';
import { useVoiceView } from '../hooks';
import { NO_STREAM_STATS, type StreamStats, strained, type VideoStats } from '../stream-stats';
import { usePolled } from '../usePolled';

export interface WatchedStats {
  readonly videos: ReadonlyMap<string, VideoStats>;
  /** The downlink looks strained, at this many megabits per second. */
  readonly strained: { readonly rate: number } | undefined;
}

export function useStreamStats(active: boolean): WatchedStats {
  const stats = useMeasured(active);
  const { watching } = useVoiceView().watch;
  const { downlink } = stats;
  return {
    videos: stats.videos,
    strained: strained(downlink, watching.length)
      ? { rate: Math.round(downlink.bitrate / 100_000) / 10 }
      : undefined,
  };
}

function useMeasured(active: boolean): StreamStats {
  const { voice } = useServices();
  return usePolled(active, () => voice.videos.measure(), NO_STREAM_STATS);
}
