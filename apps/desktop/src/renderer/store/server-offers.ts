// What a server offers, as its sign-in says: its media features, the identity features
// the views gate on, and the ways to join it announces (discovery.md). Nothing it did not
// announce is offered.

import type { AccessMode, MediaFeature } from '@partycast/protocol';

import type { ServerState } from './server-state';

/** Whether the server offers voice: voice channels and the voice controls show. */
export function offersVoice(state: ServerState): boolean {
  return state.media.includes('voice');
}

/** Whether the server offers watch links: a member sharing a screen may invite guests. */
export function offersWatchLinks(state: ServerState): boolean {
  return state.media.includes('watchLinks');
}

export function withMedia(state: ServerState, media: readonly MediaFeature[]): ServerState {
  return { ...state, media };
}

/** What a sign-in says the server offers: media, identity features and ways to join. */
export interface Offered {
  readonly media?: readonly MediaFeature[];
  readonly recoveryLinks?: boolean;
  readonly devices?: boolean;
  readonly recovery?: boolean;
  readonly access?: readonly AccessMode[];
}

/** What the server offered at a sign-in; anything it did not say it offers, it does not. */
export function withSignIn(state: ServerState, offered: Offered = {}): ServerState {
  return {
    ...withMedia(state, offered.media ?? []),
    recoveryLinks: offered.recoveryLinks === true,
    devices: offered.devices === true,
    recovery: offered.recovery === true,
    access: offered.access ?? [],
  };
}
