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
 * Who publishes a video of `kind` now; a watched video that ended goes, leaving no tile.
 * While voice reconnects (`hold`), LiveKit reports everyone gone and back again, so what
 * is watched stays until `withPublished` settles it.
 */
export function withAvailable(
  watch: WatchView,
  kind: VideoKind,
  memberIds: ReadonlySet<number>,
  hold = false,
): WatchView {
  const others = [...watch.available].filter((key) => parseVideoKey(key).kind !== kind);
  const available = new Set([...others, ...[...memberIds].map((id) => videoKey(kind, id))]);
  return hold ? { ...watch, available } : withPublished({ ...watch, available });
}

/** Keeps watching only the videos published now. */
export function withPublished(watch: WatchView): WatchView {
  return keepWatching(watch, (key) => watch.available.has(key));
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
