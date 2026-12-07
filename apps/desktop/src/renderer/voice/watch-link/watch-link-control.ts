// The member's watch link (voice.md §8, ADR 0038): created while they share a screen in
// voice, published into its own watch room by a second LiveKit connection, and ended,
// with both steps (leaving the room, telling the server) as far as they can still be
// made, however it ends: the member stops it, the share stops, voice ends, or the server
// or the connection ends the room. If the server cannot be told, it ends the link itself
// after its grace of 60 seconds. The view never shows a link live that is not.
//
// What guests receive follows the voice session: the share's picture, its sound as
// `guestsHearSound` allows, and the microphone, which the session's own microphone
// control opens and closes in both rooms at once (microphone-control.ts).

import type { WatchLink } from '@partycast/protocol';

import { Listeners } from '../../app/listeners';
import { gated } from '../gated';
import type { MicrophoneMirror } from '../microphone-control';
import type { VoiceRoom } from '../room';
import { SHARE_PRESETS } from '../shares';
import { mayPublish } from '../sources';
import type { VoiceServer, VoiceView } from '../voice-view';
import { watchVideo } from './watch-encoding';
import {
  guestsHearSound,
  type LiveLink,
  NO_WATCH_LINK,
  type WatchChoices,
  type WatchLinkState,
  type WatchLinkView,
  watchUrl,
} from './watch-link-view';
import type { Guest, WatchRoom, WatchRoomEvents, WatchRoomFactory } from './watch-room';

/** What the watch link reads and changes of its voice session. */
export interface WatchLinkHost {
  view(): VoiceView;
  subscribe(listener: () => void): () => void;
  server(): VoiceServer | undefined;
  /** The voice room, whose share's tracks the watch room publishes copies of. */
  room(): VoiceRoom | undefined;
  /** The member's microphone, which the watch room mirrors while guests hear it. */
  readonly microphone: {
    readonly device: string;
    mirror(mirror: MicrophoneMirror | undefined): void;
  };
  readonly createRoom: WatchRoomFactory;
}

/** The link being opened or live, and its watch room. */
interface Current {
  readonly id: number;
  readonly server: VoiceServer;
  readonly room: WatchRoom;
  /** Who watches, as the room last said; kept from before the link shows as live. */
  guests: readonly Guest[];
  /** The share's picture is published: what guests hear may follow the session now. */
  published: boolean;
  /** The share's sound track whose copy is published, if any. */
  sound: MediaStreamTrack | undefined;
  /** The member's microphone is mirrored into the room. */
  mirrored: boolean;
}

export class WatchLinkControl {
  private view: WatchLinkView = NO_WATCH_LINK;
  private readonly listeners = new Listeners();
  private current: Current | undefined;
  /** Each create and end is a new attempt; a create's later steps check theirs. */
  private attempt = 0;
  /** The latest end's steps, until both are done. */
  private ending: Promise<void> = Promise.resolve();

  constructor(private readonly host: WatchLinkHost) {
    host.subscribe(() => this.voiceChanged());
  }

  readonly getView = (): WatchLinkView => this.view;

  readonly subscribe = this.listeners.add;

  /** Changes what guests receive; a live link follows at once. */
  choose(change: Partial<WatchChoices>): void {
    this.set({ choices: { ...this.view.choices, ...change } });
    this.follow();
  }

  /** Creates the link and publishes the share into its room, while the member shares. */
  async create(): Promise<void> {
    const server = this.host.server();
    const { state } = this.view.link;
    if (!server || !this.sharing() || state === 'creating' || state === 'live') {
      return;
    }
    const attempt = ++this.attempt;
    this.setLink({ state: 'creating' });
    const made = await server.createWatchLink();
    if (attempt !== this.attempt) {
      if (made.ok) {
        void tellEnded(server, made.value.id);
      }
      return;
    }
    if (!made.ok) {
      const { ok: _, ...failure } = made;
      this.setLink({ state: 'failed', failure: { refused: failure } });
      return;
    }
    await this.open(server, made.value);
  }

  /** "Stop web watching": the link ends, and the invitation says so. */
  stop(): Promise<void> {
    return this.opening() ? this.close({ state: 'ended', end: 'stopped' }) : this.ending;
  }

  /** Voice ended or moved: the link ends quietly. Resolves once both steps are done. */
  end(): Promise<void> {
    return this.close({ state: 'off' });
  }

  /** Forgets how the last link ended, or why one could not be created. */
  dismiss(): void {
    const { state } = this.view.link;
    if (state === 'ended' || state === 'failed') {
      this.setLink({ state: 'off' });
    }
  }

  /** The stats report of the video guests receive, while it is published. */
  shareStats(): Promise<Iterable<unknown> | undefined> {
    const current = this.current;
    return current?.published ? current.room.shareStats() : Promise.resolve(undefined);
  }

  /** A link is being created or is live. */
  private opening(): boolean {
    const { state } = this.view.link;
    return state === 'creating' || state === 'live';
  }

  private sharing(): boolean {
    const { phase, share } = this.host.view();
    return phase === 'connected' && share.state === 'on';
  }

