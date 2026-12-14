// Every text the watch page shows, in each language it speaks.

import type { Show } from '../state';

/** A title and the sentences under it, for a state shown as a card. */
export interface Card {
  readonly title: string;
  readonly body: string;
}

export interface Strings {
  readonly loading: string;
  readonly invalid: Card;
  readonly ready: Card & { readonly submit: string };
  readonly connecting: Card;
  readonly unknown: Card;
  readonly full: Card;
  readonly disabled: Card;
  readonly limited: Card;
  readonly unreachable: Card;
  readonly ended: (show: Show | undefined) => Card;
  readonly lost: Card;
  readonly retry: string;
  readonly stage: {
    readonly title: (show: Show) => string;
    readonly waiting: (show: Show) => string;
    readonly watching: (show: Show) => string;
    readonly paused: (show: Show) => string;
    readonly reconnecting: string;
    readonly sound: string;
    /** How many watch, the guest among them: short on screen, whole for screen readers. */
    readonly viewers: (count: number) => { readonly text: string; readonly label: string };
  };
  readonly controls: {
    readonly group: string;
    readonly mute: string;
    readonly unmute: string;
    readonly volume: string;
    readonly fullscreen: string;
    readonly exitFullscreen: string;
    readonly pictureInPicture: string;
  };
  readonly licenses: string;
}
