// The videos of others in the voice channel, screen shares and cameras, and those the
// member watches on the stage: tiled, or one focused. A video is named by its key,
// `<kind>:<member id>`.

export type VideoKind = 'screen' | 'camera';

export const VIDEO_KINDS: readonly VideoKind[] = ['screen', 'camera'];

/** A video's key: its kind and its member. */
export const videoKey = (kind: VideoKind, memberId: number): string => `${kind}:${memberId}`;

/** The kind and member of a key from `videoKey`. */
export function parseVideoKey(key: string): { kind: VideoKind; memberId: number } {
  const [kind, id] = key.split(':');
  return { kind: kind === 'camera' ? 'camera' : 'screen', memberId: Number(id) };
}

export interface WatchView {
  /** The videos others publish now, as LiveKit reports their tracks. */
  readonly available: ReadonlySet<string>;
  /** The videos watched, in the order the member chose them. */
  readonly watching: readonly string[];
  /** The one watched video shown large, if any; the others are tiles. */
  readonly focused: string | undefined;
}

export const NO_WATCH: WatchView = { available: new Set(), watching: [], focused: undefined };

/** Who publishes a video of `kind` now; watching one that ended stops. */
export function withAvailable(
  watch: WatchView,
  kind: VideoKind,
  memberIds: ReadonlySet<number>,
): WatchView {
  const others = [...watch.available].filter((key) => parseVideoKey(key).kind !== kind);
  const available = new Set([...others, ...[...memberIds].map((id) => videoKey(kind, id))]);
  const watching = watch.watching.filter((key) => available.has(key));
  const focused =
    watch.focused !== undefined && available.has(watch.focused) ? watch.focused : undefined;
  return { available, watching, focused };
}

/** Starts or stops watching a video; one not published cannot be watched. */
export function withWatching(watch: WatchView, key: string, on: boolean): WatchView {
  const others = watch.watching.filter((watched) => watched !== key);
  if (on && watch.available.has(key)) {
    return { ...watch, watching: [...others, key] };
  }
  const focused = watch.focused === key ? undefined : watch.focused;
  return { ...watch, watching: others, focused };
}

/** Shows a video large, watching it, or all as tiles with `undefined`. */
export function withFocus(watch: WatchView, key: string | undefined): WatchView {
  if (key === undefined) {
    return { ...watch, focused: undefined };
  }
  const watched = withWatching(watch, key, true);
  return watched.watching.includes(key) ? { ...watched, focused: key } : watch;
}
