// What the share picker works out from the person's choices: the kind of source it opens
// at, what each quality preset costs to send, and the line that sums the choice up.

import {
  type CaptureKind,
  type CaptureSource,
  SHARE_PRESETS,
  type ShareQuality,
} from '../../shared/capture';
import type { Translate } from '../i18n/types';

/** The tabs, windows first: games and applications are windows. */
export const KINDS: readonly CaptureKind[] = ['window', 'screen'];

/** The tab the picker opens at: windows, unless there are none to share. */
export function firstKind(sources: readonly CaptureSource[]): CaptureKind {
  return sources.some((source) => source.kind === 'window') ? 'window' : 'screen';
}

/** The source the picker starts at: the first window, most likely what is played, or screen. */
export function firstSource(sources: readonly CaptureSource[]): CaptureSource | undefined {
  const kind = firstKind(sources);
  return sources.find((source) => source.kind === kind);
}

/** A preset's cost: megabits per second, gigabytes uploaded an hour, and the upload it needs. */
export function presetCost(quality: ShareQuality) {
  const { bitrate } = SHARE_PRESETS[quality];
  const tenths = (value: number) => Math.round(value * 10) / 10;
  return {
    mbps: bitrate / 1e6,
    hourly: tenths((bitrate * 3600) / 8 / 1e9),
    /** A quarter more than the stream, for the rest of the connection's traffic. */
    upload: Math.round((bitrate * 1.25) / 1e6),
  };
}

/** "Hades II · 8 Mbps · 1080p60", or what is still missing. */
export function summary(t: Translate, source: CaptureSource | undefined, quality: ShareQuality) {
  if (!source) {
    return t('voice.picker.nothingChosen');
  }
  const { height, frameRate } = SHARE_PRESETS[quality];
  return t('voice.picker.summary', {
    source: source.name,
    mbps: presetCost(quality).mbps,
    height: String(height),
    rate: String(frameRate),
  });
}
