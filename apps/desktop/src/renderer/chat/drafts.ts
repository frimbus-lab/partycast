// What the member was writing in each channel: the composer's text, the mentions in it
// and the reply being written. Kept in memory for the session, by server and channel, so
// switching channels or servers loses nothing; a message the server refuses as invalid
// comes back here with the reason. Drafts are private, so they are never
// written to the renderer's storage or to disk; quitting the app forgets them.

import type { ServerFailure } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import type { MentionRef } from './mentions/mention-text';

/** The message a reply answers, and whether the reply mentions its author. */
export interface ReplyTarget {
  readonly messageId: number;
  readonly authorId: number | undefined;
  /** Sent as `mentionReplied: true`; on by default. */
  readonly ping: boolean;
  /** The message was deleted while the reply was being written; it goes without it. */
  readonly deleted?: boolean;
}

export interface Draft {
  readonly text: string;
  readonly mentions: readonly MentionRef[];
  readonly reply?: ReplyTarget | undefined;
  /** Why the server refused this draft when it was sent; shown until it changes. */
  readonly failure?: ServerFailure | undefined;
}

export const emptyDraft: Draft = { text: '', mentions: [] };

export class DraftStore {
  private readonly drafts = new Map<string, Draft>();
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  /** Whether anything is being written anywhere, which a restart would lose. */
  hasAny(): boolean {
    return this.drafts.size > 0;
  }

  get(origin: string, channelId: number): Draft {
    return this.drafts.get(key(origin, channelId)) ?? emptyDraft;
  }

  /** Keeps `draft`, or forgets the channel's draft once there is nothing in it. */
  save(origin: string, channelId: number, draft: Draft): void {
    if (draft.text === '' && draft.reply === undefined && draft.failure === undefined) {
      this.drafts.delete(key(origin, channelId));
    } else {
      this.drafts.set(key(origin, channelId), draft);
    }
    this.listeners.emit();
  }

  /**
   * Puts a draft the server refused back, unless the member has started another; says
   * whether it did.
   */
  restore(origin: string, channelId: number, draft: Draft): boolean {
    const current = this.get(origin, channelId);
    if (current.text !== '') {
      return false;
    }
    this.save(origin, channelId, draft);
    return true;
  }
}

/** Origins hold no spaces, so a space separates the parts. */
function key(origin: string, channelId: number): string {
  return `${origin} ${channelId}`;
}
