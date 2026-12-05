// React access to the voice session, the push-to-talk key, sound cues, and leaving voice on a
// server the person forgot or that stopped offering voice.

import { useEffect, useSyncExternalStore } from 'react';

import type { VoiceSettings } from '../../shared/settings';
import { type Services, useServices } from '../app/services';
import { offersVoice } from '../store/server-offers';
import { VoiceCues } from './voice-cues';
import type { VoiceView } from './voice-session';

export function useVoiceView(): VoiceView {
  const { voice } = useServices();
  return useSyncExternalStore(voice.subscribe, voice.getView);
}

/** Whether a key event belongs to typing: in a text field, or choosing a key. */
function typing(event: KeyboardEvent): boolean {
  const target = event.target;
  return (
    target instanceof HTMLElement &&
    (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target.isContentEditable ||
      target.closest('[data-key-capture]') !== null)
  );
}

/**
 * Tells the voice session when the push-to-talk key goes down and up, in push-to-talk and
 * push-to-mute. Only while PartyCast is focused: when the window loses focus, or the key
 * changes, push-to-talk lets the key go and push-to-mute stays muted until the key is
 * next seen going up. Pressing it while typing types; letting it go always releases.
 */
export function usePushToTalk(services: Services, voice: VoiceSettings): void {
  const { inputMode, pushToTalkKey } = voice;
  useEffect(() => {
    if (inputMode === 'voiceActivity') {
      return;
    }
    const session = services.voice;
    const down = (event: KeyboardEvent) => {
      if (event.code === pushToTalkKey && !event.repeat && !typing(event)) {
        session.talk(true);
      }
    };
    const up = (event: KeyboardEvent) => event.code === pushToTalkKey && session.talk(false);
    const lost = () => session.keyLost();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', lost);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', lost);
      lost();
    };
  }, [services, inputMode, pushToTalkKey]);
}

/** Plays voice's sound cues while the app runs. */
export function useVoiceCues(services: Services): void {
  useEffect(() => new VoiceCues(services).start(), [services]);
}

/** Leaves voice when its server is no longer joined, or no longer offers voice. */
export function useVoiceFollowsServers(services: Services): void {
  useEffect(() => {
    const check = () => {
      const channel = services.voice.getView().channel;
      const connection = channel && services.connections.get(channel.origin);
      if (channel && !(connection && offersVoice(connection.getState()))) {
        void services.voice.leave();
      }
    };
    return services.connections.subscribe(check);
  }, [services]);
}
