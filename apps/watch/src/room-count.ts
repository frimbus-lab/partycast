// How many watch, from the watch room's metadata (voice.md §8): the server alone sets it,
// to `{"v":1,"watching":N}`, whenever the count changes. The page reads it when it joins
// and on every change, and ignores anything that is not that shape: a server of another
// version, or a room with no metadata yet, shows no count rather than a wrong one.

import type { WatchRoomMetadata } from '@partycast/protocol';

/** The version of the metadata's shape that this page reads. */
export const METADATA_VERSION = 1;

/** More than any server lets watch one link (voice.md §8 allows 50). */
const MOST = 10_000;

/** The number of guests watching in `metadata`, if it is the server's shape. */
export function watchingOf(metadata: string | undefined): number | undefined {
  if (!metadata) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(metadata);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { v, watching } = value as { readonly [K in keyof WatchRoomMetadata]?: unknown };
  const counted = typeof watching === 'number' && Number.isInteger(watching);
  return v === METADATA_VERSION && counted && watching >= 0 && watching <= MOST
    ? watching
    : undefined;
}
