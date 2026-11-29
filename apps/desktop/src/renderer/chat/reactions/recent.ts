// The emoji of the toolbar's quick reaction: the reaction the member added last, from the
// toolbar, the picker or a chip, on any server, or a purple heart until they add one.
// Kept in memory for the session, like drafts.

import { Listeners } from '../../app/listeners';

/** The quick reaction before the member has added any. */
export const DEFAULT_QUICK_REACTION = '💜';

export class RecentReaction {
  private emoji = DEFAULT_QUICK_REACTION;
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  readonly get = (): string => this.emoji;

  /** The member added `emoji` to a message. */
  used(emoji: string): void {
    if (emoji !== this.emoji) {
      this.emoji = emoji;
      this.listeners.emit();
    }
  }
}
