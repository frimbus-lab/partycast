// The videos of others in the voice channel, screen shares and cameras, and those the
// member watches in the voice view: at most four, tiled or one focused, each with its own
// sound and, for one at a time, native full screen (ADR 0018). A video is named by its
// key, `<kind>:<member id>`.

export type VideoKind = 'screen' | 'camera';

export const VIDEO_KINDS: readonly VideoKind[] = ['screen', 'camera'];

/** The most videos a member watches at once: the media policy's four streams. */
export const MAX_WATCHED = 4;

/** A video's key: its kind and its member. */
export const videoKey = (kind: VideoKind, memberId: number): string => `${kind}:${memberId}`;

/** How many of the videos `available` are screen shares. */
export const screenShares = (available: ReadonlySet<string>): number =>
  [...available].filter((key) => parseVideoKey(key).kind === 'screen').length;

/** The kind and member of a key from `videoKey`. */
export function parseVideoKey(key: string): { kind: VideoKind; memberId: number } {
  const [kind, id] = key.split(':');
  return { kind: kind === 'camera' ? 'camera' : 'screen', memberId: Number(id) };
}

/** How one watched screen share sounds here: muted locally, at a volume from 0 to 1. */
export interface StreamAudio {
  readonly muted: boolean;
  readonly volume: number;
}

export const DEFAULT_AUDIO: StreamAudio = { muted: false, volume: 1 };

export interface WatchView {
  /** The videos others publish now, as LiveKit reports their tracks. */
  readonly available: ReadonlySet<string>;
  /** Of the screen shares available, those published with their sound. */
  readonly audible: ReadonlySet<string>;
  /** The videos watched, in the order the member chose them; at most `MAX_WATCHED`. */
  readonly watching: readonly string[];
  /** The one watched video shown large, if any; the others are thumbnails. */
  readonly focused: string | undefined;
  /** The watched video in native full screen, as the document reports it. */
  readonly fullscreen: string | undefined;
  /**
   * The sound of videos whose member changed it, by key, kept for the voice session even
   * while not watched, so a share watched again sounds as it was left; the others play as
   * they come.
   */
  readonly audio: ReadonlyMap<string, StreamAudio>;
  /** A video was refused because the member already watches `MAX_WATCHED`; until dismissed. */
  readonly refused: boolean;
  /** The member hid the preview of their own screen share. */
  readonly previewHidden: boolean;
  /** Who says they watch the member's own screen share, by member id (voice.md §7). */
  readonly audience: readonly number[];
}

export const NO_WATCH: WatchView = {
  available: new Set(),
  audible: new Set(),
  watching: [],
  focused: undefined,
  fullscreen: undefined,
  audio: new Map(),
  refused: false,
  previewHidden: false,
  audience: [],
};

/**
 * How long a watched video that went away with its member stays watched, its tile waiting
 * for the picture, before it is let go. A member whose connection LiveKit starts over leaves
 * the room and joins again; LiveKit's reconnect attempts come 0, 0.3, 1.5, 4.2 and 9 seconds
 * after the loss, and joining again and publishing the share take a few seconds more, so 15
 * seconds outlasts the first five attempts without leaving a share that really ended on the
 * screen for long. A video stopped on purpose goes at once (`RoomEvents.ended`).
 */
export const WATCH_GRACE_MS = 15_000;

/**
 * Who publishes a video of `kind` now. A watched video no longer published stays watched,
 * waiting (`waitingFor`), until it is published again, stopped, or its grace runs out.
 */
export function withAvailable(
  watch: WatchView,
  kind: VideoKind,
  memberIds: ReadonlySet<number>,
): WatchView {
  const others = [...watch.available].filter((key) => parseVideoKey(key).kind !== kind);
  const available = new Set([...others, ...[...memberIds].map((id) => videoKey(kind, id))]);
  return { ...watch, available };
}

