// The display stays awake while the member shares a screen or watches a stream: a sharer
// in a game with PartyCast hidden behind it, or a viewer who only watches, may touch
// nothing for long, and a display that sleeps stops what the share sends or blanks what
// is watched. It follows the live media the renderer already reports for the tray
// (activity.ts, ADR 0014), so every way out lets the display sleep again: stopping,
// leaving or losing voice, which the renderer reports; and its page crashing, reloading or
// the window closing, which reset that report. Quitting ends the hold with the process.

import type { MediaActivity } from '../shared/updates';

/** Electron's `powerSaveBlocker`, as far as it is used here. */
export interface PowerSaveBlocker {
  start(type: 'prevent-display-sleep'): number;
  stop(id: number): void;
}

export class KeepAwake {
  /** The blocker held now, if any: exactly one while sharing or watching. */
  private held: number | undefined;

  constructor(private readonly power: PowerSaveBlocker) {}

  /** Holds the display awake while `activity` shares or watches, and lets it go after. */
  readonly follow = (activity: MediaActivity): void => {
    const wanted = activity.screen || activity.watching;
    if (wanted && this.held === undefined) {
      this.held = this.power.start('prevent-display-sleep');
    } else if (!wanted && this.held !== undefined) {
      this.power.stop(this.held);
      this.held = undefined;
    }
  };
}
