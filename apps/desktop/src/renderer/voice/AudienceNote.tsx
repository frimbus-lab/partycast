// Who watches the member's screen share, while it is live (voice.md §7): how many, with a
// badge, and their names; and, plainly, when nobody does yet. Only the sharer sees it.

import { useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { VoiceView } from './voice-view';

export function AudienceNote({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const names = useAudienceNames(view);
  if (names.length === 0) {
    return <p className="audience audience--nobody">{t('voice.audience.nobody')}</p>;
  }
  return (
    <p className="audience">
      <span className="audience__count">{t('voice.audience.count', { count: names.length })}</span>
      <span className="audience__names">{names.join(', ')}</span>
    </p>
  );
}

/** The nicknames of those watching, as the server of the voice channel lists them. */
function useAudienceNames(view: VoiceView): string[] {
  const { t } = useI18n();
  const { connections } = useServices();
  const { audience } = view.watch;
  const joined = useSyncExternalStore(connections.subscribe, () => {
    const members = view.channel && connections.get(view.channel.origin)?.getState().members;
    return audience.map((id) => members?.get(id)?.nickname ?? t('admin.someone')).join('\n');
  });
  return joined === '' ? [] : joined.split('\n');
}