/**
 * The videos watched but not published now: their member left, as a reconnect does, and
 * each tile waits for the picture. They still count against `MAX_WATCHED`.
 */
export const waitingFor = (watch: WatchView): string[] =>
  watch.watching.filter((key) => !watch.available.has(key));

/** Stops watching a video whose grace ran out, unless it was published again meanwhile. */
export function withGone(watch: WatchView, key: string): WatchView {
  return watch.available.has(key) ? watch : keepWatching(watch, (watched) => watched !== key);
}

/** Which members' screen shares carry their sound. */
export function withAudible(watch: WatchView, memberIds: ReadonlySet<number>): WatchView {
  return { ...watch, audible: new Set([...memberIds].map((id) => videoKey('screen', id))) };
}

/**
 * Starts or stops watching a video. One not published cannot be watched, and a fifth is
 * refused: `refused` says so until the member dismisses it or watches successfully.
 */
export function withWatching(watch: WatchView, key: string, on: boolean): WatchView {
  if (!on) {
    return keepWatching(watch, (watched) => watched !== key);
  }
  if (watch.watching.includes(key) || !watch.available.has(key)) {
    return watch;
  }
  if (watch.watching.length >= MAX_WATCHED) {
    return { ...watch, refused: true };
  }
  return { ...watch, watching: [...watch.watching, key], refused: false };
}

/** Shows a video large, watching it first if it can be, or all as tiles with `undefined`. */
export function withFocus(watch: WatchView, key: string | undefined): WatchView {
  if (key === undefined) {
    return { ...watch, focused: undefined };
  }
  const watched = withWatching(watch, key, true);
  return watched.watching.includes(key) ? { ...watched, focused: key } : watched;
}

/**
 * The watched video the document shows full screen, or `undefined` when it left. Entering
 * full screen also focuses it, so leaving returns to the focused layout, not the grid.
 */
export function withFullscreen(watch: WatchView, key: string | undefined): WatchView {
  if (key === undefined) {
    return { ...watch, fullscreen: undefined };
  }
  return watch.watching.includes(key) ? { ...watch, fullscreen: key, focused: key } : watch;
}

/**
 * Mutes, unmutes or sets the volume of a watched screen share that has sound. A volume of
 * 0 is muted, and any other unmutes; unmuting at 0 comes back at full volume.
 */
export function withAudio(watch: WatchView, key: string, change: Partial<StreamAudio>): WatchView {
  if (!watch.watching.includes(key) || !watch.audible.has(key)) {
    return watch;
  }
  return {
    ...watch,
    audio: new Map(watch.audio).set(key, changed(streamAudio(watch, key), change)),
  };
}

function changed(audio: StreamAudio, change: Partial<StreamAudio>): StreamAudio {
  if (change.volume !== undefined) {
    const volume = Math.min(1, Math.max(0, change.volume));
    return { muted: volume === 0, volume };
  }
  const muted = change.muted ?? audio.muted;
  return { muted, volume: !muted && audio.volume === 0 ? 1 : audio.volume };
}

/** How a watched video sounds now. */
export function streamAudio(watch: WatchView, key: string): StreamAudio {
  return watch.audio.get(key) ?? DEFAULT_AUDIO;
}

/** The gain a video's sound plays at: 0 while muted. */
export const gainOf = (audio: StreamAudio): number => (audio.muted ? 0 : audio.volume);

/**
 * Keeps the watched videos `keep` accepts, with their focus and full screen; a refusal
 * no longer holds once a video goes.
 */
function keepWatching(watch: WatchView, keep: (key: string) => boolean): WatchView {
  const still = (key: string | undefined) => (key !== undefined && keep(key) ? key : undefined);
  const watching = watch.watching.filter(keep);
  return {
    ...watch,
    watching,
    focused: still(watch.focused),
    fullscreen: still(watch.fullscreen),
    refused: watch.refused && watching.length === watch.watching.length,
  };
}