  /** Connects the link's room and publishes the share there; the link is live once it is. */
  private async open(server: VoiceServer, link: WatchLink): Promise<void> {
    const current = this.connectRoom(server, link.id);
    try {
      await current.room.connect(server.mediaUrl, link.publish.token);
      if (this.current === current) {
        await this.publishPicture(current.room);
      }
    } catch (error) {
      console.error('Could not publish the share for web watching', error);
      if (this.current === current) {
        await this.close({ state: 'failed', failure: 'unreachable' });
      }
      return;
    }
    if (this.current !== current) {
      return;
    }
    current.published = true;
    this.setLink({
      state: 'live',
      id: link.id,
      url: watchUrl(server.server.origin, link.code),
      maxGuests: link.maxGuests,
      guests: current.guests,
      reconnecting: false,
      microphoneAllowed: mayPublish(link.publish, 'microphone'),
    });
    this.follow();
  }

  /** Makes the link's room, whose events count only while it is the current one. */
  private connectRoom(server: VoiceServer, id: number): Current {
    let current: Current | undefined;
    const events = gated(() => current !== undefined && current === this.current, {
      state: (state) => this.updateLive({ reconnecting: state === 'reconnecting' }),
      ended: (end) => void this.close({ state: 'ended', end }),
      guests: (guests) => this.guestsChanged(guests),
    } satisfies WatchRoomEvents);
    const room = this.host.createRoom(events, this.host.microphone.device);
    current = { id, server, room, guests: [], published: false, sound: undefined, mirrored: false };
    this.current = current;
    return current;
  }

  private async publishPicture(room: WatchRoom): Promise<void> {
    const video = this.host.room()?.shareTracks().video;
    if (!video) {
      throw new Error('The share has no picture to publish');
    }
    const { quality } = this.host.view().share;
    await room.publishShare(
      video,
      watchVideo(this.view.choices.fullQuality, SHARE_PRESETS[quality]),
    );
  }

  private guestsChanged(guests: readonly Guest[]): void {
    if (this.current) {
      this.current.guests = guests;
    }
    this.updateLive({ guests });
  }

  /**
   * The share stopped, or voice ended: the link ends. A reconnect of voice keeps it, as it
   * keeps the share. Else what guests hear follows.
   */
  private voiceChanged(): void {
    if (!this.opening()) {
      return;
    }
    const { phase, share } = this.host.view();
    if (share.state !== 'on' || (phase !== 'connected' && phase !== 'reconnecting')) {
      void this.close({ state: 'off' });
      return;
    }
    this.follow();
  }

  /** Publishes the sound and mirrors the microphone as the choices and the share say. */
  private follow(): void {
    const current = this.current;
    if (!current?.published) {
      return;
    }
    this.followSound(current);
    const { link, choices } = this.view;
    const microphone = choices.microphone && link.state === 'live' && link.microphoneAllowed;
    if (microphone !== current.mirrored) {
      current.mirrored = microphone;
      this.host.microphone.mirror(microphone ? current.room : undefined);
    }
  }

  /** Publishes a copy of the share's sound when guests may hear it, and takes it down when not. */
  private followSound(current: Current): void {
    const { audio } = this.host.view().share;
    const track = this.host.room()?.shareTracks().audio;
    const wanted = guestsHearSound(audio, this.view.choices) ? track : undefined;
    if (wanted === current.sound) {
      return;
    }
    current.sound = wanted;
    current.room.setShareSound(wanted).catch((error: unknown) => {
      console.error('Could not change the sound guests hear', error);
    });
  }

  /**
   * Ends the link being opened or live, if any, showing `next` at once; resolves once the
   * room is left and the server told. The whole computer's sound is asked for again next time.
   */
  private close(next: WatchLinkState): Promise<void> {
    this.attempt += 1;
    const current = this.current;
    this.current = undefined;
    this.set({ link: next, choices: { ...this.view.choices, computerSound: false } });
    if (!current) {
      return this.ending;
    }
    if (current.mirrored) {
      this.host.microphone.mirror(undefined);
    }
    const left = current.room.disconnect().catch((error: unknown) => {
      console.error('Could not leave the watch room', error);
    });
    this.ending = Promise.all([left, tellEnded(current.server, current.id)]).then(() => undefined);
    return this.ending;
  }

  private updateLive(change: Partial<Pick<LiveLink, 'guests' | 'reconnecting'>>): void {
    const { link } = this.view;
    if (link.state === 'live') {
      this.setLink({ ...link, ...change });
    }
  }

  private setLink(link: WatchLinkState): void {
    this.set({ link });
  }

  private set(change: Partial<WatchLinkView>): void {
    this.view = { ...this.view, ...change };
    this.listeners.emit();
  }
}

/** Tells the server the link ended; one that ended already answers `404`, which is fine. */
async function tellEnded(server: VoiceServer, id: number): Promise<void> {
  const ended = await server.endWatchLink(id);
  if (!ended.ok && ended.reason !== 'not_found') {
    console.error(`Could not end the watch link: ${ended.reason}`);
  }
}
