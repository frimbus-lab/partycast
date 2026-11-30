// The voice section of the network panel, while the member is in voice on its server:
// the channel, LiveKit's rating of the connection, and the round trip, jitter and loss of
// the audio, measured every two seconds while the panel is open.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { PanelSection, type Row } from '../network/PanelSection';
import { useVoiceView } from './hooks';
import type { VoiceStats } from './room';
import { usePolled } from './usePolled';
import type { VoiceView } from './voice-session';

export { STATS_INTERVAL_MS } from './usePolled';

const NO_STATS: VoiceStats = {};

export function VoiceStatsSection({ origin }: { origin: string }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const view = useVoiceView();
  const here = voice.isIn(origin);
  const stats = usePolled(here, async () => (await voice.stats()) ?? NO_STATS, NO_STATS);
  if (!here) {
    return null;
  }
  return <PanelSection title={t('voice.stats.title')} rows={statsRows(t, view, stats)} />;
}

function statsRows(t: Translate, view: VoiceView, stats: VoiceStats): Row[] {
  const ms = (value: number | undefined) =>
    value === undefined
      ? t('connection.panel.noValue')
      : t('connection.panel.milliseconds', { value: Math.round(value) });
  const percent = (value: number | undefined) =>
    value === undefined
      ? t('connection.panel.noValue')
      : t('voice.stats.percent', { value: Math.round(value * 1000) / 10 });
  return [
    [t('voice.stats.quality'), t(`voice.stats.qualities.${view.quality}`)],
    [t('voice.stats.roundTrip'), ms(stats.roundTrip), 'network-panel__live'],
    [t('voice.stats.jitter'), ms(stats.jitter), 'network-panel__live'],
    [t('voice.stats.sentLoss'), percent(stats.sentLoss), 'network-panel__live'],
    [t('voice.stats.receivedLoss'), percent(stats.receivedLoss), 'network-panel__live'],
  ];
}
