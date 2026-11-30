// Where the member is in the app, beyond what one view holds: the channel chosen on each
// server (kept while they visit others), whether the voice view covers it there, the
// channel on screen, and a message to open, from a notification or the quick switcher. Views read it through
// `useSyncExternalStore`; the app's model follows `onOpen` to the server.

import { Listeners } from '../app/listeners';

/** A channel to open, and optionally a message in it. */
export interface Destination {
  readonly origin: string;
  readonly channelId: number;
  readonly messageId?: number;
}

/** A message to bring into view once its channel shows. */
export interface Jump {
  readonly origin: string;
  readonly channelId: number;
  readonly messageId: number;
}

export interface Place {
  readonly origin: string;
  readonly channelId: number;
}

export class Navigation {
  private chosen: ReadonlyMap<string, number> = new Map();
  /** Servers whose main area shows the voice view instead of the chosen channel. */
  private voice: ReadonlySet<string> = new Set();
  private shown: Place | undefined;
  private jump: Jump | undefined;
  private readonly listeners = new Listeners();
  private readonly openListeners = new Listeners<[string]>();

  readonly subscribe = this.listeners.add;

  /** The channel chosen on `origin`, if one was. */
  channel(origin: string): number | undefined {
    return this.chosen.get(origin);
  }

  /** The channel on screen, if one is. */
  viewing(): Place | undefined {
    return this.shown;
  }

  /** Chooses a text channel, which the main area then shows instead of the voice view. */
  select(origin: string, channelId: number): void {
    this.chosen = new Map(this.chosen).set(origin, channelId);
    this.setVoice(origin, false);
    this.changed();
  }

  /** Whether the main area of `origin` shows the voice view, while in voice there. */
  voiceView(origin: string): boolean {
    return this.voice.has(origin);
  }

  /** Shows the voice view on `origin`, or the chosen channel again ("Back to chat"). */
  showVoice(origin: string, shown: boolean): void {
    if (this.voice.has(origin) !== shown) {
      this.setVoice(origin, shown);
      this.changed();
    }
  }

  /** Shows `destination`: its server, its channel, and its message if it names one. */
  open(destination: Destination): void {
    const { origin, channelId, messageId } = destination;
    this.chosen = new Map(this.chosen).set(origin, channelId);
    this.setVoice(origin, false);
    this.jump = messageId === undefined ? undefined : { origin, channelId, messageId };
    this.showServer(origin);
    this.changed();
  }

  /** Shows a server, at the channel last chosen there. */
  showServer(origin: string): void {
    this.openListeners.emit(origin);
  }

  /** Calls `listener` with the server of each destination opened. */
  onOpen(listener: (origin: string) => void): () => void {
    return this.openListeners.add(listener);
  }

  /** The channel view reports what it shows, and `undefined` when it closes. */
  view(place: Place | undefined): void {
    this.shown = place;
  }

  /** The message to bring into view in this channel, once: taking it clears it. */
  takeJump(place: Place): number | undefined {
    const jump = this.jump;
    if (jump?.origin !== place.origin || jump.channelId !== place.channelId) {
      return undefined;
    }
    this.jump = undefined;
    return jump.messageId;
  }

  /** Whether a jump waits for this channel, without taking it. */
  hasJump(place: Place): boolean {
    return this.jump?.origin === place.origin && this.jump.channelId === place.channelId;
  }

  private setVoice(origin: string, shown: boolean): void {
    const voice = new Set(this.voice);
    if (shown) {
      voice.add(origin);
    } else {
      voice.delete(origin);
    }
    this.voice = voice;
  }

  private changed(): void {
    this.listeners.emit();
  }
}
