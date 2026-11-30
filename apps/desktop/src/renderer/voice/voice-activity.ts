// Who speaks now, heard locally: the level of each microphone the member hears, and their
// own, read about twenty times a second. A voice turns on at its first loud sample and
// holds through the short gaps between words, so rings light on the first syllable,
// sooner than LiveKit's active speakers, which the room still adds (livekit-room.ts).

/** Levels (RMS, 0 to 1) that start speech, and that keep it going once started. */
const ATTACK = 0.025;
const RELEASE = 0.015;
/** How long quiet lasts before a voice counts as stopped, in milliseconds. */
export const HOLD_MS = 180;
/** How often levels are read: modest, as the rings need no more. */
export const SAMPLE_MS = 50;

export interface Activity {
  readonly speaking: boolean;
  /** When the level was last loud enough, in milliseconds. */
  readonly lastActiveAt?: number;
}

export const SILENT: Activity = { speaking: false };

/** The activity after a level read at `at`. */
export function nextActivity(state: Activity, level: number, at: number): Activity {
  if (level >= (state.speaking ? RELEASE : ATTACK)) {
    return { speaking: true, lastActiveAt: at };
  }
  if (state.speaking && state.lastActiveAt !== undefined && at - state.lastActiveAt <= HOLD_MS) {
    return state;
  }
  return SILENT;
}

/** The level of one microphone now, and how to let it go. */
export interface LevelSource {
  level(): number;
  stop(): void;
}

/** Calls `tick` with the time every `ms`; returns how to stop. */
export type Ticker = (ms: number, tick: (at: number) => void) => () => void;

interface Entry {
  readonly source: LevelSource;
  activity: Activity;
}

/** Follows the level of each microphone, and says who speaks whenever that changes. */
export class ActivityMonitor {
  private readonly entries = new Map<string, Entry>();
  private stopTicking: (() => void) | undefined;

  constructor(
    private readonly changed: (speaking: ReadonlySet<string>) => void,
    private readonly ticker: Ticker,
  ) {}

  /** Follows `identity`'s microphone from `source`, in place of any before. */
  add(identity: string, source: LevelSource): void {
    this.remove(identity);
    this.entries.set(identity, { source, activity: SILENT });
    this.stopTicking ??= this.ticker(SAMPLE_MS, (at) => this.sample(at));
  }

  remove(identity: string): void {
    const entry = this.entries.get(identity);
    if (!entry) {
      return;
    }
    entry.source.stop();
    this.entries.delete(identity);
    if (entry.activity.speaking) {
      this.changed(this.speaking());
    }
    if (this.entries.size === 0) {
      this.stopTicking?.();
      this.stopTicking = undefined;
    }
  }

  stop(): void {
    for (const identity of [...this.entries.keys()]) {
      this.remove(identity);
    }
  }

  private sample(at: number): void {
    let changed = false;
    for (const entry of this.entries.values()) {
      const next = nextActivity(entry.activity, entry.source.level(), at);
      changed ||= next.speaking !== entry.activity.speaking;
      entry.activity = next;
    }
    if (changed) {
      this.changed(this.speaking());
    }
  }

  private speaking(): ReadonlySet<string> {
    return new Set([...this.entries].filter(([, e]) => e.activity.speaking).map(([id]) => id));
  }
}

/** Everyone either source says speaks, without repeats, LiveKit's first. */
export function speakersOf(livekit: readonly string[], heard: ReadonlySet<string>): string[] {
  return [...new Set([...livekit, ...heard])];
}
