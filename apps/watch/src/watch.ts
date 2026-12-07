// The watch page's logic: from the link's code and a name to a token, from the token to the
// watch room, and through the room's events to the state the page shows. It reaches the
// server and LiveKit only through TokenApi and ConnectStream, so tests give it fakes.

import { checkName } from './name';
import type { Show, State } from './state';
import type { ConnectStream, StreamEvent, StreamSession, StreamTarget } from './stream';
import type { TokenApi, TokenFailure, WatchGrant } from './token-api';

/** How long to wait before each attempt to restore a lost connection, in milliseconds. */
export const RESTORE_DELAYS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000];

export interface WatchDependencies {
  /** The code from the link's fragment, if well formed. */
  readonly code: string | undefined;
  readonly api: TokenApi;
  /** Loads the LiveKit code, which the page fetches as its own chunk. */
  readonly stream: () => Promise<ConnectStream>;
  /**
   * Where the stream plays. Called synchronously in the guest's gesture ("Watch", "Try
   * again"), which is what lets the browser play sound.
   */
  readonly target: () => StreamTarget;
  readonly render: (state: State) => void;
}

/** The state a token failure leads to before the guest has watched. */
function failureState(failure: TokenFailure): State {
  return failure === 'refused' ? { kind: 'name', problem: 'refused' } : { kind: failure };
}

/** The room the guest is in: its session, who shares, and where it plays. */
interface Joined {
  readonly session: StreamSession;
  readonly show: Show;
  readonly target: StreamTarget;
}

export class Watch {
  #state: State;
  /** The link's code; empty without one, when nothing can be requested. */
  readonly #code: string;
  #name = '';
  #joined: Joined | undefined;
  #picture = false;
  /** Whether a picture has come since joining, so its going away is a pause. */
  #pictureCame = false;
  #soundBlocked = false;
  #volume = 1;
  #muted = false;
  /** Bumped by every connection and by leaving, so late results of earlier ones are dropped. */
  #generation = 0;

  constructor(private readonly dependencies: WatchDependencies) {
    this.#code = dependencies.code ?? '';
    this.#state = dependencies.code === undefined ? { kind: 'invalid' } : { kind: 'name' };
    dependencies.render(this.#state);
  }

  get state(): State {
    return this.#state;
  }

  /** The guest pressed "Watch" with `input` as their name. */
  submit(input: string): void {
    if (this.#state.kind !== 'name') {
      return;
    }
    const checked = checkName(input);
    if (!checked.ok) {
      this.#set({ kind: 'name', problem: checked.problem });
      return;
    }
    this.#name = checked.name;
    void this.#join(this.dependencies.target());
  }

  /** The guest pressed "Try again" after a failure that may pass. */
  retry(): void {
    if (['full', 'limited', 'unreachable', 'lost'].includes(this.#state.kind)) {
      void this.#join(this.dependencies.target());
    }
  }

  /** Sets the volume of every sound, from 0 to 1. */
  setVolume(volume: number): void {
    this.#volume = Math.min(1, Math.max(0, volume));
    this.#applyVolume();
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    this.#applyVolume();
  }

  /** The guest allowed the sound the browser held back. */
  startSound(): Promise<void> {
    return this.#joined?.session.startSound() ?? Promise.resolve();
  }

  /** The page is going away: leave the room. */
  leave(): void {
    this.#generation += 1;
    this.#drop();
  }

  #effectiveVolume(): number {
    return this.#muted ? 0 : this.#volume;
  }

  #applyVolume(): void {
    this.#joined?.session.setVolume(this.#effectiveVolume());
  }

