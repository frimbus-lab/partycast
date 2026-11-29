// Watching a video from wherever it is offered, the sidebar or the voice view: watching it
// opens the voice view on its server, a fifth is refused with the reason shown there, and
// whether the member is in that server's voice view at all.

import { useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import { useVoiceView } from '../hooks';
import { MAX_WATCHED } from '../videos';

/** Whether the main area of the server at `origin` shows the voice view now. */
export function useVoiceShown(origin: string): boolean {
  const { voice, navigation } = useServices();
  const view = useVoiceView();
  const shown = useSyncExternalStore(navigation.subscribe, () => navigation.voiceView(origin));
  return shown && view.phase !== 'idle' && voice.isIn(origin);
}

/**
 * Watching the video `key` on the server at `origin`, or stopping. A video watched while
 * the voice view is hidden plays nowhere, so pressing it then shows the view again rather
 * than stopping it.
 */
export function useWatchToggle(origin: string, key: string) {
  const { voice, navigation } = useServices();
  const { watching } = useVoiceView().watch;
  const shown = useVoiceShown(origin);
  const listed = watching.includes(key);
  const toggle = () => {
    // Refused or not, the voice view opens: it shows the video, or why it could not.
    if (!listed || shown) {
      voice.videos.watch(key, !listed);
    }
    navigation.showVoice(origin, true);
  };
  return { watched: listed && shown, full: !listed && watching.length >= MAX_WATCHED, toggle };
}
