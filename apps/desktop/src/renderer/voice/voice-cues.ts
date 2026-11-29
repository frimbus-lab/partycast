// Plays the voice cues (cues.ts) as voice changes: follows the voice session and the
// server state of the channel the member is in, and plays what each change calls for, at
// the volume in the settings, on the speakers voice uses. Nothing plays for the state
// found when it starts.

import type { Services } from '../app/services';
import type { ServerConnections } from '../store/server-connections';
import { inChannel } from '../store/voice-state';
import { type Cue, type CueState, cuesFor, OUT_OF_VOICE } from './cues';
import { roomDevices } from './devices';
import type { VoiceView } from './voice-view';

export type CueServices = Pick<Services, 'voice' | 'connections' | 'settings' | 'media' | 'cues'>;

export class VoiceCues {
  private state: CueState = OUT_OF_VOICE;
  private sinkId = 'default';

  constructor(private readonly services: CueServices) {}

  /** Starts following voice; returns how to stop. */
  start(): () => void {
    const { voice, connections, settings } = this.services;
    this.state = this.current();
    void this.followSpeakers();
    const stops = [
      voice.subscribe(() => this.update()),
      connections.subscribe(() => this.update()),
      settings.subscribe(() => void this.followSpeakers()),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }

  private update(): void {
    const next = this.current();
    const cues = cuesFor(this.state, next);
    this.state = next;
    for (const cue of cues) {
      this.play(cue);
    }
  }

  private play(cue: Cue): void {
    const { sounds, soundVolume } = this.services.settings.get().voice;
    if (sounds && soundVolume > 0) {
      this.services.cues.play(cue, { volume: soundVolume / 100, sinkId: this.sinkId });
    }
  }

  private current(): CueState {
    const view = this.services.voice.getView();
    const live = view.phase === 'connected' || view.phase === 'reconnecting';
    if (!live || !view.channel) {
      return OUT_OF_VOICE;
    }
    const { origin, channelId } = view.channel;
    return {
      channel: `${origin}/${channelId}`,
      muted: view.selfMute || view.selfDeaf,
      deafened: view.selfDeaf,
      others: othersIn(this.services.connections, view.channel),
    };
  }

  /** The speakers the settings choose, as voice uses them. */
  private async followSpeakers(): Promise<void> {
    try {
      const listed = await this.services.media.list();
      this.sinkId = roomDevices(this.services.settings.get(), listed).speaker;
    } catch (error) {
      console.error('Could not list the media devices', error);
    }
  }
}

/** Everyone else in the channel, as its server says. */
function othersIn(connections: ServerConnections, channel: NonNullable<VoiceView['channel']>) {
  const state = connections.get(channel.origin)?.getState();
  const people = state ? inChannel(state.voice, channel.channelId) : [];
  return new Set(people.map((person) => person.memberId).filter((id) => id !== state?.me?.id));
}
