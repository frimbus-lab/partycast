// How the member's own screen share is going, for the note beside it (issue #71): what
// WebRTC's statistics of the video sent say is straining it, and the one strain worth
// saying, once it has held long enough to be more than a moment. The app says it and
// never acts on it; nothing here leaves the computer or is logged.
//
// A frame rate below the preset's is not a strain here: a capturer that sends frames only
// when the picture changes (Windows) sends few of a still screen, which the statistics
// cannot tell from a struggling one; a slow encoder says so in its limitation reason.

import { entries, type StatsEntry } from './stats';

/**
 * What strains a share: encoding on the processor rather than the graphics card
 * (`software`), or WebRTC holding its quality back for the processor (`cpu`) or the
 * connection (`bandwidth`).
 */
export type ShareStrain = 'software' | 'cpu' | 'bandwidth';

/**
 * Which note shows when several strains hold, first first. The connection's comes first:
 * viewers see it now, and a lower quality is its remedy. Encoding on the processor comes
 * next, since on a gaming computer it is what usually leaves the processor short, and
 * names a fix; a processor short for other reasons says least. WebRTC gives one
 * limitation at a time, so `cpu` and `bandwidth` never hold together.
 */
export const STRAIN_ORDER: readonly ShareStrain[] = ['bandwidth', 'software', 'cpu'];

/** Samples in a row a strain must hold before its note shows, and be gone before it goes. */
export const APPEAR_SAMPLES = 5;
export const CLEAR_SAMPLES = 5;

/** The limitation reasons WebRTC gives that the note speaks of; `other` and `none` are not. */
const LIMITS = ['cpu', 'bandwidth'] as const;

/** Chromium's software encoders, by the name it reports when it gives no hardware flag. */
const SOFTWARE_ENCODERS = /openh264|libvpx|libaom/i;

/** One entry of the share's stats report: only the fields read here. */
interface OutboundEntry extends StatsEntry {
  readonly encoderImplementation?: string;
  readonly powerEfficientEncoder?: boolean;
  readonly qualityLimitationReason?: string;
}

/** The strains a stats report of the share's video shows now; none without its figures. */
export function strainsOf(report: Iterable<unknown>): ShareStrain[] {
  const outbound = entries<OutboundEntry>(report).find(
    (entry) => entry.type === 'outbound-rtp' && entry.kind === 'video',
  );
  if (!outbound) {
    return [];
  }
  const limited = LIMITS.find((limit) => limit === outbound.qualityLimitationReason);
  return [...(software(outbound) ? (['software'] as const) : []), ...(limited ? [limited] : [])];
}

/** Encoded on the processor: Chromium says so, or names a software encoder. */
function software({ powerEfficientEncoder, encoderImplementation }: OutboundEntry): boolean {
  if (powerEfficientEncoder !== undefined) {
    return !powerEfficientEncoder;
  }
  return SOFTWARE_ENCODERS.test(encoderImplementation ?? '');
}

interface Run {
  /** The note may show it: it held `APPEAR_SAMPLES` in a row, and has not been gone since. */
  readonly on: boolean;
  /** Samples in a row it has held (while off) or been gone (while on). */
  readonly count: number;
}

const OFF: Run = { on: false, count: 0 };

/**
 * The note from one sample after another: a strain shows once it has held for
 * `APPEAR_SAMPLES` in a row, and goes once it has been gone for `CLEAR_SAMPLES`, so the
 * note never flickers; of those showing, the first in `STRAIN_ORDER`.
 */
export class StrainNote {
  private runs: ReadonlyMap<ShareStrain, Run> = new Map();

  /** The note after `strains`, the strains of the latest sample; `undefined` for none. */
  next(strains: readonly ShareStrain[]): ShareStrain | undefined {
    this.runs = new Map(
      STRAIN_ORDER.map((strain) => [strain, step(this.runs.get(strain), strains.includes(strain))]),
    );
    return STRAIN_ORDER.find((strain) => this.runs.get(strain)?.on);
  }
}

/** A strain's run after a sample in which it is `present` or not. */
function step(run: Run = OFF, present: boolean): Run {
  // A sample that agrees with what the note shows starts the count again.
  if (present === run.on) {
    return { on: run.on, count: 0 };
  }
  const count = run.count + 1;
  const needed = run.on ? CLEAR_SAMPLES : APPEAR_SAMPLES;
  return count >= needed ? { on: present, count: 0 } : { on: run.on, count };
}
