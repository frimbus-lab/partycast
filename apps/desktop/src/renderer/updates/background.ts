// What keeps the main process informed while the window may be hidden in the tray (ADR
// 0014): which media is live, for the tray icon and so an update never restarts the app
// during a call; the tray's Mute and Deafen; and leaving voice before the app quits.

import { useEffect, useSyncExternalStore } from 'react';

import type { InputMode } from '../../shared/settings';
import type { MediaActivity } from '../../shared/updates';
import type { Services } from '../app/services';
import type { VoiceView } from '../voice/voice-session';
import { microphoneOpen } from '../voice/voice-view';
import type { UpdatesClient } from './updates-client';

/**
 * Live media in `view`, the microphone live exactly when the voice session opens it, and
 * whether unsent work would be lost to a restart.
 */
export function mediaActivity(
  view: VoiceView,
  inputMode: InputMode,
  unsentWork: boolean,
): MediaActivity {
  return {
    unsentWork,
    voice: view.phase !== 'idle',
    microphone: microphoneOpen(view, inputMode),
    screen: view.share.state !== 'off',
    // Live from the click until the device is released, as the title bar shows it.
    camera: view.camera.state !== 'off',
    // The videos chosen to watch, kept while the voice view gives way to the chat a moment.
    watching: view.watch.watching.length > 0,
    muted: view.selfMute,
    deafened: view.selfDeaf,
  };
}

const sameActivity = (a: MediaActivity, b: MediaActivity) =>
  (Object.keys(a) as (keyof MediaActivity)[]).every((key) => a[key] === b[key]);

/** Drafts, messages not yet sent, and open work such as a join. */
function hasUnsentWork({ drafts, outboxes, pendingWork }: Services): boolean {
  return drafts.hasAny() || outboxes.hasPending() || pendingWork.held();
}

/** Reports each change of live media and unsent work to the main process. */
export function useMediaReporting(services: Services): void {
  useEffect(() => {
    const { voice, settings, bridge, drafts, outboxes, pendingWork } = services;
    let last: MediaActivity | undefined;
    const report = () => {
      const { inputMode } = settings.get().voice;
      const next = mediaActivity(voice.getView(), inputMode, hasUnsentWork(services));
      if (last === undefined || !sameActivity(last, next)) {
        last = next;
        bridge.app.reportMedia(next).catch((error: unknown) => {
          console.error('Could not report live media', error);
        });
      }
    };
    report();
    const stops = [voice, settings, drafts, outboxes, pendingWork].map((store) =>
      store.subscribe(report),
    );
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [services]);
}

/** The tray's Mute and Deafen, and leaving voice when the app quits. */
export function useTrayAndQuit(services: Services): void {
  useEffect(() => {
    const { voice, bridge } = services;
    const stopTray = bridge.app.onTrayCommand((command) => {
      const view = voice.getView();
      if (command === 'toggleMute') {
        voice.setMute(!view.selfMute);
      } else {
        voice.setDeaf(!view.selfDeaf);
      }
    });
    const stopQuit = bridge.app.onBeforeQuit(() => voice.leave());
    return () => {
      stopTray();
      stopQuit();
    };
  }, [services]);
}

/** Loads the update status once, and follows it. */
export function useUpdatesLoaded(updates: UpdatesClient): void {
  useEffect(() => {
    void updates.load();
  }, [updates]);
}

export function useUpdateStatus(updates: UpdatesClient) {
  return useSyncExternalStore(updates.subscribe, updates.get);
}
