// React access to the member's watch link (watch-link-control.ts), whether the server they
// share on offers watch links at all, and how many guests watch it.

import { useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import { offersWatchLinks } from '../../store/server-offers';
import type { VoiceView } from '../voice-view';
import type { WatchLinkView } from './watch-link-view';

export function useWatchLink(): WatchLinkView {
  const { voice } = useServices();
  return useSyncExternalStore(voice.watchLink.subscribe, voice.watchLink.getView);
}

/**
 * How many guests watch the member's share, as the server announces it in their voice state
 * (`webGuests`, voice.md §8): the same count guests read in the watch room. 0 until the
 * server has announced one.
 */
export function useWebGuests(view: VoiceView): number {
  const { connections } = useServices();
  return useSyncExternalStore(connections.subscribe, () => {
    const state = view.channel && connections.get(view.channel.origin)?.getState();
    const me = state?.me;
    return (me && state.voice.get(me.id)?.webGuests) ?? 0;
  });
}

/** Whether the server of the voice channel joined offers watch links. */
export function useOffersWatchLinks(view: VoiceView): boolean {
  const { connections } = useServices();
  return useSyncExternalStore(connections.subscribe, () => {
    const connection = view.channel && connections.get(view.channel.origin);
    return connection !== undefined && offersWatchLinks(connection.getState());
  });
}
