// The watch room, behind an interface so that the page's logic is tested without LiveKit.
// livekit-stream.ts implements it with livekit-client, loaded as its own chunk; the
// browser tests replace that chunk with a double that plays a generated picture and sound.

/** What the room reports while the guest watches. */
export type StreamEvent =
  /** A screen share's picture arrived (`true`) or went away (`false`). */
  | { readonly type: 'picture'; readonly present: boolean }
  /** Whether the browser holds the sound back until the guest allows it again. */
  | { readonly type: 'sound'; readonly blocked: boolean }
  /** How many guests watch, the guest among them, as the server wrote it into the room. */
  | { readonly type: 'watching'; readonly count: number }
  /** The connection dropped and LiveKit is restoring it. */
  | { readonly type: 'reconnecting' }
  | { readonly type: 'reconnected' }
  /** The room was deleted, or the guest removed from it: the link has ended. */
  | { readonly type: 'ended' }
  /** The connection was lost and LiveKit gave up restoring it. */
  | { readonly type: 'lost' };

/** Where the stream plays. The page creates the audio context in the guest's gesture. */
export interface StreamTarget {
  readonly video: HTMLVideoElement;
  readonly audio: AudioContext;
}

export interface ConnectOptions {
  readonly url: string;
  readonly token: string;
  readonly target: StreamTarget;
  /** The volume of every sound, from 0 to 1, until `setVolume` changes it. */
  readonly volume: number;
  readonly onEvent: (event: StreamEvent) => void;
}

/** A connection to the watch room. It only receives: the guest publishes nothing. */
export interface StreamSession {
  /** Sets the volume of the screen's sound and the member's microphone, from 0 to 1. */
  setVolume(volume: number): void;
  /** Plays sound the browser held back; call it from a gesture. */
  startSound(): Promise<void>;
  disconnect(): Promise<void>;
}

/** Joins the watch room; rejects when it cannot be reached. */
export type ConnectStream = (options: ConnectOptions) => Promise<StreamSession>;
