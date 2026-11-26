// When a message raises a system notification, and what the badge counts. Pure.
//
// A message notifies only when all of these hold:
// - it is not silent (chat.md §3: clients MUST NOT notify for a silent message);
// - someone else wrote it;
// - its channel is not the one on screen while the window has focus;
// - it arrived live: neither replayed by a resumed stream (missed while disconnected) nor
//   loaded with history, which never passes through here. Message times are the
//   server's clock, so no rule compares them with this device's;
// - this device's level for its channel allows it, and neither the channel nor its
//   server is muted.

import type { Message } from '@partycast/protocol';

import { allows, type NotificationSettings, resolve } from '../../shared/notifications';
import type { Place } from '../navigation/navigation';
import { isTextChannel, type ServerState } from '../store/server-state';

export type Arrival = Pick<Message, 'channelId' | 'authorId' | 'mentions' | 'silent'>;

export interface NotifyContext {
  readonly origin: string;
  readonly me: number | undefined;
  /** The channel on screen, if one is. */
  readonly viewing: Place | undefined;
  /** Whether the window has focus and is visible. */
  readonly focused: boolean;
  readonly settings: NotificationSettings;
  /** Milliseconds since the epoch, for mutes. */
  readonly now: number;
  /** The event was replayed by a resumed stream. */
  readonly replayed: boolean;
}

export type Decision =
  | { readonly notify: false }
  | { readonly notify: true; readonly mention: boolean };

export function decide(message: Arrival, context: NotifyContext): Decision {
  const { origin, me, viewing } = context;
  const own = me === undefined || message.authorId === me;
  const seen =
    context.focused && viewing?.origin === origin && viewing.channelId === message.channelId;
  if (message.silent === true || own || seen || context.replayed) {
    return { notify: false };
  }
  const mention = me !== undefined && message.mentions.includes(me);
  const effective = resolve(
    context.settings,
    { origin, channelId: message.channelId },
    context.now,
  );
  return allows(effective, mention) ? { notify: true, mention } : { notify: false };
}

/** A server's state, by origin. */
export interface ServerMentions {
  readonly origin: string;
  readonly state: Pick<ServerState, 'channels' | 'readStates'>;
}

/**
 * The unread mentions to badge the app icon with: every server's, except in channels
 * muted or set to nothing (or on such servers).
 */
export function badgeCount(
  servers: readonly ServerMentions[],
  settings: NotificationSettings,
  now: number,
): number {
  let count = 0;
  for (const { origin, state } of servers) {
    for (const channel of state.channels.filter(isTextChannel)) {
      const effective = resolve(settings, { origin, channelId: channel.id }, now);
      if (effective.mutedUntil === undefined && effective.level !== 'nothing') {
        count += state.readStates.get(channel.id)?.mentions ?? 0;
      }
    }
  }
  return count;
}
