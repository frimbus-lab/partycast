// What the page shows. Every state has words a person understands (i18n/); none is blank.

/** Who shares, on which server: from the token, shown on the stage. */
export interface Show {
  readonly nickname: string;
  readonly serverName: string;
}

/**
 * On the stage: the picture, or words saying why there is none: none has come yet
 * (`waiting`), or it went away while the link lives on (`paused`: the member stopped
 * sharing, and the link ends unless they share again within a minute, voice.md §8).
 */
export interface Stage {
  readonly kind: 'waiting' | 'watching' | 'paused' | 'reconnecting';
  readonly show: Show;
  /** The browser holds the sound back until the guest allows it again. */
  readonly soundBlocked: boolean;
  /**
   * How many guests watch, the guest among them, as the server last wrote it into the
   * room (voice.md §8); `undefined` until it has.
   */
  readonly watching: number | undefined;
}

export type State =
  /** The link has no code, or a malformed one. */
  | { readonly kind: 'invalid' }
  /** Waiting for the guest to press "Watch": the gesture that lets the browser play sound. */
  | { readonly kind: 'ready' }
  | { readonly kind: 'connecting' }
  /** The link is unknown or has ended. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'full' }
  /** The server does not offer watching in a browser. */
  | { readonly kind: 'disabled' }
  /** Too many attempts from this address. */
  | { readonly kind: 'limited' }
  /** The server or the stream could not be reached. */
  | { readonly kind: 'unreachable' }
  | Stage
  /** The room was deleted or the guest removed: the link has ended. */
  | { readonly kind: 'ended'; readonly show?: Show }
  /** The connection was lost and could not be restored. */
  | { readonly kind: 'lost'; readonly show?: Show };

export type Kind = State['kind'];

/** Whether `state` shows the stage rather than a card of words. */
export const isStage = (state: State): state is Stage => STAGE_KINDS.has(state.kind);

const STAGE_KINDS: ReadonlySet<Kind> = new Set(['waiting', 'watching', 'paused', 'reconnecting']);
