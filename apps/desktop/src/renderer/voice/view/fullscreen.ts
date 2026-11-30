// Native full screen for one stream tile. The document is the truth, not React: people
// leave full screen with Escape or the window's own controls without touching the
// button, so `fullscreenchange` is followed into the watch state, never assumed. The tile
// container goes full screen, not the video, so its name and controls stay.

import { type RefObject, useEffect } from 'react';

import { useServices } from '../../app/services';
import { useVoiceView } from '../hooks';

export interface FullscreenControl {
  /** This tile is the document's full-screen element now. */
  readonly active: boolean;
  /** The document allows full screen at all. */
  readonly supported: boolean;
  /** Enters or leaves; must run in a click, which browsers require to enter. */
  toggle(): void;
}

/** Leaving can fail when already leaving or gone; there is nothing more to do then. */
function leave(): void {
  document.exitFullscreen().catch(() => undefined);
}

export function useFullscreen(tile: RefObject<HTMLElement | null>, key: string): FullscreenControl {
  const active = useVoiceView().watch.fullscreen === key;
  useFollowFullscreen(tile, key);
  return {
    active,
    supported: document.fullscreenEnabled === true,
    toggle: () => tile.current && toggleFullscreen(tile.current),
  };
}

/** Keeps the watch state's full-screen video the document's, and leaves when the tile goes. */
function useFollowFullscreen(tile: RefObject<HTMLElement | null>, key: string): void {
  const { voice } = useServices();
  useEffect(() => {
    const element = tile.current;
    const sync = () => {
      const mine = element !== null && document.fullscreenElement === element;
      if (mine || voice.getView().watch.fullscreen === key) {
        voice.videos.setFullscreen(mine ? key : undefined);
      }
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('fullscreenerror', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('fullscreenerror', sync);
      // The stream ended or was removed while full screen: stand down cleanly, rather
      // than leave a black screen for the browser to notice.
      if (element !== null && document.fullscreenElement === element) {
        leave();
      }
    };
  }, [voice, tile, key]);
}

function toggleFullscreen(element: HTMLElement): void {
  if (document.fullscreenElement === element) {
    leave();
    return;
  }
  element.requestFullscreen({ navigationUI: 'hide' }).catch((error: unknown) => {
    console.error('Could not show the stream full screen', error);
  });
}