  #set(state: State): void {
    this.#state = state;
    this.dependencies.render(state);
  }

  /** Requests a token and joins the room, playing in `target`. */
  async #join(target: StreamTarget): Promise<void> {
    const generation = this.#begin();
    this.#set({ kind: 'connecting' });
    const result = await this.#request();
    if (generation !== this.#generation) {
      return;
    }
    if (!result.ok) {
      this.#set(failureState(result.failure));
      return;
    }
    const joined = await this.#connect(result.grant, target, generation);
    if (joined === 'failed') {
      this.#set({ kind: 'unreachable' });
    }
  }

  #request() {
    return this.dependencies.api.request(this.#code, this.#name);
  }

  /** Starts a new connection, leaving any earlier one. */
  #begin(): number {
    this.#generation += 1;
    this.#drop();
    this.#picture = false;
    this.#pictureCame = false;
    this.#soundBlocked = false;
    return this.#generation;
  }

  #drop(): void {
    const session = this.#joined?.session;
    this.#joined = undefined;
    // Leaving is best effort: the room drops a guest who is gone either way.
    session?.disconnect().catch(() => undefined);
  }

  /** Joins the room with `grant`, and shows the stage once in. */
  async #connect(
    grant: WatchGrant,
    target: StreamTarget,
    generation: number,
  ): Promise<'joined' | 'failed' | 'stale'> {
    try {
      const connect = await this.dependencies.stream();
      const session = await connect({
        url: grant.url,
        token: grant.token,
        target,
        volume: this.#effectiveVolume(),
        onEvent: (event) => this.#onEvent(event, generation),
      });
      const show = { nickname: grant.nickname, serverName: grant.serverName };
      return this.#enter({ session, show, target }, generation);
    } catch {
      return generation === this.#generation ? 'failed' : 'stale';
    }
  }

  #enter(joined: Joined, generation: number): 'joined' | 'stale' {
    if (generation !== this.#generation) {
      joined.session.disconnect().catch(() => undefined);
      return 'stale';
    }
    this.#joined = joined;
    joined.session.setVolume(this.#effectiveVolume());
    this.#showStage(joined.show);
    return 'joined';
  }

  #showStage(show: Show, kind?: 'reconnecting'): void {
    const gone = this.#pictureCame ? 'paused' : 'waiting';
    const playing = this.#picture ? 'watching' : gone;
    this.#set({ kind: kind ?? playing, show, soundBlocked: this.#soundBlocked });
  }

  #onEvent(event: StreamEvent, generation: number): void {
    if (generation !== this.#generation) {
      return;
    }
    const joined = this.#joined;
    if (event.type === 'picture' || event.type === 'sound') {
      this.#note(event);
    } else if (event.type === 'ended') {
      this.#end(joined?.show);
    } else if (joined) {
      this.#change(event.type, joined);
    }
  }

  /** Notes a change of picture or sound, showing it once in the room. */
  #note(event: Extract<StreamEvent, { type: 'picture' | 'sound' }>): void {
    if (event.type === 'picture') {
      this.#picture = event.present;
      this.#pictureCame ||= event.present;
    } else {
      this.#soundBlocked = event.blocked;
    }
    if (this.#joined) {
      // "Reconnecting" stays until the room says it is back.
      const reconnecting = this.#state.kind === 'reconnecting' ? 'reconnecting' : undefined;
      this.#showStage(this.#joined.show, reconnecting);
    }
  }

  #change(type: 'reconnecting' | 'reconnected' | 'lost', joined: Joined): void {
    if (type === 'lost') {
      void this.#restore(joined);
    } else {
      this.#showStage(joined.show, type === 'reconnecting' ? 'reconnecting' : undefined);
    }
  }

  #end(show: Show | undefined): void {
    this.#generation += 1;
    this.#drop();
    this.#set(show ? { kind: 'ended', show } : { kind: 'ended' });
  }

  /** LiveKit gave up: ask for a new token and join again, a few times, waiting longer each. */
  async #restore({ show, target }: Joined): Promise<void> {
    const generation = this.#begin();
    this.#showStage(show, 'reconnecting');
    for (const delay of RESTORE_DELAYS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (generation !== this.#generation) {
        return;
      }
      if ((await this.#restoreOnce(show, target, generation)) === 'done') {
        return;
      }
    }
    this.#set({ kind: 'lost', show });
  }

  /** One attempt to restore the connection: done, or try again after the next delay. */
  async #restoreOnce(
    show: Show,
    target: StreamTarget,
    generation: number,
  ): Promise<'done' | 'again'> {
    const result = await this.#request();
    if (generation !== this.#generation) {
      return 'done';
    }
    if (result.ok) {
      const joined = await this.#connect(result.grant, target, generation);
      return joined === 'failed' ? 'again' : 'done';
    }
    // A link that has ended or been turned off ends the stream; a full one says so.
    if (
      result.failure === 'unknown' ||
      result.failure === 'disabled' ||
      result.failure === 'refused'
    ) {
      this.#end(show);
      return 'done';
    }
    if (result.failure === 'full') {
      this.#set({ kind: 'full' });
      return 'done';
    }
    return 'again';
  }
}
