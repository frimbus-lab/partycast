// Sound cues for voice: short chimes when the member joins or leaves, when someone else
// arrives in or leaves their channel, and when their microphone mutes or unmutes. Which
// cues a change of voice calls for is worked out here, from one state to the next; the
// chimes themselves are synthesised (web-audio-cues.ts), so no audio file ships. None
// plays with sounds turned off in the settings, and while deafened only leaving does.

export type Cue = 'join' | 'leave' | 'arrive' | 'depart' | 'mute' | 'unmute';

/** A tone of a cue: its pitch in hertz and how long it lasts, in seconds. */
export interface Tone {
  readonly frequency: number;
  readonly duration: number;
}

/** Rising for coming in or on, falling for going out or off; others' are softer and higher. */
export const CUE_TONES: Readonly<Record<Cue, readonly Tone[]>> = {
  join: [
    { frequency: 392, duration: 0.07 },
    { frequency: 523.25, duration: 0.11 },
  ],
  leave: [
    { frequency: 523.25, duration: 0.07 },
    { frequency: 349.23, duration: 0.11 },
  ],
  arrive: [
    { frequency: 587.33, duration: 0.05 },
    { frequency: 783.99, duration: 0.08 },
  ],
  depart: [
    { frequency: 783.99, duration: 0.05 },
    { frequency: 587.33, duration: 0.08 },
  ],
  mute: [
    { frequency: 261.63, duration: 0.045 },
    { frequency: 196, duration: 0.09 },
  ],
  unmute: [
    { frequency: 196, duration: 0.045 },
    { frequency: 261.63, duration: 0.09 },
  ],
};

/** Plays a cue at a volume (0 to 1) on the speakers with `sinkId`, `default` for the system's. */
export interface CuePort {
  play(cue: Cue, output: { readonly volume: number; readonly sinkId: string }): void;
}

/** What the cues follow: the member in voice, and who else is in their channel. */
export interface CueState {
  /** Connected to a voice channel, by its key, or `undefined`. */
  readonly channel: string | undefined;
  readonly muted: boolean;
  readonly deafened: boolean;
  /** The others in the channel, by member id. */
  readonly others: ReadonlySet<number>;
}

export const OUT_OF_VOICE: CueState = {
  channel: undefined,
  muted: false,
  deafened: false,
  others: new Set(),
};

/** The cues for going from `before` to `after`: while deafened, only leaving voice. */
export function cuesFor(before: CueState, after: CueState): Cue[] {
  if (after.deafened) {
    return [];
  }
  if (before.channel !== after.channel) {
    return after.channel === undefined ? ['leave'] : ['join'];
  }
  if (after.channel === undefined) {
    return [];
  }
  const cues: Cue[] = [];
  if (before.muted !== after.muted) {
    cues.push(after.muted ? 'mute' : 'unmute');
  }
  const arrived = [...after.others].some((id) => !before.others.has(id));
  const departed = [...before.others].some((id) => !after.others.has(id));
  return [
    ...cues,
    ...(arrived ? ['arrive' as const] : []),
    ...(departed ? ['depart' as const] : []),
  ];
}
