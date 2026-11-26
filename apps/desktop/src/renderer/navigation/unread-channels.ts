// The channel Alt+Shift+Down or Up moves to: the next or previous unread channel, across
// every joined server in rail order and each server's channels in display order, coming
// back around at the ends. Pure.

import type { Place } from './navigation';

export interface ServerChannels {
  readonly origin: string;
  /** In display order, with whether each is unread. */
  readonly channels: readonly { readonly id: number; readonly unread: boolean }[];
}

export function nextUnread(
  servers: readonly ServerChannels[],
  from: Place | undefined,
  direction: 1 | -1,
): Place | undefined {
  const all = servers.flatMap(({ origin, channels }) =>
    channels.map(({ id, unread }) => ({ origin, channelId: id, unread })),
  );
  const at = all.findIndex(
    (place) => place.origin === from?.origin && place.channelId === from?.channelId,
  );
  // From nowhere, Down starts at the first channel and Up at the last.
  const base = at === -1 ? (direction === 1 ? -1 : all.length) : at;
  for (let step = 1; step < all.length + (at === -1 ? 1 : 0); step += 1) {
    const candidate = all[(((base + direction * step) % all.length) + all.length) % all.length];
    if (candidate?.unread) {
      return { origin: candidate.origin, channelId: candidate.channelId };
    }
  }
  return undefined;
}
