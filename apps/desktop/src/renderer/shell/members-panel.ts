// Where a server's member list shows, so the conversation keeps room at every width: as a
// column beside it in a wide window, unless the person hid it on that server (remembered
// on this device); in a narrow one, hidden until asked for, then over the conversation's
// end until closed. Pure, so the rules are tested without a window.

import { Listeners } from '../app/listeners';

/**
 * Below this window width the member list leaves the conversation its room: the rail,
 * the channels and the members take about 570 pixels, and the conversation needs about
 * as much again for messages to read well.
 */
export const MEMBERS_BREAKPOINT = 1120;

export type MembersView = 'column' | 'overlay' | 'hidden';

export interface PanelState {
  /** The person hid the member list on this server. */
  readonly hidden: boolean;
  /** The window is narrower than the breakpoint. */
  readonly narrow: boolean;
  /** In a narrow window, the person opened the member list over the conversation. */
  readonly overlay: boolean;
}

export function membersView({ hidden, narrow, overlay }: PanelState): MembersView {
  if (narrow) {
    return overlay ? 'overlay' : 'hidden';
  }
  return hidden ? 'hidden' : 'column';
}

/** Whether a window `width` pixels wide is too narrow for the member column. */
export const isNarrow = (width: number): boolean => width < MEMBERS_BREAKPOINT;

/** The servers whose member list is hidden, with `origin`'s flipped. */
export function toggledHidden(hidden: readonly string[], origin: string): string[] {
  return hidden.includes(origin) ? hidden.filter((item) => item !== origin) : [...hidden, origin];
}

/** The shortcut that shows or hides the member list (Mod+U), heard by the server shown. */
export const membersShortcut = new Listeners();
