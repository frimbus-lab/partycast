// Client frames that hold until replaced (docs/spec/realtime.md): the connection's status
// and, while the member is in voice, their voice switches. Each is sent when it changes
// and again after every `ready`, since a new connection starts without them.

import type { ClientFrame, ClientStatus } from '@partycast/protocol';

export interface VoiceSwitches {
  readonly selfMute: boolean;
  readonly selfDeaf: boolean;
}

export class StandingFrames {
  private readonly frames = new Map<string, ClientFrame>([
    ['status', { type: 'status', status: 'online' }],
  ]);

  /** `send` delivers a frame now if the connection is ready, and drops it otherwise. */
  constructor(private readonly send: (frame: ClientFrame) => void) {}

  status(status: ClientStatus): void {
    this.set({ type: 'status', status });
  }

  /** The voice switches, or `undefined` once the member left voice. */
  voice(switches: VoiceSwitches | undefined): void {
    if (switches) {
      this.set({ type: 'voice', ...switches });
    } else {
      this.frames.delete('voice');
    }
  }

  /** Sends every standing frame, after `ready`. */
  resend(): void {
    for (const frame of this.frames.values()) {
      this.send(frame);
    }
  }

  private set(frame: ClientFrame): void {
    this.frames.set(frame.type, frame);
    this.send(frame);
  }
}
