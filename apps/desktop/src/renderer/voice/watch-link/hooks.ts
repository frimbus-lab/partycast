// React access to the member's watch link (watch-link-control.ts), and whether the server
// they share on offers watch links at all.

import { useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import { offersWatchLinks } from '../../store/server-offers';
import type { VoiceView } from '../voice-view';
import type { WatchLinkView } from './watch-link-view';

export function useWatchLink(): WatchLinkView {
  const { voice } = useServices();
  return useSyncExternalStore(voice.watchLink.subscribe, voice.watchLink.getView);
}

/** Whether the server of the voice channel joined offers watch links. */
export function useOffersWatchLinks(view: VoiceView): boolean {
  const { connections } = useServices();
  return useSyncExternalStore(connections.subscribe, () => {
    const connection = view.channel && connections.get(view.channel.origin);
    return connection !== undefined && offersWatchLinks(connection.getState());
  });
}
